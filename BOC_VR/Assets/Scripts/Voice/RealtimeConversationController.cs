using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Events;
using Debug = UnityEngine.Debug;

namespace BOC.Voice
{
    public enum CustomerPersonality { ScenarioDefault, Calm, Confused, Impatient, Frustrated, Worried }
    public enum ConversationLanguage { English, Sinhala, Tamil }

    [Serializable] public class StringEvent : UnityEvent<string> { }

    /// <summary>
    /// Speech-to-speech conversation over the backend's OpenAI Realtime relay.
    /// Added automatically by ConversationManager when its pipeline is Realtime; if the relay
    /// cannot be reached it hands control back to the legacy HTTP pipeline.
    /// </summary>
    public class RealtimeConversationController : MonoBehaviour
    {
        [Header("Relay (backend). The OpenAI key never lives in the app.")]
        public string relayUrl = "ws://127.0.0.1:3000/realtime";
        [Tooltip("Optional shared token matching RELAY_TOKEN in the backend .env (not the OpenAI key).")]
        public string relayToken = "";
        public int connectTimeoutMs = 6000;

        [Header("Scenario")]
        public string scenarioId = "atm_cash_not_dispensed";
        public CustomerPersonality personality = CustomerPersonality.ScenarioDefault;
        public ConversationLanguage language = ConversationLanguage.English;
        public bool customerSpeaksFirst = true;
        [Tooltip("Set by TrainingSessionLink when the trainer starts a session on the dashboard. Empty = free practice.")]
        public string trainingSessionId = "";

        [Header("Barge-in")]
        [Tooltip("If the server does not confirm the trainee is speaking within this time, the customer resumes.")]
        public int bargeInConfirmMs = 700;

        [Header("Hooks (animations, lip sync, UI)")]
        public UnityEvent onCustomerStartedSpeaking = new UnityEvent();
        public UnityEvent onCustomerStoppedSpeaking = new UnityEvent();
        public StringEvent onEmotionChanged = new StringEvent();
        public StringEvent onCustomerTranscript = new StringEvent();
        public StringEvent onTraineeTranscript = new StringEvent();
        public UnityEvent onTraineeStartedSpeaking = new UnityEvent();
        public UnityEvent onTraineeStoppedSpeaking = new UnityEvent();
        /// <summary>Avatar behaviour cue (emotion, intensity, gesture, expression, eye contact) from the backend.</summary>
        public event Action<BehaviorCueData> BehaviorCue;

        [Header("Status (read only)")]
        public string status = "idle";
        public string currentEmotion = "";
        public int currentUpset = -1;
        public BehaviorCueData currentBehavior;
        [Tooltip("Customer look requested by the scenario (CustomerProfile id), empty if none.")]
        public string avatarProfileId = "";
        public int lastLatencyMs;
        public int medianLatencyMs;
        public int p95LatencyMs;
        public int underruns;

        public bool IsRunning { get; private set; }
        public event Action<string> Failed;
        /// <summary>The backend ended the training conversation (trainee finished, trainer ended or cancelled it).</summary>
        public event Action<string> TrainingEnded;

        private ConversationManager manager;
        private RealtimeVoiceClient client;
        private RealtimeAudioPlayer player;
        private RealtimeMicStreamer mic;
        private bool wasSpeaking;
        private bool bargePending;
        private double bargeStartTime;
        private long turnEndTicks;
        private bool awaitingFirstAudio;
        private bool openingTurn;
        private readonly List<int> latencies = new List<int>();

        [Serializable]
        private class StartMessage
        {
            public string type = "start";
            public string token;
            public string scenario;
            public string personality;
            public string language;
            public bool customerSpeaksFirst;
            public string trainingSessionId;
        }
        [Serializable] private class InterruptMessage { public string type = "interrupted"; public string itemId; public int playedMs; }
        [Serializable] private class TextMessage { public string type = "text"; public string text; }
        [Serializable] private class EndMessage { public string type = "end"; public bool completed; }

