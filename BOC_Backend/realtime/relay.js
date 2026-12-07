// Low-latency voice relay: Unity <-> this backend <-> OpenAI Realtime API (WebSocket).
//
// The OpenAI API key never leaves this process. Unity talks a small protocol:
//   client -> server  text  {type:"start", scenario, personality, language, customerSpeaksFirst}
//                     binary raw PCM16 mono 24 kHz microphone frames
//                     text  {type:"interrupted", itemId, playedMs}   (barge-in: audio actually heard)
//                     text  {type:"text", text}                       (typed trainee input)
//                     text  {type:"end", completed?}                  (completed: trainee finished the training)
//   server -> client  text  {type:"ready"|"speech_started"|"speech_stopped"|"response_start"|"response_done"|
//                            "customer_transcript"|"trainee_transcript"|"emotion"|"metrics"|"error"|"ended", ...}
//                     binary raw PCM16 mono 24 kHz customer audio for the item announced by the last response_start
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");
const { loadScenario, buildInstructions, PERSONALITIES, LANGUAGE_RULES } = require("./persona");
const emotion = require("./emotion");
const behavior = require("./behavior");

const OPENAI_URL = "wss://api.openai.com/v1/realtime?model=";
const ALLOWED_MODELS = ["gpt-realtime-2.1", "gpt-realtime-2.1-mini", "gpt-realtime-2", "gpt-realtime-mini", "gpt-realtime"];
const SESSIONS_DIR = path.join(__dirname, "..", "sessions");
const BYTES_PER_MS = 48; // 24 kHz * 2 bytes

function cfg() {
  return {
    // English: the mini model is fast and natural enough. Sinhala/Tamil: the full model was clearly
    // more coherent in testing (mini mixed languages and mispronounced amounts), so it is the default there.
    model: process.env.REALTIME_MODEL || "gpt-realtime-2.1-mini",
    modelByLanguage: {
      si: process.env.REALTIME_MODEL_SI || "gpt-realtime-2.1",
      ta: process.env.REALTIME_MODEL_TA || "gpt-realtime-2.1",
    },
    voice: process.env.REALTIME_VOICE || "",
    vad: process.env.REALTIME_VAD || "server_vad",
    // 350 ms: a response can start speculatively on a short pause; if the trainee keeps talking the
    // server cancels it before its audio reaches the speaker, so short silences rarely cause audible false starts.
    silenceMs: Number(process.env.REALTIME_SILENCE_MS || 350),
    vadThreshold: Number(process.env.REALTIME_VAD_THRESHOLD || 0.55),
    eagerness: process.env.REALTIME_EAGERNESS || "high",
    reasoning: process.env.REALTIME_REASONING || "",
    transcribeModel: process.env.REALTIME_TRANSCRIBE_MODEL || "gpt-transcribe",
    emotionModel: process.env.EMOTION_MODEL || "gpt-5.4-mini",
    // Voice relay secret. Falls back to the headset token, so one secret covers both on a hosted backend.
    relayToken: process.env.RELAY_TOKEN || process.env.VR_DEVICE_TOKEN || "",
    saveTranscripts: process.env.SAVE_TRANSCRIPTS !== "0",
  };
}

class RealtimeSession {
  constructor(client, openai, log, hooks) {
    this.hooks = hooks || {};      // training-session hooks (dashboard); called off the audio path
    this.trainingSessionId = null;
    this.id = crypto.randomUUID();
    this.client = client;
    this.openai = openai; // REST client (emotion rating)
    this.log = log;
    this.upstream = null;
    this.cfg = cfg();
    this.transcript = [];        // {role, text, heard?, itemId}
    this.cancelled = new Set();  // response ids whose remaining audio must be dropped
    this.audioMsByItem = new Map();
    this.currentResponseId = null;
    this.currentItemId = null;
    this.firstAudioSent = false;
    this.tSpeechStopped = 0;
    this.usage = { audio_in: 0, audio_out: 0, text_in: 0, text_out: 0, cached_in: 0, transcribe_s: 0 };
    this.turns = [];
    this.pendingAudio = [];
    this.started = false;
    this.closed = false;
  }

