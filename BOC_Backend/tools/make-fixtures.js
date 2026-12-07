// Generates synthetic trainee utterances (24 kHz mono PCM16 WAV) used by the latency benchmarks.
// No real customer data: all lines are scripted test phrases.
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const fs = require("fs");
const path = require("path");
const OpenAI = require("openai");
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const lines = {
  en1: "Good morning sir, welcome to the bank. How can I help you today?",
  en2: "I'm sorry to hear that. Can you tell me which ATM you used and roughly what time it happened?",
  en3: "Okay. Do you have the transaction slip or the SMS alert with the reference number?",
  en4: "Thank you. I will log a dispute right now. The amount is usually reversed within three to five working days.",
  en5: "Is there anything else I can help you with today?",
  si1: "සුභ උදෑසනක් මහත්මයා. මම ඔබට උදව් කරන්නේ කොහොමද?",
  si2: "කණගාටුයි. ඔබ ATM එක භාවිතා කළේ කීයටද කියලා කියන්න පුළුවන්ද?",
  ta1: "வணக்கம் ஐயா. நான் உங்களுக்கு எப்படி உதவ முடியும்?",
  ta2: "மன்னிக்கவும். நீங்கள் எந்த நேரத்தில் ATM ஐ பயன்படுத்தினீர்கள்?",
};

(async () => {
  for (const [id, text] of Object.entries(lines)) {
    const out = path.join(__dirname, "fixtures", id + ".wav");
    if (fs.existsSync(out)) continue;
    const r = await openai.audio.speech.create({
      model: "gpt-4o-mini-tts", voice: "sage", input: text, response_format: "pcm",
      instructions: "Polite bank teller speaking at a normal conversational pace.",
    });
    const pcm = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(out, Buffer.concat([wavHeader(pcm.length, 24000), pcm]));
    console.log(id, (pcm.length / 48000).toFixed(2) + "s");
  }
  fs.writeFileSync(path.join(__dirname, "fixtures", "lines.json"), JSON.stringify(lines, null, 2));
})();

function wavHeader(dataLen, rate) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + dataLen, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(dataLen, 40);
  return h;
}
