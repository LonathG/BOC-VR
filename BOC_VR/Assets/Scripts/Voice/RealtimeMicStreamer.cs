using System;
using System.Buffers;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace BOC.Voice
{
    /// <summary>
    /// Captures the microphone and streams 20 ms PCM16 / 24 kHz frames to the relay.
    /// End-of-turn detection is done by the server (OpenAI VAD). Locally this only decides whether the
    /// trainee is talking over the customer (barge-in), so the customer's own voice coming out of the
    /// speakers is not sent back and does not interrupt itself.
    /// </summary>
    public class RealtimeMicStreamer : MonoBehaviour
    {
        public const int Rate = 24000;
        public const int FrameSamples = 480; // 20 ms

        [Header("Barge-in (talking over the customer)")]
        [Tooltip("Mic RMS needed to count as the trainee talking while the customer speaks.")]
        public float bargeInThreshold = 0.015f;
        [Tooltip("Mic RMS must also exceed customer output RMS x this ratio (echo guard). Calibrate on Quest 3.")]
        public float echoRatio = 0.25f;
        [Tooltip("Sustained speech needed before the customer pauses.")]
        public int bargeInMinMs = 160;
        [Tooltip("Mic audio kept while the customer talks, sent when a barge-in starts so the first syllable is not lost.")]
        public int preRollMs = 400;
        [Tooltip("Keep gating this long after the customer stops (room echo tail).")]
        public int echoTailMs = 200;

        [Header("Testing")]
        [Tooltip("Optional WAV files (24 kHz mono PCM16) streamed instead of the microphone, one per turn, to test without speaking.")]
        public List<string> simulatedTraineeWavs = new List<string>();
        public float simulatedGapSeconds = 1.0f;
        [Tooltip("Simulated turn index that talks over the customer's reply (-1 = never).")]
        public int simulatedBargeInTurn = -1;
        public int simulatedBargeInDelayMs = 1200;

        public bool LocalSpeechActive { get; private set; }
        public float LastFrameRms { get; private set; }
        /// <summary>Realtime timestamp of the last frame above the speech threshold (for latency measurement).</summary>
        public double LastVoiceTime { get; private set; }
        /// <summary>Stopwatch ticks of the last voiced frame (same clock as the player's first-sample time).</summary>
        public long LastVoiceTicks { get; private set; }
        [Tooltip("Level treated as trainee speech when measuring response latency.")]
        public float speechThreshold = 0.015f;
        public bool BargeInCandidate => bargeInFrames * 20 >= bargeInMinMs;
        public bool UsingSimulation => simulatedTraineeWavs != null && simulatedTraineeWavs.Count > 0;
        public event Action<double> SimulatedUtteranceEnded;

        private RealtimeVoiceClient client;
        private RealtimeAudioPlayer player;
        private string device;
        private AudioClip micClip;
        private int lastPos;
        private float[] readBuf = new float[0];
        private readonly List<float> pending = new List<float>(Rate);
        private double resamplePos;
        private float lastSample;
        private readonly Queue<byte[]> preRoll = new Queue<byte[]>();
        private int bargeInFrames;
        private bool bargeInOpen;   // pre-roll flushed, streaming live mic while customer audio exists
        private double gateUntil;
        private bool running;
        private readonly double frameSeconds = FrameSamples / (double)Rate;
        private double nextFrameTime;
        // simulation
        private short[] simPcm;
        private int simIndex, simTurn;
        private double simResumeTime;

        public void Begin(RealtimeVoiceClient c, RealtimeAudioPlayer p)
        {
            client = c; player = p;
            pending.Clear(); preRoll.Clear(); bargeInFrames = 0; bargeInOpen = false;
            running = true;
            nextFrameTime = Time.realtimeSinceStartupAsDouble;
#if UNITY_EDITOR
            // Editor test hook: BOC > Voice test runner writes WAV paths here to replace the mic.
            const string simFile = "Temp/BOC_VoiceTest/sim.txt";
            if (File.Exists(simFile))
            {
                simulatedTraineeWavs = new List<string>();
                foreach (var line in File.ReadAllLines(simFile))
                {
                    var l = line.Trim();
                    if (l.StartsWith("barge "))
                    {
                        var parts = l.Split(' ');
                        simulatedBargeInTurn = int.Parse(parts[1]);
                        simulatedBargeInDelayMs = int.Parse(parts[2]);
                    }
                    else if (l.Length > 0) simulatedTraineeWavs.Add(l);
                }
            }
#endif
            if (UsingSimulation) { simTurn = 0; simPcm = null; simState = SimState.AwaitReply; LastVoiceTime = nextFrameTime; simResumeTime = double.MaxValue; return; }
            StartMic();
        }

        public void End()
        {
            running = false;
            if (micClip != null) { Microphone.End(device); Destroy(micClip); micClip = null; }
        }

        private void StartMic()
        {
#if UNITY_ANDROID && !UNITY_EDITOR
            if (!UnityEngine.Android.Permission.HasUserAuthorizedPermission(UnityEngine.Android.Permission.Microphone))
                UnityEngine.Android.Permission.RequestUserPermission(UnityEngine.Android.Permission.Microphone);
#endif
            if (Microphone.devices.Length == 0) { Debug.LogError("[Voice] No microphone detected."); return; }
            device = Microphone.devices[0];
            micClip = Microphone.Start(device, true, 2, Rate);
            lastPos = 0; resamplePos = 0;
            Debug.Log($"[Voice] Mic '{device}' started at {micClip.frequency} Hz");
        }

        private void Update()
        {
            if (!running || client == null || !client.IsOpen) return;
            if (UsingSimulation) { PumpSimulation(); return; }
            if (micClip == null) return;

            int pos = Microphone.GetPosition(device);
            if (pos < 0) return;
            int available = pos - lastPos;
            if (available < 0) available += micClip.samples;
            int ch = micClip.channels;
            int chunk = Math.Max(1, micClip.frequency / 100); // 10 ms reads, no per-frame allocation
            if (readBuf.Length != chunk * ch) readBuf = new float[chunk * ch];
            double ratio = (double)micClip.frequency / Rate;
            bool sameRate = Math.Abs(ratio - 1.0) < 1e-6;

            while (available >= chunk)
            {
                micClip.GetData(readBuf, lastPos);
                lastPos = (lastPos + chunk) % micClip.samples;
                available -= chunk;
                for (int i = 0; i < chunk; i++)
                {
                    float s = readBuf[i * ch]; // first channel
                    if (sameRate) { pending.Add(s); continue; }
                    // Linear resample to 24 kHz if the device ignored the requested rate.
                    while (resamplePos < 1.0) { pending.Add(lastSample + (s - lastSample) * (float)resamplePos); resamplePos += ratio; }
                    resamplePos -= 1.0; lastSample = s;
                }
            }
            DrainFrames();
        }

        private void DrainFrames()
        {
            int offset = 0;
            while (pending.Count - offset >= FrameSamples)
            {
                ProcessFrame(pending, offset);
                offset += FrameSamples;
            }
            if (offset > 0) pending.RemoveRange(0, offset);
        }

        private void ProcessFrame(List<float> src, int offset)
        {
            float sum = 0f;
            byte[] frame = ArrayPool<byte>.Shared.Rent(FrameSamples * 2);
            for (int i = 0; i < FrameSamples; i++)
            {
                float s = src[offset + i];
                sum += s * s;
                short v = (short)(Mathf.Clamp(s, -1f, 1f) * 32767f);
                frame[2 * i] = (byte)v;
                frame[2 * i + 1] = (byte)(v >> 8);
            }
            float rms = Mathf.Sqrt(sum / FrameSamples);
            LastFrameRms = rms;
            double now = Time.realtimeSinceStartupAsDouble;
            bool voiced = rms >= bargeInThreshold;
            if (rms >= speechThreshold) { LastVoiceTime = now; LastVoiceTicks = System.Diagnostics.Stopwatch.GetTimestamp(); }

            bool customerAudible = player.HasAudio && !player.IsPaused;
            if (customerAudible || player.IsPaused) gateUntil = now + echoTailMs / 1000.0;
            bool gating = customerAudible || player.IsPaused || now < gateUntil;

            if (!gating)
            {
                bargeInFrames = 0; bargeInOpen = false; preRoll.Clear();
                LocalSpeechActive = voiced;
                client.SendAudio(frame, FrameSamples * 2);
                return;
            }

            if (bargeInOpen)
            {
                client.SendAudio(frame, FrameSamples * 2);
                return;
            }

            // Customer is talking: the trainee counts as speaking only if louder than the echo of the customer.
            bool overEcho = rms >= Mathf.Max(bargeInThreshold, player.OutputRms * echoRatio);
            // Leaky count: short dips between syllables don't reset detection.
            bargeInFrames = overEcho ? bargeInFrames + 1 : Math.Max(0, bargeInFrames - 1);
            LocalSpeechActive = overEcho;

            preRoll.Enqueue(frame);
            while (preRoll.Count * 20 > preRollMs) ArrayPool<byte>.Shared.Return(preRoll.Dequeue());

            if (BargeInCandidate)
            {
                // Open the mic to the server (pre-roll first) and pause the customer; the controller
                // confirms the interruption when the server also hears speech, or resumes otherwise.
                bargeInOpen = true;
                while (preRoll.Count > 0) { var f = preRoll.Dequeue(); client.SendAudio(f, FrameSamples * 2); }
                BargeInDetected?.Invoke();
            }
            else
            {
                // Send silence so the server's VAD timeline continues without hearing the customer's echo.
                byte[] silent = ArrayPool<byte>.Shared.Rent(FrameSamples * 2);
                Array.Clear(silent, 0, FrameSamples * 2);
                client.SendAudio(silent, FrameSamples * 2);
            }
        }

        public event Action BargeInDetected;

        /// <summary>Called by the controller after a false alarm so gating starts fresh.</summary>
        public void ResetBargeIn() { bargeInOpen = false; bargeInFrames = 0; }

        /// <summary>Server confirmed the trainee is talking: stream the live mic (no echo gating) until the next customer reply.</summary>
        public void ForceOpen()
        {
            if (!bargeInOpen)
                while (preRoll.Count > 0) client.SendAudio(preRoll.Dequeue(), FrameSamples * 2);
            bargeInOpen = true;
            bargeInFrames = 0;
        }

        // ---------- simulated trainee (testing without a microphone) ----------
        private enum SimState { Waiting, Speaking, AwaitReply, ReplyPlaying, Done }
        private SimState simState;

        private void PumpSimulation()
        {
            double now = Time.realtimeSinceStartupAsDouble;
            if (nextFrameTime < now - 0.2) nextFrameTime = now; // don't burst after a hitch
            while (nextFrameTime <= now)
            {
                nextFrameTime += frameSeconds;
                switch (simState)
                {
                    case SimState.Waiting:
                        if (simTurn >= simulatedTraineeWavs.Count) { simState = SimState.Done; break; }
                        if (now >= simResumeTime && !player.HasAudio)
                        { simPcm = LoadWav(simulatedTraineeWavs[simTurn]); simIndex = 0; simState = SimState.Speaking; }
                        break;
                    case SimState.AwaitReply:
                        if (player.HasAudio) simState = SimState.ReplyPlaying;
                        else if (now - LastVoiceTime > 15) { simState = SimState.Waiting; simResumeTime = now; }
                        break;
                    case SimState.ReplyPlaying:
                        if (simTurn == simulatedBargeInTurn && simTurn < simulatedTraineeWavs.Count &&
                            player.PlayedMsCurrentItem >= simulatedBargeInDelayMs)
                        {
                            Debug.Log($"[Voice] (test) trainee talks over the customer at {player.PlayedMsCurrentItem} ms");
                            simPcm = LoadWav(simulatedTraineeWavs[simTurn]); simIndex = 0; simState = SimState.Speaking;
                            break;
                        }
                        if (!player.HasAudio) { simState = SimState.Waiting; simResumeTime = now + simulatedGapSeconds; }
                        break;
                }
                var frame = new List<float>(FrameSamples);
                for (int i = 0; i < FrameSamples; i++)
                    frame.Add(simState == SimState.Speaking && simIndex < simPcm.Length ? simPcm[simIndex++] / 32768f : 0f);
                ProcessFrame(frame, 0);
                if (simState == SimState.Speaking && simIndex >= simPcm.Length)
                {
                    simPcm = null; simTurn++;
                    LastVoiceTime = now;
                    LastVoiceTicks = System.Diagnostics.Stopwatch.GetTimestamp();
                    simState = SimState.AwaitReply;
                    SimulatedUtteranceEnded?.Invoke(now);
                }
            }
        }

        public bool SimulationFinished => UsingSimulation && simState == SimState.Done;

        private static short[] LoadWav(string path)
        {
            var b = File.ReadAllBytes(path);
            int dataOffset = 12, dataLen = 0;
            while (dataOffset + 8 <= b.Length)
            {
                string id = System.Text.Encoding.ASCII.GetString(b, dataOffset, 4);
                int size = BitConverter.ToInt32(b, dataOffset + 4);
                if (id == "data") { dataOffset += 8; dataLen = Math.Min(size, b.Length - dataOffset); break; }
                dataOffset += 8 + size + (size & 1);
            }
            // Trim leading/trailing near-silence so "end of speech" is the real last word.
            int n = dataLen / 2, a = 0, z = n - 1;
            short S(int i) => BitConverter.ToInt16(b, dataOffset + 2 * i);
            while (a < n && Math.Abs((int)S(a)) < 600) a++;
            while (z > a && Math.Abs((int)S(z)) < 600) z--;
            a = Math.Max(0, a - 2400);
            var pcm = new short[Math.Max(0, z - a + 1)];
            for (int i = 0; i < pcm.Length; i++) pcm[i] = S(a + i);
            return pcm;
        }

        private void OnDisable() => End();
    }
}