  sendClient(obj) {
    if (this.client.readyState === WebSocket.OPEN) this.client.send(JSON.stringify(obj));
  }
  hook(name, ...args) {
    const fn = this.hooks[name];
    if (!fn) return;
    try { fn(this, ...args); } catch (e) { this.log(`[rt] hook ${name} failed: ${e.message}`); }
  }
  // Ends the conversation from the backend (trainer ended the session on the dashboard).
  completeTraining(reason) {
    this.sendClient({ type: "training_completed", reason });
    this.close(reason || "completed");
  }
  sendUp(obj) {
    if (this.upstream && this.upstream.readyState === WebSocket.OPEN) this.upstream.send(JSON.stringify(obj));
  }

  // ---------- client side ----------
  onClientMessage(data, isBinary) {
    if (isBinary) {
      if (!this.started) return;
      const b64 = Buffer.from(data).toString("base64");
      if (this.upstream && this.upstream.readyState === WebSocket.OPEN) this.sendUp({ type: "input_audio_buffer.append", audio: b64 });
      return;
    }
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return this.sendClient({ type: "error", message: "bad json" }); }
    switch (msg.type) {
      case "start": return this.start(msg);
      case "interrupted": return this.onInterrupted(msg);
      case "text": return this.onText(msg.text);
      case "end": return this.close(msg.completed ? "completed" : "client ended");
      case "ping": return this.sendClient({ type: "pong", t: msg.t });
    }
  }

  start(msg) {
    if (this.started) return;
    // Connections from this PC (Unity Editor) are trusted without a token, except on a public deployment.
    if (!this.trustedLocal && !tokenOk(msg.token, this.cfg.relayToken)) {
      this.sendClient({ type: "error", message: "unauthorized" });
      return this.close("unauthorized");
    }
    try {
      this.scenario = loadScenario(msg.scenario);
    } catch (e) {
      return this.sendClient({ type: "error", message: e.message });
    }
    this.language = LANGUAGE_RULES[msg.language] ? msg.language : "en";
    const personality = PERSONALITIES[msg.personality] ? msg.personality : this.scenario.starting_personality;
    this.mood = emotion.initialState(personality);
    this.behavior = behavior.defaultFor(this.mood);
    if (this.cfg.modelByLanguage[this.language]) this.cfg.model = this.cfg.modelByLanguage[this.language];
    // Benchmark overrides (bounded): model + VAD parameters.
    if (msg.model && ALLOWED_MODELS.includes(msg.model)) this.cfg.model = msg.model;
    if (msg.vad === "server_vad" || msg.vad === "semantic_vad") this.cfg.vad = msg.vad;
    if (Number.isFinite(msg.silenceMs)) this.cfg.silenceMs = Math.max(200, Math.min(1500, msg.silenceMs));
    if (["low", "medium", "high", "auto"].includes(msg.eagerness)) this.cfg.eagerness = msg.eagerness;
    if (["", "minimal", "low", "medium"].includes(msg.reasoning)) this.cfg.reasoning = msg.reasoning;
    this.customerSpeaksFirst = msg.customerSpeaksFirst !== false;
    this.started = true;
    this.tConnect = Date.now();
    if (typeof msg.trainingSessionId === "string" && /^[0-9a-f-]{36}$/i.test(msg.trainingSessionId)) {
      this.trainingSessionId = msg.trainingSessionId;
      this.hook("onStart");
    }

    this.upstream = new WebSocket(OPENAI_URL + encodeURIComponent(this.cfg.model), {
      headers: { Authorization: "Bearer " + process.env.OPENAI_API_KEY },
      perMessageDeflate: false,
    });
    this.upstream.on("open", () => {
      this.log(`[rt ${this.id.slice(0, 8)}] upstream open in ${Date.now() - this.tConnect} ms (${this.cfg.model})`);
      this.sendUp({ type: "session.update", session: this.sessionConfig(true) });
    });
    this.upstream.on("message", d => this.onUpstream(d));
    this.upstream.on("error", e => { this.log("[rt] upstream error: " + e.message); this.sendClient({ type: "error", message: "voice service connection error" }); });
    this.upstream.on("close", (code) => { if (!this.closed) { this.sendClient({ type: "error", message: "voice service closed (" + code + ")" }); this.close("upstream closed"); } });
  }

  sessionConfig(full) {
    const s = {
      type: "realtime",
      instructions: buildInstructions({ scenario: this.scenario, personality: this.mood.personality, emotion: this.mood, language: this.language }),
    };
    if (!full) return s;
    const td = this.cfg.vad === "semantic_vad"
      ? { type: "semantic_vad", eagerness: this.cfg.eagerness, create_response: true, interrupt_response: true }
      : { type: "server_vad", threshold: this.cfg.vadThreshold, prefix_padding_ms: 300, silence_duration_ms: this.cfg.silenceMs, create_response: true, interrupt_response: true };
    Object.assign(s, {
      output_modalities: ["audio"],
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 24000 },
          noise_reduction: { type: "near_field" },
          // Realtime transcription has no Sinhala language code (rejects "si"): let it auto-detect.
          transcription: this.language === "si"
            ? { model: this.cfg.transcribeModel, prompt: "සිංහල භාෂාවෙන් කතා කරන බැංකු සේවකයෙක් සහ පාරිභෝගිකයෙක්." }
            : { model: this.cfg.transcribeModel, language: this.language },
          turn_detection: td,
        },
        output: {
          format: { type: "audio/pcm", rate: 24000 },
          voice: this.cfg.voice || this.scenario.customer.voice || "cedar",
          speed: 1.0,
        },
      },
    });
    if (this.cfg.reasoning) s.reasoning = { effort: this.cfg.reasoning };
    return s;
  }

  onText(text) {
    if (typeof text !== "string" || !text.trim() || !this.upstream) return;
    text = text.trim().slice(0, 2000);
    this.interruptActive(null, 0);
    this.transcript.push({ role: "trainee", text, at: new Date().toISOString() });
    this.hook("onTranscript");
    this.sendUp({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
    this.tSpeechStopped = Date.now();
    this.sendUp({ type: "response.create" });
    this.rateMood();
  }

  // Unity reports how much of an item the trainee actually heard before barging in.
  onInterrupted({ itemId, playedMs }) {
    this.interruptActive(itemId, playedMs);
  }

  interruptActive(itemId, playedMs) {
    if (this.currentResponseId && !this.responseDone) {
      this.cancelled.add(this.currentResponseId);
      this.sendUp({ type: "response.cancel" });
    }
    if (!itemId) return;
    const total = this.audioMsByItem.get(itemId) || 0;
    const end = Math.max(0, Math.min(Math.floor(playedMs || 0), Math.floor(total)));
    if (end < total) {
      this.sendUp({ type: "conversation.item.truncate", item_id: itemId, content_index: 0, audio_end_ms: end });
      const entry = this.transcript.find(t => t.itemId === itemId);
      if (entry) {
        // Approximate the words actually heard (the API drops the unheard transcript server-side).
        const words = (entry.text || "").split(/\s+/);
        entry.heard = words.slice(0, Math.round(words.length * (total ? end / total : 0))).join(" ") + " —";
        entry.interrupted = true;
      }
      this.log(`[rt ${this.id.slice(0, 8)}] barge-in: truncated ${itemId} at ${end}/${Math.round(total)} ms`);
    }
  }

  // ---------- upstream side ----------
  onUpstream(data) {
    let ev;
    try { ev = JSON.parse(data.toString()); } catch { return; }
    switch (ev.type) {
      case "session.updated":
        if (!this.ready) {
          this.ready = true;
          this.sendClient({ type: "ready", sessionId: this.id, model: this.cfg.model, voice: this.cfg.voice || this.scenario.customer.voice, emotion: this.mood.label, setupMs: Date.now() - this.tConnect,
            behavior: this.behavior, upset: this.mood.upset, avatar: (this.scenario.customer && this.scenario.customer.avatar) || "",
            customer: this.scenario.customer ? { age: this.scenario.customer.age, gender: this.scenario.customer.gender } : null });
          if (this.customerSpeaksFirst) {
            this.tSpeechStopped = Date.now();
            this.sendUp({ type: "response.create" }); // opening line comes from the "# Opening" section of the instructions
          }
        }
        break;
      case "input_audio_buffer.speech_started":
        this.sendClient({ type: "speech_started", audioStartMs: ev.audio_start_ms });
        if (ev.item_id && !this.transcript.some(t => t.itemId === ev.item_id)) this.transcript.push({ role: "trainee", text: "", itemId: ev.item_id, pending: true, at: new Date().toISOString() });
        if (this.currentResponseId && !this.responseDone) this.cancelled.add(this.currentResponseId);
        clearTimeout(this.rateTimer);
        break;
      case "input_audio_buffer.speech_stopped":
        this.tSpeechStopped = Date.now();
        this.sendClient({ type: "speech_stopped", audioEndMs: ev.audio_end_ms });
        break;
      case "response.created":
        this.currentResponseId = ev.response.id;
        this.responseDone = false;
        this.firstAudioSent = false;
        break;
      case "response.output_item.added":
        if (ev.item && ev.item.type === "message" && ev.item.role === "assistant") {
          this.currentItemId = ev.item.id;
          this.audioMsByItem.set(ev.item.id, 0);
          this.transcript.push({ role: "customer", text: "", itemId: ev.item.id, emotion: this.mood.label, at: new Date().toISOString() });
          if (!this.cancelled.has(ev.response_id)) this.sendClient({ type: "response_start", itemId: ev.item.id, responseId: ev.response_id, emotion: this.mood.label });
        }
        break;
      case "response.output_audio.delta": {
        if (this.cancelled.has(ev.response_id)) break;
        const pcm = Buffer.from(ev.delta, "base64");
        this.audioMsByItem.set(ev.item_id, (this.audioMsByItem.get(ev.item_id) || 0) + pcm.length / BYTES_PER_MS);
        if (!this.firstAudioSent) {
          this.firstAudioSent = true;
          const ms = Date.now() - this.tSpeechStopped;
          this.turns.push({ serverFirstAudioMs: ms });
          this.sendClient({ type: "metrics", serverFirstAudioMs: ms });
        }
        if (this.client.readyState === WebSocket.OPEN) this.client.send(pcm, { binary: true });
        break;
      }
      case "response.output_audio_transcript.done": {
        const entry = this.transcript.find(t => t.itemId === ev.item_id);
        if (entry) entry.text = ev.transcript;
        this.sendClient({ type: "customer_transcript", itemId: ev.item_id, text: ev.transcript });
        this.hook("onTranscript");
        break;
      }
      case "conversation.item.input_audio_transcription.completed": {
        const text = (ev.transcript || "").trim();
        if (ev.usage && ev.usage.type === "duration") this.usage.transcribe_s += ev.usage.seconds || 0;
        if (!text) break;
        if (this.ratedItems && this.ratedItems.has(ev.item_id)) break;
        (this.ratedItems = this.ratedItems || new Set()).add(ev.item_id);
        const entry = this.transcript.find(t => t.itemId === ev.item_id);
        if (entry) { entry.text = text; delete entry.pending; } else this.transcript.push({ role: "trainee", text, itemId: ev.item_id, at: new Date().toISOString() });
        this.sendClient({ type: "trainee_transcript", itemId: ev.item_id, text });
        this.hook("onTranscript");
        // One mood update per trainee turn: a turn may arrive as several VAD segments.
        clearTimeout(this.rateTimer);
        this.rateTimer = setTimeout(() => this.rateMood(), 1200);
        break;
      }
      case "response.done": {
        this.responseDone = true;
        const r = ev.response || {};
        const u = r.usage || {};
        const id = u.input_token_details || {}, od = u.output_token_details || {};
        this.usage.audio_in += id.audio_tokens || 0;
        this.usage.text_in += id.text_tokens || 0;
        this.usage.cached_in += id.cached_tokens || 0;
        this.usage.audio_out += od.audio_tokens || 0;
        this.usage.text_out += od.text_tokens || 0;
        this.sendClient({ type: "response_done", responseId: r.id, itemId: this.currentItemId, status: r.status, usage: u });
        break;
      }
      case "error": {
        const m = (ev.error && ev.error.message) || "unknown";
        if (/no active response|response_cancel_not_active/i.test(m + (ev.error && ev.error.code))) break;
        this.log(`[rt ${this.id.slice(0, 8)}] API error: ${m}`);
        this.sendClient({ type: "error", message: m });
        break;
      }
    }
  }

  async rateMood() {
    if (!this.openai || !this.scenario) return;
    try {
      const rating = await emotion.rateTraineeTurn(this.openai, this.cfg.emotionModel, this.scenario, this.transcript);
      const before = this.mood.label;
      this.mood = emotion.applyRating(this.mood, rating);
      const { cue, fixed } = behavior.validate(rating, this.mood, this.behavior);
      if (fixed.length) this.log(`[rt ${this.id.slice(0, 8)}] behaviour cue corrected: ${fixed.join(", ")}`);
      this.behavior = cue;
      this.sendClient({ type: "emotion", emotion: this.mood.label, upset: this.mood.upset, reason: this.mood.reason, resolved: this.mood.resolved, behavior: cue });
      this.sendUp({ type: "session.update", session: this.sessionConfig(false) });
      if (before !== this.mood.label) this.log(`[rt ${this.id.slice(0, 8)}] emotion ${before} -> ${this.mood.label} (upset ${this.mood.upset})`);
    } catch (e) {
      this.log("[rt] emotion rating failed: " + e.message);
    }
  }

  close(reason) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.rateTimer);
    try { if (this.upstream) this.upstream.close(); } catch {}
    this.sendClient({ type: "ended", reason, usage: this.usage });
    if (this.cfg.saveTranscripts && this.started && this.transcript.length) {
      try {
        fs.mkdirSync(SESSIONS_DIR, { recursive: true });
        fs.writeFileSync(path.join(SESSIONS_DIR, this.id + ".json"), JSON.stringify({
          id: this.id, trainingSessionId: this.trainingSessionId, ended: new Date().toISOString(), scenario: this.scenario.id, language: this.language,
          model: this.cfg.model, finalEmotion: this.mood, transcript: this.transcript, usage: this.usage, turns: this.turns,
        }, null, 2));
      } catch (e) { this.log("[rt] could not save transcript: " + e.message); }
    }
    this.log(`[rt ${this.id.slice(0, 8)}] closed (${reason})`);
    this.hook("onClose", reason);
  }
}