        public async void Begin(ConversationManager owner)
        {
            if (IsRunning) return;
            manager = owner;
            var source = owner.customerAudioSource != null ? owner.customerAudioSource : GetComponent<AudioSource>();
            if (source == null) { Fail("Customer AudioSource is not assigned."); return; }

            player = source.GetComponent<RealtimeAudioPlayer>();
            if (player == null) player = source.gameObject.AddComponent<RealtimeAudioPlayer>();
            mic = GetComponent<RealtimeMicStreamer>();
            if (mic == null) mic = gameObject.AddComponent<RealtimeMicStreamer>();
            player.Activate();

            status = "connecting";
            client = new RealtimeVoiceClient(player);
            try
            {
                await client.ConnectAsync(relayUrl, connectTimeoutMs);
            }
            catch (Exception e)
            {
                Fail("Cannot reach voice relay at " + relayUrl + ": " + e.Message);
                return;
            }
            if (this == null) return; // destroyed while connecting

            client.SendJson(new StartMessage
            {
                token = relayToken,
                scenario = scenarioId,
                personality = personality == CustomerPersonality.ScenarioDefault ? "" : personality.ToString().ToLowerInvariant(),
                language = language == ConversationLanguage.Sinhala ? "si" : language == ConversationLanguage.Tamil ? "ta" : "en",
                customerSpeaksFirst = customerSpeaksFirst,
                trainingSessionId = trainingSessionId,
            });
            IsRunning = true;
            mic.BargeInDetected -= OnLocalBargeIn;
            mic.BargeInDetected += OnLocalBargeIn;
            Invoke(nameof(CheckReady), connectTimeoutMs / 1000f + 4f);
        }

        private void CheckReady()
        {
            if (IsRunning && status == "connecting") Fail("Voice relay did not become ready in time.");
        }

        public void SendText(string text)
        {
            if (!IsRunning || string.IsNullOrWhiteSpace(text)) return;
            if (player.HasAudio) Interrupt(client.CurrentItemId, player.PlayedMsCurrentItem);
            client.SendJson(new TextMessage { text = text });
            manager.RecordTurn("user", text);
            turnEndTicks = Stopwatch.GetTimestamp();
            awaitingFirstAudio = true;
        }

        /// <param name="completed">True when the trainee finished the training (the backend then evaluates it).</param>
        public void End(bool completed = false)
        {
            if (!IsRunning) return;
            IsRunning = false;
            CancelInvoke();
            mic?.End();
            try { client?.SendJson(new EndMessage { completed = completed }); } catch { }
            var c = client;
            client = null;
            // Give the end message a moment to flush, then close.
            Task.Delay(300).ContinueWith(_ => c?.Dispose());
            player?.Deactivate();
            status = "ended";
            if (latencies.Count > 0)
                Debug.Log($"[Voice] Session latency (trainee stops -> customer audible): median {medianLatencyMs} ms, p95 {p95LatencyMs} ms over {latencies.Count} turns, underruns {underruns}");
        }

        private void Fail(string reason)
        {
            Debug.LogWarning("[Voice] Realtime pipeline unavailable: " + reason);
            status = "failed";
            IsRunning = false;
            mic?.End();
            client?.Dispose(); client = null;
            player?.Deactivate();
            Failed?.Invoke(reason);
        }

        private void OnLocalBargeIn()
        {
            // Trainee started talking over the customer: pause right away (no network round trip),
            // wait for the server to confirm it is speech before throwing the reply away.
            if (!player.HasAudio || bargePending) return;
            player.Pause();
            bargePending = true;
            bargeStartTime = Time.realtimeSinceStartupAsDouble;
        }

        private void Interrupt(string itemId, int playedMs)
        {
            if (client == null || string.IsNullOrEmpty(itemId) || playedMs < 0) return;
            client.SendJson(new InterruptMessage { itemId = itemId, playedMs = playedMs });
            Debug.Log($"[Voice] Barge-in: customer cut off after {playedMs} ms");
        }

        private void Update()
        {
            if (client == null) return;

            while (client.Events.TryDequeue(out var ev)) Handle(ev);

            if (bargePending && Time.realtimeSinceStartupAsDouble - bargeStartTime > bargeInConfirmMs / 1000.0)
            {
                // Server never heard speech (cough, noise, echo): carry on talking.
                bargePending = false;
                player.Resume();
                mic.ResetBargeIn();
                Debug.Log("[Voice] Barge-in not confirmed, customer resumes.");
            }

            if (awaitingFirstAudio && player.FirstSampleTicks != 0 && player.FirstSampleTicks > turnEndTicks)
            {
                awaitingFirstAudio = false;
                if (!openingTurn && turnEndTicks != 0)
                {
                    int ms = (int)((player.FirstSampleTicks - turnEndTicks) * 1000 / Stopwatch.Frequency);
                    RecordLatency(ms);
                }
                openingTurn = false;
            }

            bool speaking = player.IsPlaying;
            if (speaking != wasSpeaking)
            {
                wasSpeaking = speaking;
                if (speaking) onCustomerStartedSpeaking.Invoke(); else onCustomerStoppedSpeaking.Invoke();
            }
            underruns = player.Underruns;
        }

