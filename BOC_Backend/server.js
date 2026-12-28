
const express = require("express");
const OpenAI = require("openai");
const { toFile } = require("openai");
const multer = require("multer");

require("dotenv").config();

const app = express();
const PORT = Number(process.env.PORT || 3000);
// 127.0.0.1 for PC/Link testing. Set HOST=0.0.0.0 (plus RELAY_TOKEN) so a standalone Quest on the LAN can connect.
const HOST = process.env.HOST || "127.0.0.1";
const { attachRealtimeRelay } = require("./realtime/relay");
// Training dashboard: auth, employees, sessions, assessments, analytics (/api, /api/live).
const training = require("./training");
const { requireVrDevice } = require("./training/auth");

const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY
});

app.disable("x-powered-by");

// Hosted deployment (Render etc.): the platform's proxy terminates HTTPS. TRUST_PROXY = number of proxy hops in
// front of this process (Render: 1; Vercel rewrite + Render: 2), so req.ip is the real client for rate limits/audit.
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

// Refuse to start a public deployment with unsafe settings.
if (process.env.PUBLIC_DEPLOYMENT === "1") {
    const problems = [];
    if (!process.env.OPENAI_API_KEY) problems.push("OPENAI_API_KEY is not set");
    // DATABASE_ON_SERVER=1: PostgreSQL really does run on this same server (VPS), so a local address is intended.
    if (!process.env.DATABASE_URL || (process.env.DATABASE_ON_SERVER !== "1" && /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL))) problems.push("DATABASE_URL must point at the hosted database (or set DATABASE_ON_SERVER=1 if it runs on this server)");
    if ((process.env.VR_DEVICE_TOKEN || "").length < 32) problems.push("VR_DEVICE_TOKEN must be at least 32 characters");
    if (process.env.RELAY_TOKEN && process.env.RELAY_TOKEN.length < 32) problems.push("RELAY_TOKEN must be at least 32 characters (or leave it unset to use VR_DEVICE_TOKEN)");
    if (process.env.COOKIE_SECURE !== "1") problems.push("COOKIE_SECURE must be 1 (HTTPS)");
    if (!process.env.DASHBOARD_ORIGINS || /localhost|127\.0\.0\.1/.test(process.env.DASHBOARD_ORIGINS)) problems.push("DASHBOARD_ORIGINS must list the hosted dashboard URL(s)");
    if (problems.length) {
        console.error("PUBLIC_DEPLOYMENT=1 but: " + problems.join("; "));
        process.exit(1);
    }
}

// Liveness for the hosting platform (no secrets, no database call).
app.get("/healthz", (req, res) => res.json({ ok: true }));

training.mount(app);

app.use(express.json());

// Audio upload configuration
const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 25 * 1024 * 1024
    }
});

// AI Customer Instructions
const customerInstructions = `
You are a virtual customer visiting a Sri Lankan bank.

CUSTOMER PROFILE:
Name: Kasun Perera
Age: 35

SCENARIO:
You attempted to withdraw LKR 20,000 from an ATM.
Your account was debited, but no cash was dispensed.
The incident happened 15 minutes ago.
The ATM is located outside the bank branch.

BEHAVIOUR:
You are frustrated but initially polite.
Become calmer if the employee is helpful.
Become more frustrated if the employee is dismissive.

CONVERSATION RULES:
- Remember previous interactions.
- Maintain consistent scenario details.
- Do not change the transaction amount or location.
- Only reveal information when appropriate.
- Keep responses short and natural.
- Always remain in character as the customer.
- Never act as the bank employee.
`;

// Server health check
app.get("/", (req, res) => {
    res.json({
        status: "online",
        message: "Bank VR Backend is running"
    });
});

// AI Chat Endpoint
app.post("/chat", requireVrDevice, async (req, res) => {
    try {
        const { message, history = [] } = req.body;

        if (typeof message !== "string" || !message.trim()) {
            return res.status(400).json({
                error: "A message is required"
            });
        }

        if (!Array.isArray(history) ||
            !history.every(item =>
                item &&
                ["user", "assistant"].includes(item.role) &&
                typeof item.content === "string"
            )) {
            return res.status(400).json({
                error: "Invalid conversation history"
            });
        }

        const conversation = [
            ...history,
            {
                role: "user",
                content: message
            }
        ];

        const response = await openai.responses.create({
            model: "gpt-5.4-mini",
            instructions: customerInstructions,
            input: conversation,
            store: false
        });

        res.json({
            reply: response.output_text
        });

    } catch (error) {
        console.error("AI error:", error.message);

        res.status(500).json({
            error: "AI response failed"
        });
    }
});