const PUBLIC_DEPLOYMENT = process.env.PUBLIC_DEPLOYMENT === "1";
const LOOPBACK = ip => ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
function isLocalRequest(req) {
  if (PUBLIC_DEPLOYMENT) return false;
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(Boolean);
  return LOOPBACK(req.socket.remoteAddress || "") && fwd.every(LOOPBACK);
}
// No token configured: only local clients may use the relay (it spends the OpenAI key).
function tokenOk(got, expected) {
  got = typeof got === "string" ? got : "";
  if (!expected || got.length !== expected.length) return false;
  return require("crypto").timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

function attachRealtimeRelay(httpServer, openai, log = console.log, hooks = null) {
  const wss = new WebSocket.Server({ server: httpServer, path: "/realtime", perMessageDeflate: false, maxPayload: 1 << 20 });
  wss.on("connection", (ws, req) => {
    ws._socket && ws._socket.setNoDelay(true);
    const session = new RealtimeSession(ws, openai, log, hooks);
    session.trustedLocal = isLocalRequest(req);
    log(`[rt ${session.id.slice(0, 8)}] client connected from ${req.socket.remoteAddress}`);
    ws.on("message", (d, isBinary) => session.onClientMessage(d, isBinary));
    ws.on("close", () => session.close("client disconnected"));
    ws.on("error", () => session.close("client error"));
  });
  return wss;
}

module.exports = { attachRealtimeRelay, RealtimeSession };
