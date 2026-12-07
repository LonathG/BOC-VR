// Realtime relay benchmark: simulates the Unity client in real time.
// Streams synthetic trainee speech (20 ms frames), then continuous silence like a live mic,
// simulates playback of the customer audio, and measures
//   end of trainee speech -> first customer audio frame received (what the trainee waits for).
// Usage: node tools/bench-realtime.js [label] ; env: URL, MODEL, VAD, SILENCE_MS, EAGERNESS, REASONING, LANG, LINES, BARGE=1
//   TRAINING_SESSION_ID=<uuid> links the conversation to a dashboard training session (like Unity does),
//   END_COMPLETED=1 ends it as "training completed", DROP=1 drops the socket without an end message.
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");

const URL = process.env.URL || "ws://127.0.0.1:3001/realtime";
const LANG = process.env.LANG_CODE || "en";
const LINES = (process.env.LINES || "en1,en2,en3,en4,en5").split(",");
const LABEL = process.argv[2] || "run";
const FRAME = 480; // 20 ms @ 24 kHz
const PLAYBACK_PREBUFFER_MS = 60; // Unity starts playback after this much audio is queued

const sleep = ms => new Promise(r => setTimeout(r, ms));
function readPcm(id) {
  const b = fs.readFileSync(path.join(__dirname, "fixtures", id + ".wav"));
  return new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length));
}
function trim(pcm) { // drop TTS lead/trail silence so "end of speech" is the real last word
  const th = 600; let a = 0, z = pcm.length - 1;
  while (a < pcm.length && Math.abs(pcm[a]) < th) a++;
  while (z > a && Math.abs(pcm[z]) < th) z--;
  return pcm.slice(Math.max(0, a - 2400), Math.min(pcm.length, z + 1));
}
const pct = (arr, p) => { if (!arr.length) return null; const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };

