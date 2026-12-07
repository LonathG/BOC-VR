using System.Threading;
using UnityEngine;
using BOC.Voice;

namespace BOC.Avatar
{
    /// <summary>Mouth shapes the face rig understands, independent of any avatar's blendshape names.</summary>
    public struct MouthShape
    {
        public float jawOpen;   // "aa": open vowels
        public float round;     // "O": rounded, open (mouthFunnel)
        public float pucker;    // "U": rounded, closed (mouthPucker)
        public float wide;      // "E"/"I": spread lips (mouthStretch)
        public float fricative; // "S"/"F"/"TH": teeth close, lips slightly apart
        public float close;     // "M"/"B"/"P": lips pressed between syllables
        public float level;     // 0..1 loudness, for head motion and gestures

        public static MouthShape Lerp(MouthShape a, MouthShape b, float t) => new MouthShape
        {
            jawOpen = Mathf.Lerp(a.jawOpen, b.jawOpen, t),
            round = Mathf.Lerp(a.round, b.round, t),
            pucker = Mathf.Lerp(a.pucker, b.pucker, t),
            wide = Mathf.Lerp(a.wide, b.wide, t),
            fricative = Mathf.Lerp(a.fricative, b.fricative, t),
            close = Mathf.Lerp(a.close, b.close, t),
            level = Mathf.Lerp(a.level, b.level, t),
        };
    }

    /// <summary>
    /// Language-independent lip sync from the customer's voice signal.
    ///
    /// The audio thread splits what is actually heard into three bands (low / mid / high) and
    /// publishes their energies every ~10 ms; the main thread turns band balance and loudness into
    /// mouth shapes (open, rounded, spread, fricative, closed). No phoneme model, no extra AI call
    /// and no network: it works the same for English, Sinhala and Tamil, costs a few hundred
    /// multiply-adds per audio block (fine on Quest 3), and is already in sync with the speaker
    /// because it measures the output, not the network stream.
    ///
    /// Works with the realtime pipeline (taps RealtimeAudioPlayer) and with the legacy HTTP
    /// pipeline (reads this AudioSource's filter data when no realtime player is active).
    /// </summary>
    [RequireComponent(typeof(AudioSource))]
    public class LipSyncAnalyzer : MonoBehaviour, RealtimeAudioPlayer.IOutputTap
    {
        [Header("Sensitivity")]
        [Tooltip("Signal below this RMS counts as silence (removes hiss and codec noise).")]
        [Range(0f, 0.05f)] public float noiseGate = 0.008f;
        [Tooltip("Mouth opening gain. Raise for a quiet voice, lower if the jaw looks too busy.")]
        [Range(0.3f, 3f)] public float gain = 1.2f;
        [Tooltip("Smoothing when the mouth opens (seconds).")]
        [Range(0.005f, 0.2f)] public float attack = 0.035f;
        [Tooltip("Smoothing when the mouth closes (seconds).")]
        [Range(0.01f, 0.3f)] public float release = 0.075f;
        // Timing note: filter data is analysed about one DSP buffer before it reaches the speaker,
        // which roughly cancels the smoothing lag above, so no extra delay line is needed.

        [Header("Read only")]
        public MouthShape current;
        public bool voiceActive;

        // Audio-thread state
        private float lp1, lp2;            // one-pole low-passes (~700 Hz and ~2.6 kHz)
        private float a1 = -1, a2;
        private double eLow, eMid, eHigh, eAll;
        private int zc, n;
        private float lastSample;
        private int windowFrames;
        // Published features (written by audio thread, read by main thread)
        private float pubLow, pubMid, pubHigh, pubRms, pubZcr;
        private int pubSeq;

        private RealtimeAudioPlayer player;
        private AudioSource source;
        private float peak = 0.08f;
        private float prevLoud;
        private float closeTimer;
        private float silentFor = 1f;
        private float lastClose = -1f;
        // Running band balance of this voice while it speaks. Shapes are chosen from deviations against it,
        // so a deep male voice is not "always rounded" and a bright voice not "always spread".
        private float meanLow = 0.85f, meanMid = 0.12f, meanHigh = 0.03f;

        private void Awake()
        {
            source = GetComponent<AudioSource>();
            int rate = AudioSettings.outputSampleRate;
            a1 = OnePole(700f, rate);
            a2 = OnePole(2600f, rate);
            windowFrames = Mathf.Max(64, rate / 100); // 10 ms windows
        }

        private static float OnePole(float hz, int rate) => 1f - Mathf.Exp(-2f * Mathf.PI * hz / rate);

        private void Update()
        {
            // The realtime player is added lazily when a conversation starts: attach when it appears.
            if (player == null || !player)
            {
                player = GetComponent<RealtimeAudioPlayer>();
                if (player != null) player.OutputTap = this;
            }
        }

        private void OnDisable()
        {
            if (player != null && ReferenceEquals(player.OutputTap, this)) player.OutputTap = null;
        }