        private void Handle(RelayEvent ev)
        {
            switch (ev.type)
            {
                case "ready":
                    status = "live";
                    CancelInvoke(nameof(CheckReady));
                    currentEmotion = ev.emotion;
                    currentUpset = ev.upset;
                    avatarProfileId = ev.avatar ?? "";
                    if (ev.behavior != null && ev.behavior.IsValid) { currentBehavior = ev.behavior; BehaviorCue?.Invoke(ev.behavior); }
                    Debug.Log($"[Voice] Realtime session ready ({ev.model}, voice {ev.voice}, setup {ev.setupMs} ms)");
                    mic.Begin(client, player);
                    if (customerSpeaksFirst) { openingTurn = true; awaitingFirstAudio = true; }
                    break;
                case "speech_started":
                    // Audio was already stopped on the receive thread; tell the server what was heard.
                    if (ev.playedMs >= 0) Interrupt(ev.itemId, ev.playedMs);
                    bargePending = false;
                    mic.ForceOpen();
                    awaitingFirstAudio = false;
                    onTraineeStartedSpeaking.Invoke();
                    break;
                case "speech_stopped":
                    turnEndTicks = mic.LastVoiceTicks != 0 ? mic.LastVoiceTicks : ev.receivedTicks;
                    awaitingFirstAudio = true;
                    onTraineeStoppedSpeaking.Invoke();
                    break;
                case "trainee_transcript":
                    manager.RecordTurn("user", ev.text);
                    onTraineeTranscript.Invoke(ev.text);
                    break;
                case "customer_transcript":
                    manager.RecordTurn("assistant", ev.text);
                    onCustomerTranscript.Invoke(ev.text);
                    break;
                case "emotion":
                    currentUpset = ev.upset;
                    if (ev.behavior != null && ev.behavior.IsValid)
                    {
                        currentBehavior = ev.behavior;
                        Debug.Log($"[Voice] Customer behaviour: {ev.behavior.emotion} {ev.behavior.intensity:0.00} gesture={ev.behavior.gesture} face={ev.behavior.facialExpression} eyes={ev.behavior.eyeContact}");
                        BehaviorCue?.Invoke(ev.behavior);
                    }
                    if (ev.emotion != currentEmotion)
                    {
                        Debug.Log($"[Voice] Customer mood: {currentEmotion} -> {ev.emotion} (upset {ev.upset}/100) {ev.reason}");
                        currentEmotion = ev.emotion;
                        onEmotionChanged.Invoke(ev.emotion);
                    }
                    break;
                case "metrics":
                    break;
                case "error":
                    Debug.LogWarning("[Voice] Relay: " + ev.message);
                    if (status == "connecting") Fail(ev.message);
                    break;
                case "training_completed":
                    Debug.Log("[Voice] Training conversation ended by the backend: " + ev.reason);
                    End();
                    TrainingEnded?.Invoke(ev.reason);
                    break;
                case "client_error":
                case "disconnected":
                    if (IsRunning) Fail(ev.message ?? "connection closed");
                    break;
            }
        }

        private void RecordLatency(int ms)
        {
            lastLatencyMs = ms;
            latencies.Add(ms);
            var sorted = latencies.OrderBy(x => x).ToList();
            medianLatencyMs = sorted[(sorted.Count - 1) / 2];
            p95LatencyMs = sorted[Math.Min(sorted.Count - 1, (int)Math.Ceiling(sorted.Count * 0.95) - 1)];
            Debug.Log($"[Voice] Response latency {ms} ms (median {medianLatencyMs}, p95 {p95LatencyMs}, n={latencies.Count})");
        }

        public bool SimulationFinished => mic != null && mic.SimulationFinished;

        private void OnDisable() => End();
    }
}