(async () => {
  const ws = new WebSocket(URL, { perMessageDeflate: false });
  await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  ws._socket.setNoDelay(true);

  const st = { audio: {}, item: null, itemAudioMs: 0, playStart: 0, done: true, firstAudioAt: 0, events: [], staleBytes: 0, acceptAudio: true, transcripts: [], emotions: [], usage: null, serverFirst: [] };
  ws.on("message", (d, bin) => {
    const now = performance.now();
    if (bin) {
      if (!st.acceptAudio) { st.staleBytes += d.length; return; }
      if (!st.firstAudioAt) { st.firstAudioAt = now; st.playStart = now + PLAYBACK_PREBUFFER_MS; }
      st.itemAudioMs += d.length / 48;
      if (process.env.SAVE_AUDIO) (st.audio[st.item] = st.audio[st.item] || []).push(Buffer.from(d));
      return;
    }
    const m = JSON.parse(d.toString());
    st.events.push({ t: now, type: m.type });
    if (m.type === "response_start") { st.item = m.itemId; st.itemAudioMs = 0; st.firstAudioAt = 0; st.done = false; st.acceptAudio = true; }
    if (m.type === "response_done") st.done = true;
    if (m.type === "speech_started") { st.speechStartedAt = now; st.acceptAudio = false; }
    if (m.type === "speech_stopped") st.speechStoppedAt = now;
    if (m.type === "customer_transcript") st.transcripts.push({ role: "customer", text: m.text });
    if (m.type === "trainee_transcript") st.transcripts.push({ role: "trainee", text: m.text });
    if (m.type === "emotion") st.emotions.push(m.emotion + "(" + m.upset + ")");
    if (m.type === "metrics") st.serverFirst.push(m.serverFirstAudioMs);
    if (m.type === "ended") st.usage = m.usage;
    if (m.type === "error") console.log("ERROR", m.message);
    if (m.type === "ready") st.ready = m;
  });

  // Mic pump: always sends 20 ms frames in real time (speech when queued, otherwise silence).
  let queue = null, qi = 0, speechEndAt = 0, onSpeechEnd = null;
  const silent = Buffer.alloc(FRAME * 2);
  let tNext = performance.now();
  let pumping = true;
  (async function pump() {
    while (pumping) {
      if (queue && qi < queue.length) {
        const f = queue.subarray(qi, qi + FRAME); qi += FRAME;
        ws.send(Buffer.from(f.buffer, f.byteOffset, f.byteLength), { binary: true });
        if (qi >= queue.length) { speechEndAt = performance.now(); queue = null; onSpeechEnd && onSpeechEnd(); }
      } else if (ws.readyState === 1) ws.send(silent, { binary: true });
      tNext += 20; const w = tNext - performance.now(); if (w > 0) await sleep(w);
    }
  })();

  ws.send(JSON.stringify({ type: "start", scenario: "atm_cash_not_dispensed", language: LANG, personality: process.env.PERSONALITY || undefined,
    model: process.env.MODEL, vad: process.env.VAD, silenceMs: process.env.SILENCE_MS ? Number(process.env.SILENCE_MS) : undefined,
    eagerness: process.env.EAGERNESS, reasoning: process.env.REASONING, customerSpeaksFirst: true, trainingSessionId: process.env.TRAINING_SESSION_ID || undefined }));
  const t0 = performance.now();
  while (!st.ready) await sleep(10);
  const setupMs = performance.now() - t0;

  async function waitPlaybackDone(timeout = 30000) {
    const t = performance.now();
    while (performance.now() - t < timeout) {
      if (st.done && st.firstAudioAt && performance.now() >= st.playStart + st.itemAudioMs + 250) return true;
      await sleep(20);
    }
    return false;
  }
  await waitPlaybackDone();
  const openingMs = st.firstAudioAt ? Math.round(st.firstAudioAt - t0 - setupMs) : null;

  const rows = [];
  for (const id of LINES) {
    st.firstAudioAt = 0; st.speechStoppedAt = 0; st.done = false;
    const pcm = trim(readPcm(id));
    await new Promise(res => { onSpeechEnd = res; qi = 0; queue = pcm; });
    const t = performance.now();
    while (!st.firstAudioAt && performance.now() - t < 15000) await sleep(2);
    const row = {
      id, speech_s: +(pcm.length / 24000).toFixed(2),
      vad_detect_ms: st.speechStoppedAt ? Math.round(st.speechStoppedAt - speechEndAt) : null,
      first_audio_ms: st.firstAudioAt ? Math.round(st.firstAudioAt - speechEndAt) : null,
      first_audible_ms: st.firstAudioAt ? Math.round(st.firstAudioAt - speechEndAt + PLAYBACK_PREBUFFER_MS) : null,
    };
    await waitPlaybackDone();
    row.reply_audio_s = +(st.itemAudioMs / 1000).toFixed(2);
    rows.push(row); console.log(JSON.stringify(row));
  }

  let barge = null;
  if (process.env.BARGE === "1") {
    // Ask something that needs a longer answer, then interrupt 1.2 s into the customer's reply.
    st.firstAudioAt = 0; st.done = false;
    const q = trim(readPcm("en2"));
    await new Promise(res => { onSpeechEnd = res; qi = 0; queue = q; });
    while (!st.firstAudioAt) await sleep(2);
    await sleep(1200 + PLAYBACK_PREBUFFER_MS);
    const interruptedItem = st.item;
    const played = Math.round(performance.now() - st.playStart);
    const totalBefore = st.itemAudioMs;
    const tBarge = performance.now();
    st.speechStartedAt = 0; st.staleBytes = 0;
    qi = 0; queue = trim(readPcm("en3")); // trainee barges in; local playback stops immediately (simulated)
    while (!st.speechStartedAt && performance.now() - tBarge < 3000) await sleep(2);
    ws.send(JSON.stringify({ type: "interrupted", itemId: interruptedItem, playedMs: played }));
    const detectMs = st.speechStartedAt ? Math.round(st.speechStartedAt - tBarge) : null;
    st.firstAudioAt = 0; st.done = false;
    await new Promise(res => { onSpeechEnd = res; if (!queue) res(); });
    const t2 = performance.now();
    while (!st.firstAudioAt && performance.now() - t2 < 15000) await sleep(2);
    barge = { interrupted_after_ms: played, audio_received_before_ms: Math.round(totalBefore), server_speech_started_ms: detectMs,
      stale_bytes_after_speech_started: st.staleBytes, new_reply_first_audio_ms: st.firstAudioAt ? Math.round(st.firstAudioAt - speechEndAt) : null };
    await waitPlaybackDone();
    console.log("BARGE", JSON.stringify(barge));
  }

  pumping = false;
  if (process.env.DROP === "1") { ws.terminate(); console.log("DROPPED"); return; }
  ws.send(JSON.stringify({ type: "end", completed: process.env.END_COMPLETED === "1" }));
  while (!st.usage) await sleep(20);
  ws.close();

  const fa = rows.map(r => r.first_audible_ms).filter(x => x != null);
  const vd = rows.map(r => r.vad_detect_ms).filter(x => x != null);
  const summary = { label: LABEL, model: st.ready.model, lang: LANG, setup_ms: Math.round(setupMs), opening_first_audio_ms: openingMs,
    first_audible: { median: pct(fa, 50), p95: pct(fa, 95), n: fa.length }, vad_detect: { median: pct(vd, 50), p95: pct(vd, 95) },
    server_first_audio: { median: pct(st.serverFirst, 50) }, emotions: st.emotions, usage: st.usage, barge };
  console.log("SUMMARY", JSON.stringify(summary));
  console.log("TRANSCRIPT\n" + st.transcripts.map(t => t.role + ": " + t.text).join("\n"));
  fs.mkdirSync(path.join(__dirname, "results"), { recursive: true });
  if (process.env.SAVE_AUDIO) Object.values(st.audio).forEach((chunks, i) => {
    const pcm = Buffer.concat(chunks), h = Buffer.alloc(44);
    h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
    h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
    fs.writeFileSync(path.join(__dirname, "results", `audio-${LABEL}-${i}.wav`), Buffer.concat([h, pcm]));
  });
  fs.writeFileSync(path.join(__dirname, "results", `rt-${LABEL}.json`), JSON.stringify({ when: new Date().toISOString(), summary, rows, transcript: st.transcripts }, null, 2));
})().catch(e => { console.error(e); process.exit(1); });
