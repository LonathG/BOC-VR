using System;
using System.Buffers;
using System.Collections.Concurrent;
using System.IO;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace BOC.Voice
{
    /// <summary>
    /// Avatar behaviour cue from the backend (validated there; Unity validates again).
    /// Sent with "ready" and "emotion" events. Older backends omit it (emotion is then empty).
    /// </summary>
    [Serializable]
    public class BehaviorCueData
    {
        public string emotion;
        public float intensity;
        public string gesture;
        public string facialExpression;
        public bool eyeContact = true;
        public bool IsValid => !string.IsNullOrEmpty(emotion);
    }

    /// <summary>Flat event shape for every message the backend relay sends (JsonUtility friendly).</summary>
    [Serializable]
    public class RelayEvent
    {
        public string type;
        public string sessionId;
        public string model;
        public string voice;
        public string itemId;
        public string responseId;
        public string text;
        public string emotion;
        public int upset;
        public string reason;
        public bool resolved;
        public string status;
        public string message;
        public int serverFirstAudioMs;
        public int setupMs;
        public BehaviorCueData behavior;
        public string avatar;
        // Filled in on the receive thread for barge-in bookkeeping.
        [NonSerialized] public int playedMs = -1;
        [NonSerialized] public long receivedTicks;
    }

    /// <summary>
    /// WebSocket connection to the backend relay (never to OpenAI directly: the API key stays on the server).
    /// Sending and receiving run on background tasks; audio goes straight from the receive thread
    /// into the player's ring buffer; control events are queued for the main thread.
    /// </summary>
    public class RealtimeVoiceClient : IDisposable
    {
        private readonly ClientWebSocket ws = new ClientWebSocket();
        private readonly CancellationTokenSource cts = new CancellationTokenSource();
        private readonly ConcurrentQueue<(byte[] data, int count, bool binary)> sendQueue = new ConcurrentQueue<(byte[], int, bool)>();
        private readonly SemaphoreSlim sendSignal = new SemaphoreSlim(0);
        private readonly RealtimeAudioPlayer player;

        public readonly ConcurrentQueue<RelayEvent> Events = new ConcurrentQueue<RelayEvent>();
        public bool IsOpen => ws.State == WebSocketState.Open;
        public volatile bool AcceptAudio = true;
        public volatile string CurrentItemId;
        public long AudioBytesReceived;
        public long StaleBytesDropped;

        public RealtimeVoiceClient(RealtimeAudioPlayer player)
        {
            this.player = player;
            ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(15);
        }

        public async Task ConnectAsync(string url, int timeoutMs)
        {
            using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(cts.Token))
            {
                timeout.CancelAfter(timeoutMs);
                await ws.ConnectAsync(new Uri(url), timeout.Token).ConfigureAwait(false);
            }
            _ = Task.Run(SendLoop);
            _ = Task.Run(ReceiveLoop);
        }

        public void SendJson(object message)
        {
            var bytes = Encoding.UTF8.GetBytes(JsonUtility.ToJson(message));
            sendQueue.Enqueue((bytes, bytes.Length, false));
            sendSignal.Release();
        }

        /// <summary>Queue a PCM16 frame. The buffer must come from ArrayPool&lt;byte&gt;.Shared; it is returned after sending.</summary>
        public void SendAudio(byte[] pooled, int count)
        {
            if (!IsOpen) { ArrayPool<byte>.Shared.Return(pooled); return; }
            sendQueue.Enqueue((pooled, count, true));
            sendSignal.Release();
        }

        private async Task SendLoop()
        {
            try
            {
                while (!cts.IsCancellationRequested)
                {
                    await sendSignal.WaitAsync(cts.Token).ConfigureAwait(false);
                    while (sendQueue.TryDequeue(out var m))
                    {
                        try
                        {
                            if (ws.State == WebSocketState.Open)
                                await ws.SendAsync(new ArraySegment<byte>(m.data, 0, m.count),
                                    m.binary ? WebSocketMessageType.Binary : WebSocketMessageType.Text, true, cts.Token).ConfigureAwait(false);
                        }
                        finally
                        {
                            if (m.binary) ArrayPool<byte>.Shared.Return(m.data);
                        }
                    }
                }
            }
            catch (OperationCanceledException) { }
            catch (Exception e) { Enqueue(new RelayEvent { type = "client_error", message = "send: " + e.Message }); }
        }

        private async Task ReceiveLoop()
        {
            var chunk = new byte[64 * 1024];
            var assembly = new MemoryStream();
            try
            {
                while (!cts.IsCancellationRequested && ws.State == WebSocketState.Open)
                {
                    var r = await ws.ReceiveAsync(new ArraySegment<byte>(chunk), cts.Token).ConfigureAwait(false);
                    if (r.MessageType == WebSocketMessageType.Close) break;

                    if (r.MessageType == WebSocketMessageType.Binary && r.EndOfMessage && assembly.Length == 0)
                    {
                        OnAudio(chunk, r.Count);
                        continue;
                    }
                    assembly.Write(chunk, 0, r.Count);
                    if (!r.EndOfMessage) continue;

                    var buf = assembly.GetBuffer();
                    int len = (int)assembly.Length;
                    if (r.MessageType == WebSocketMessageType.Binary) OnAudio(buf, len);
                    else OnText(Encoding.UTF8.GetString(buf, 0, len));
                    assembly.SetLength(0);
                }
            }
            catch (OperationCanceledException) { }
            catch (Exception e) { Enqueue(new RelayEvent { type = "client_error", message = "receive: " + e.Message }); }
            Enqueue(new RelayEvent { type = "disconnected" });
        }

        private void OnAudio(byte[] data, int count)
        {
            if (!AcceptAudio) { Interlocked.Add(ref StaleBytesDropped, count); return; }
            Interlocked.Add(ref AudioBytesReceived, count);
            player.Buffer.WritePcm16(data, 0, count);
        }

        // Runs on the receive thread so barge-in reacts without waiting for the next frame.
        private void OnText(string json)
        {
            RelayEvent ev;
            try { ev = JsonUtility.FromJson<RelayEvent>(json); }
            catch { return; }
            if (ev == null || string.IsNullOrEmpty(ev.type)) return;

            switch (ev.type)
            {
                case "response_start":
                    AcceptAudio = true;
                    CurrentItemId = ev.itemId;
                    player.BeginItem();
                    break;
                case "response_done":
                    player.EndOfStream();
                    break;
                case "speech_started":
                    // Trainee is talking: stop the customer now and drop anything still queued.
                    AcceptAudio = false;
                    ev.itemId = CurrentItemId;
                    ev.playedMs = player.HasAudio || player.IsPaused ? player.PlayedMsCurrentItem : -1;
                    player.StopAndClear();
                    break;
            }
            Enqueue(ev);
        }

        private void Enqueue(RelayEvent ev)
        {
            ev.receivedTicks = System.Diagnostics.Stopwatch.GetTimestamp();
            Events.Enqueue(ev);
        }

        public void Dispose()
        {
            try
            {
                if (ws.State == WebSocketState.Open)
                    ws.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None);
            }
            catch { }
            cts.Cancel();
            ws.Dispose();
        }
    }
}