        // Realtime pipeline: called by RealtimeAudioPlayer on the audio thread with the speech it played.
        public void OnVoiceSamples(float[] data, int channels) => Analyse(data, channels);

        // Legacy pipeline: the AudioSource plays a normal clip. Skip while the realtime carrier is in use,
        // since then this filter may run before the player and see the constant carrier.
        private void OnAudioFilterRead(float[] data, int channels)
        {
            if (player != null && player.IsActive) return;
            Analyse(data, channels);
        }

        private void Analyse(float[] data, int channels)
        {
            if (a1 < 0) return;
            int frames = data.Length / channels;
            for (int f = 0; f < frames; f++)
            {
                float x = data[f * channels];
                if (channels > 1) x = (x + data[f * channels + 1]) * 0.5f;
                lp1 += a1 * (x - lp1);
                lp2 += a2 * (x - lp2);
                float low = lp1, mid = lp2 - lp1, high = x - lp2;
                eLow += low * low; eMid += mid * mid; eHigh += high * high; eAll += x * x;
                if ((x >= 0f) != (lastSample >= 0f)) zc++;
                lastSample = x;
                if (++n >= windowFrames) Publish();
            }
        }

        private void Publish()
        {
            float inv = 1f / n;
            Volatile.Write(ref pubLow, (float)(eLow * inv));
            Volatile.Write(ref pubMid, (float)(eMid * inv));
            Volatile.Write(ref pubHigh, (float)(eHigh * inv));
            Volatile.Write(ref pubZcr, zc * inv);
            Volatile.Write(ref pubRms, Mathf.Sqrt((float)(eAll * inv)));
            Interlocked.Increment(ref pubSeq);
            eLow = eMid = eHigh = eAll = 0; zc = 0; n = 0;
        }

        /// <summary>Called by the avatar each frame. Returns the smoothed mouth shape.</summary>
        public MouthShape Sample(float dt)
        {
            float rms = Volatile.Read(ref pubRms);
            float eL = Volatile.Read(ref pubLow), eM = Volatile.Read(ref pubMid), eH = Volatile.Read(ref pubHigh);
            float zcr = Volatile.Read(ref pubZcr);

            // Adaptive loudness: follow the speaker's recent peak so quiet and loud voices both animate fully.
            peak = Mathf.Max(rms, Mathf.Lerp(peak, 0.06f, dt * 0.25f));
            float loud = Mathf.Clamp01((rms - noiseGate) / Mathf.Max(0.02f, peak * 0.85f - noiseGate) * gain);
            loud = Mathf.Pow(loud, 0.8f);

            voiceActive = rms > noiseGate * 1.5f;
            silentFor = voiceActive ? 0f : silentFor + dt;

            float total = eL + eM + eH + 1e-9f;
            float fl = eL / total, fm = eM / total, fh = eH / total;

            var target = new MouthShape { level = loud };
            if (loud > 0.02f)
            {
                if (loud > 0.25f)
                {
                    float km = 1f - Mathf.Exp(-dt / 1.5f);
                    meanLow += (fl - meanLow) * km; meanMid += (fm - meanMid) * km; meanHigh += (fh - meanHigh) * km;
                }
                // Fricatives (s, f, sh, th): energy above ~2.6 kHz and many zero crossings.
                float fric = Smooth(0.15f, 0.35f, fh) * Smooth(0.07f, 0.18f, zcr) * Mathf.Clamp01(loud * 2.5f);
                // Rounded vowels (o, u): more low-band energy than this voice usually has.
                float rounded = Smooth(0.065f, 0.11f, fl - meanLow) * (1f - fric);
                // Spread vowels (e, i): stronger second-formant region than usual.
                float spread = Smooth(0.04f, 0.13f, (fm + fh * 0.5f) - (meanMid + meanHigh * 0.5f)) * (1f - rounded) * (1f - fric * 0.7f);

                target.jawOpen = loud * Mathf.Lerp(0.85f, 0.35f, Mathf.Max(fric, rounded * 0.5f));
                target.round = loud * rounded * 0.9f;
                target.pucker = loud * rounded * Smooth(0.10f, 0.16f, fl - meanLow) * 0.8f;
                target.wide = loud * spread * 0.7f;
                target.fricative = fric;
            }

            // Bilabial closure: a sharp dip inside a phrase (m, b, p) briefly presses the lips together.
            float now = Time.time;
            if (prevLoud - loud > 0.35f && silentFor < 0.15f && now - lastClose > 0.18f) { closeTimer = 0.06f; lastClose = now; }
            prevLoud = loud;
            if (closeTimer > 0f) { closeTimer -= dt; target.close = 0.8f; target.jawOpen *= 0.3f; }

            // Asymmetric smoothing: snappy opening, softer closing (reads as natural, hides frame jitter).
            float k = target.level >= current.level ? attack : release;
            float t = 1f - Mathf.Exp(-dt / Mathf.Max(0.001f, k));
            current = MouthShape.Lerp(current, target, t);
            return current;
        }

        private static float Smooth(float e0, float e1, float x) => Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(e0, e1, x));
    }
}
