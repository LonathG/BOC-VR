// Baseline benchmark of the legacy HTTP pipeline (/transcribe -> /chat -> /speak) on a running backend.
// Mirrors what Unity does: 16 kHz WAV upload, full JSON reply, full WAV download before playback.
const fs = require("fs");
const path = require("path");
const BASE = process.env.BASE || "http://127.0.0.1:3000";
const ROUNDS = Number(process.env.ROUNDS || 2);
const UNITY_SILENCE_S = 1.2; // MicrophoneRecorder.silenceDuration

function readPcm(file) { const b = fs.readFileSync(file); return new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length)); }
function to16kWav(pcm24) {
  const n = Math.floor(pcm24.length * 2 / 3), out = Buffer.alloc(44 + n * 2);
  for (let i = 0; i < n; i++) { const p = i * 1.5, a = Math.floor(p), f = p - a; const s = pcm24[a] * (1 - f) + (pcm24[a + 1] || 0) * f; out.writeInt16LE(Math.round(s), 44 + i * 2); }
  out.write("RIFF", 0); out.writeUInt32LE(36 + n * 2, 4); out.write("WAVE", 8); out.write("fmt ", 12); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(16000, 24); out.writeUInt32LE(32000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write("data", 36); out.writeUInt32LE(n * 2, 40); return out;
}
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };

(async () => {
  const rows = [];
  for (let r = 0; r < ROUNDS; r++) {
    const history = [];
    for (const id of ["en1", "en2", "en3", "en4", "en5"]) {
      const wav = to16kWav(readPcm(path.join(__dirname, "fixtures", id + ".wav")));
      const fd = new FormData(); fd.append("audio", new Blob([wav], { type: "audio/wav" }), "recording.wav");
      let t = performance.now();
      const tr = await (await fetch(BASE + "/transcribe", { method: "POST", body: fd })).json();
      const stt = performance.now() - t;
      t = performance.now();
      const ch = await (await fetch(BASE + "/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: tr.text, history }) })).json();
      const chat = performance.now() - t;
      history.push({ role: "user", content: tr.text }, { role: "assistant", content: ch.reply });
      t = performance.now();
      const sp = await fetch(BASE + "/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: ch.reply }) });
      const ttfb = performance.now() - t;
      const audio = Buffer.from(await sp.arrayBuffer());
      const tts = performance.now() - t;
      const row = { round: r, id, stt_ms: Math.round(stt), chat_ms: Math.round(chat), tts_ttfb_ms: Math.round(ttfb), tts_ms: Math.round(tts),
        reply_words: ch.reply.split(/\s+/).length, reply_audio_s: +((audio.length - 44) / 48000).toFixed(2),
        total_after_speech_end_ms: Math.round(UNITY_SILENCE_S * 1000 + stt + chat + tts), text: tr.text, reply: ch.reply };
      rows.push(row); console.log(JSON.stringify(row));
    }
  }
  const s = k => ({ median: pct(rows.map(x => x[k]), 50), p95: pct(rows.map(x => x[k]), 95) });
  const summary = { n: rows.length, stt: s("stt_ms"), chat: s("chat_ms"), tts: s("tts_ms"), total: s("total_after_speech_end_ms") };
  console.log("SUMMARY", JSON.stringify(summary));
  fs.writeFileSync(path.join(__dirname, "results", "legacy-baseline.json"), JSON.stringify({ when: new Date().toISOString(), summary, rows }, null, 2));
})();
