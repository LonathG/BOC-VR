// Intelligibility proxy: re-transcribe the customer's generated audio and print it next to nothing else;
// compare by eye with the model's own transcript in the bench output.
require("dotenv").config({ path: __dirname + "/../.env", quiet: true });
const fs = require("fs"), OpenAI = require("openai"); const { toFile } = OpenAI; const o = new OpenAI();
const prompts = { si: "සිංහල භාෂාවෙන් කතා කරන බැංකු පාරිභෝගිකයෙක්.", ta: "இலங்கைத் தமிழில் பேசும் வங்கி வாடிக்கையாளர்." };
(async () => { for (const f of process.argv.slice(2)) { const lang = f.includes("-si-") ? "si" : "ta";
  const r = await o.audio.transcriptions.create({ file: await toFile(fs.readFileSync(f), "a.wav"), model: "gpt-transcribe", prompt: prompts[lang] });
  console.log(f.split("/").pop(), "=>", r.text); } })();