// Speech-to-Text Endpoint
app.post("/transcribe", requireVrDevice, upload.single("audio"), async (req, res) => {
    try {
        if (!req.file || !req.file.size) {
            return res.status(400).json({
                error: "Audio file is required"
            });
        }

        console.log("Audio received:", req.file.originalname);

        const audioFile = await toFile(
            req.file.buffer,
            req.file.originalname,
            { type: req.file.mimetype }
        );

        const transcription = await openai.audio.transcriptions.create({
            file: audioFile,
            model: "gpt-transcribe"
        });

        console.log("Transcription completed");

        res.json({
            text: transcription.text
        });

    } catch (error) {
        console.error("Transcription error:", error.message);

        res.status(500).json({
            error: "Speech recognition failed"
        });
    }
});

function finalizeSpeechWav(wav) {
    if (wav.length < 12 ||
        wav.toString("ascii", 0, 4) !== "RIFF" ||
        wav.toString("ascii", 8, 12) !== "WAVE") {
        throw new Error("Expected a RIFF/WAVE speech response");
    }

    const unknownSize = 0xffffffff;

    // The speech API can use placeholder sizes while streaming WAV data.
    for (let offset = 12; offset + 8 <= wav.length;) {
        const size = wav.readUInt32LE(offset + 4);
        const payloadStart = offset + 8;

        if (wav.toString("ascii", offset, offset + 4) === "data") {
            if (size === unknownSize) {
                // In this streaming format the audio data runs to EOF.
                wav.writeUInt32LE(wav.length - payloadStart, offset + 4);
            } else if (size > wav.length - payloadStart) {
                break;
            }

            if (wav.readUInt32LE(4) === unknownSize) {
                wav.writeUInt32LE(wav.length - 8, 4);
            }

            return wav;
        }

        offset = payloadStart + size + (size % 2);
    }

    throw new Error("Speech WAV has no complete audio data chunk");
}

// Text-to-Speech Endpoint
app.post("/speak", requireVrDevice, async (req, res) => {
    try {
        const { text } = req.body || {};

        if (typeof text !== "string" ||
            !text.trim() ||
            text.length > 4096) {
            return res.status(400).json({
                error: "Valid speech text is required"
            });
        }

        console.log("Generating Kasun's voice...");

        const startTime = Date.now();

        const speech = await openai.audio.speech.create({
            model: "gpt-4o-mini-tts",
            voice: "onyx",
            input: text.trim(),
            instructions: `
                Speak naturally as a 35-year-old Sri Lankan
                male bank customer.

                Use a conversational Sri Lankan English accent.
                Sound mildly frustrated but respectful.
                Avoid sounding robotic or overly dramatic.
                Use natural pauses and realistic pacing.
            `,
            response_format: "wav",
            speed: 1.0
        });

        const audioBuffer = finalizeSpeechWav(
            Buffer.from(await speech.arrayBuffer())
        );

        console.log(
            "Voice generated in:",
            ((Date.now() - startTime) / 1000).toFixed(2),
            "seconds"
        );

        res.set({
            "Content-Type": "audio/wav",
            "Content-Length": audioBuffer.length,
            "Cache-Control": "no-store"
        });

        res.send(audioBuffer);

    } catch (error) {
        console.error("Voice generation error:", error.message);

        res.status(500).json({
            error: "Voice generation failed"
        });
    }
});

// Audio upload error handling
app.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
        return res.status(400).json({
            error: error.message
        });
    }

    next(error);
});

// Start Server
const server = app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST}:${PORT}`);
    console.log("Realtime voice relay: ws://" + HOST + ":" + PORT + "/realtime");
    console.log("AI Chat: POST /chat");
    console.log("Speech Recognition: POST /transcribe");
    console.log("Voice Generation: POST /speak");
    console.log("Training dashboard API: http://" + HOST + ":" + PORT + "/api  (live updates: /api/live)");
});

// Low-latency speech-to-speech relay (OpenAI Realtime). Legacy endpoints above stay as fallback.
attachRealtimeRelay(server, openai, console.log, training.relayHooks);
training.start(server, openai);
