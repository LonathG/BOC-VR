require("dotenv").config({ path: __dirname + "/../.env", quiet: true });
const fs = require("fs"), OpenAI = require("openai"); const { toFile } = OpenAI;
const o = new OpenAI();
(async () => {
  for (const id of ["si1", "si2"]) for (const [model, extra] of [["gpt-transcribe", {}], ["gpt-4o-transcribe", { prompt: "සිංහල භාෂාවෙන් කතා කරන බැංකු සේවකයෙක්." }], ["whisper-1", { language: "si" }], ["gpt-transcribe", { prompt: "සිංහල භාෂාවෙන් කතා කරන බැංකු සේවකයෙක්." }]]) {
    try { const r = await o.audio.transcriptions.create({ file: await toFile(fs.readFileSync(__dirname + "/fixtures/" + id + ".wav"), id + ".wav"), model, ...extra }); console.log(id, model, JSON.stringify(extra).slice(0, 20), "=>", r.text); }
    catch (e) { console.log(id, model, "ERR", e.message.slice(0, 120)); }
  }
})();
