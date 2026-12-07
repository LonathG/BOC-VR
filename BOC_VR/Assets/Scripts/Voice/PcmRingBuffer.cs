using System.Threading;

namespace BOC.Voice
{
    /// <summary>
    /// Lock-free single-producer / single-consumer ring buffer of mono float samples.
    /// Producer: the WebSocket receive thread. Consumer: Unity's audio thread.
    /// Clear() is requested from any thread and performed by the consumer, so the
    /// SPSC contract is never broken.
    /// </summary>
    public sealed class PcmRingBuffer
    {
        private readonly float[] buffer;
        private readonly int mask;
        private long writeCount; // total samples ever written (producer only)
        private long readCount;  // total samples ever read (consumer only)
        private int clearRequested;

        public PcmRingBuffer(int capacityPow2Samples)
        {
            int cap = 1;
            while (cap < capacityPow2Samples) cap <<= 1;
            buffer = new float[cap];
            mask = cap - 1;
        }

        public int Capacity => buffer.Length;
        public long TotalWritten => Interlocked.Read(ref writeCount);
        public long TotalRead => Interlocked.Read(ref readCount);
        public int Available => (int)(TotalWritten - TotalRead);

        /// <summary>Producer: append PCM16 little-endian bytes. Returns samples dropped on overflow.</summary>
        public int WritePcm16(byte[] data, int offset, int byteCount)
        {
            long w = Interlocked.Read(ref writeCount);
            long r = Interlocked.Read(ref readCount);
            int free = buffer.Length - (int)(w - r);
            int samples = byteCount / 2;
            int toWrite = samples < free ? samples : free;
            for (int i = 0; i < toWrite; i++)
            {
                short s = (short)(data[offset + 2 * i] | (data[offset + 2 * i + 1] << 8));
                buffer[(w + i) & mask] = s * (1f / 32768f);
            }
            Interlocked.Exchange(ref writeCount, w + toWrite);
            return samples - toWrite;
        }

        /// <summary>Consumer: read one sample. Returns false when empty.</summary>
        public bool TryRead(out float sample)
        {
            ServiceClear();
            long r = Interlocked.Read(ref readCount);
            if (r >= Interlocked.Read(ref writeCount)) { sample = 0f; return false; }
            sample = buffer[r & mask];
            Interlocked.Exchange(ref readCount, r + 1);
            return true;
        }

        /// <summary>Consumer: perform a pending clear. Returns true if one was performed.</summary>
        public bool ServiceClear()
        {
            if (Interlocked.CompareExchange(ref clearRequested, 0, 1) != 1) return false;
            Interlocked.Exchange(ref readCount, Interlocked.Read(ref writeCount));
            return true;
        }

        /// <summary>Any thread: drop everything currently queued (performed on the next read).</summary>
        public void RequestClear() => Interlocked.Exchange(ref clearRequested, 1);

        public bool ClearPending => Volatile.Read(ref clearRequested) == 1;
    }
}
