using System.Threading;
using UnityEngine;

namespace BOC.Voice
{
    /// <summary>
    /// Streams 24 kHz mono PCM from a ring buffer into an AudioSource on Unity's audio thread.
    ///
    /// The AudioSource loops a constant 1.0 clip and OnAudioFilterRead multiplies it by the
    /// streamed speech, so the AudioSource's 3D settings (distance attenuation, panning, volume)
    /// still apply to the customer's voice. No AudioClip is created per reply and no temporary files.
    /// </summary>
    [RequireComponent(typeof(AudioSource))]
    public class RealtimeAudioPlayer : MonoBehaviour
    {
        public const int SourceRate = 24000;

        [Tooltip("Audio queued before playback starts. Absorbs network jitter (raise on weak Wi-Fi).")]
        [Range(20, 300)] public int prebufferMs = 80;

        public PcmRingBuffer Buffer { get; private set; }

        /// <summary>
        /// Optional listener that sees the customer's voice exactly as it is sent to the speaker
        /// (audio thread, no allocation). Used by lip sync. The filter data itself is the carrier
        /// multiplied by speech, so other components on this GameObject cannot analyse it directly.
        /// </summary>
        public interface IOutputTap { void OnVoiceSamples(float[] data, int channels); }
        public IOutputTap OutputTap;
        public bool IsActive => Volatile.Read(ref active) == 1;

        private AudioSource source;
        private AudioClip dcClip;
        private AudioClip previousClip;
        private bool previousLoop;
        private double step;           // source samples per output sample
        private double frac;
        private float s0, s1;
        private volatile bool playing;   // currently draining the buffer
        private volatile bool paused;    // barge-in candidate: hold position, keep queue
        private volatile bool streamEnded; // server finished the reply: play out even if below prebuffer
        private int prebufferSamples;
        private long itemStartRead;      // TotalRead index where the current reply began
        private long itemStartWritten;
        private float outputRms;
        private int underruns;
        private long firstSampleTicks;   // Stopwatch ticks when the reply's first sample was output
        private int active;
        private volatile bool itemAccounting; // itemStartRead already fixed for the current reply

        /// <summary>Customer is talking (stays true through short network gaps inside one reply).</summary>
        public bool IsPlaying => (playing || responseActive) && !paused;
        public bool IsPaused => paused;
        /// <summary>True while customer audio is queued or playing (used for mic echo gating).</summary>
        public bool HasAudio => responseActive || playing || (Buffer != null && Buffer.Available > 0);
        private volatile bool responseActive; // from response_start until the reply is fully played or cleared
        public float OutputRms => Volatile.Read(ref outputRms);
        public int Underruns => underruns;
        public long FirstSampleTicks => Interlocked.Read(ref firstSampleTicks);

        /// <summary>Milliseconds of the current reply that have been sent to the speaker.</summary>
        public int PlayedMsCurrentItem
        {
            get
            {
                if (!itemAccounting) return 0; // current reply has not started playing yet
                long read = Buffer.TotalRead - Interlocked.Read(ref itemStartRead);
                return read <= 0 ? 0 : (int)(read * 1000 / SourceRate);
            }
        }

        public void Activate()
        {
            if (Interlocked.Exchange(ref active, 1) == 1) return;
            source = GetComponent<AudioSource>();
            Buffer = new PcmRingBuffer(SourceRate * 60); // ~87 s capacity (power of two)
            int outRate = AudioSettings.outputSampleRate;
            step = (double)SourceRate / outRate;
            prebufferSamples = SourceRate * prebufferMs / 1000;

            dcClip = AudioClip.Create("BOC_RealtimeVoiceCarrier", outRate, 1, outRate, false);
            var ones = new float[outRate];
            for (int i = 0; i < ones.Length; i++) ones[i] = 1f;
            dcClip.SetData(ones, 0);

            previousClip = source.clip;
            previousLoop = source.loop;
            source.Stop();
            source.clip = dcClip;
            source.loop = true;
            source.Play();
        }

        public void Deactivate()
        {
            if (Interlocked.Exchange(ref active, 0) == 0) return;
            playing = false;
            if (source != null)
            {
                source.Stop();
                source.clip = previousClip;
                source.loop = previousLoop;
            }
            if (dcClip != null) Destroy(dcClip);
        }

        /// <summary>Receive thread: a new reply begins. Marks the boundary for played-ms accounting.</summary>
        public void BeginItem()
        {
            Interlocked.Exchange(ref itemStartWritten, Buffer.TotalWritten);
            itemAccounting = false;
            streamEnded = false;
            responseActive = true;
            Interlocked.Exchange(ref firstSampleTicks, 0);
        }

        public void EndOfStream() => streamEnded = true;

        /// <summary>Any thread: stop now and drop queued audio (barge-in).</summary>
        public void StopAndClear()
        {
            paused = false;
            playing = false;
            responseActive = false;
            Buffer.RequestClear();
        }

        public void Pause() => paused = true;
        public void Resume() => paused = false;

        private void OnAudioFilterRead(float[] data, int channels)
        {
            if (Volatile.Read(ref active) == 0 || Buffer == null)
            {
                System.Array.Clear(data, 0, data.Length);
                return;
            }

            Buffer.ServiceClear();

            if (!playing)
            {
                long avail = Buffer.Available;
                if (avail >= prebufferSamples || (streamEnded && avail > 0))
                {
                    playing = true;
                    if (!itemAccounting)
                    {
                        // Start accounting from the first sample of this reply.
                        itemAccounting = true;
                        long startW = Interlocked.Read(ref itemStartWritten);
                        long readNow = Buffer.TotalRead;
                        Interlocked.Exchange(ref itemStartRead, startW > readNow ? startW : readNow);
                    }
                    frac = 0; s0 = 0; Buffer.TryRead(out s1);
                    if (Interlocked.Read(ref firstSampleTicks) == 0)
                        Interlocked.Exchange(ref firstSampleTicks, System.Diagnostics.Stopwatch.GetTimestamp());
                }
            }

            float sumSq = 0f;
            int frames = data.Length / channels;
            for (int f = 0; f < frames; f++)
            {
                float v = 0f;
                if (playing && !paused)
                {
                    frac += step;
                    while (frac >= 1.0)
                    {
                        frac -= 1.0;
                        s0 = s1;
                        if (!Buffer.TryRead(out s1))
                        {
                            // Empty: either the reply finished, or the network fell behind
                            // (underrun). Either way stop and wait for the prebuffer again.
                            s1 = 0f;
                            if (!streamEnded) underruns++;
                            playing = false;
                            break;
                        }
                    }
                    v = s0 + (s1 - s0) * (float)frac;
                }
                sumSq += v * v;
                int i = f * channels;
                for (int c = 0; c < channels; c++) data[i + c] *= v;
            }

            // Smoothed output level, read by the mic streamer for echo-aware barge-in.
            float rms = Mathf.Sqrt(sumSq / Mathf.Max(1, frames));
            Volatile.Write(ref outputRms, rms > outputRms ? rms : outputRms * 0.85f + rms * 0.15f);

            if (streamEnded && Buffer.Available == 0) { playing = false; responseActive = false; }

            OutputTap?.OnVoiceSamples(data, channels);
        }

        private void OnDisable() => Deactivate();
    }
}
