// Assessment configuration (rubric, classification thresholds, transcript quality, retention).
// Defaults live in config/assessment-defaults.json; administrators can override them from the
// dashboard (stored in the Setting table, every change audit-logged).
const fs = require("fs");
const path = require("path");
const { z } = require("zod");
const { prisma } = require("./db");

const DEFAULTS = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config", "assessment-defaults.json"), "utf8"));

const criterionSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]{2,48}$/),
  label: z.string().min(2).max(80),
  weight: z.number().min(0).max(100),
  description: z.string().min(5).max(600),
});

const schemas = {
  rubric: z.object({
    version: z.string().min(1).max(60),
    status: z.enum(["provisional", "approved"]),
    note: z.string().max(400).optional().default(""),
    criteria: z.array(criterionSchema).min(1).max(20),
  }).refine(r => Math.abs(r.criteria.reduce((s, c) => s + c.weight, 0) - 100) < 0.01, { message: "Criterion weights must add up to 100" })
    .refine(r => new Set(r.criteria.map(c => c.key)).size === r.criteria.length, { message: "Criterion keys must be unique" }),
  classifications: z.array(z.object({
    min: z.number().min(0).max(100),
    label: z.string().min(2).max(40),
    tone: z.enum(["green", "amber", "orange", "red"]),
  })).min(2).max(8).refine(a => a.some(c => c.min === 0), { message: "One classification must start at 0" }),
  transcriptQuality: z.object({
    minTraineeTurns: z.number().int().min(1).max(50),
    minTraineeWords: z.number().int().min(1).max(2000),
  }),
  retention: z.object({
    transcriptDays: z.number().int().min(0).max(3650), // 0 = keep forever
  }),
};

const KEYS = Object.keys(schemas);

async function get(key) {
  if (!schemas[key]) throw new Error("Unknown setting " + key);
  const row = await prisma.setting.findUnique({ where: { key } });
  return row ? row.value : DEFAULTS[key];
}

async function getAll() {
  const out = {};
  for (const k of KEYS) out[k] = await get(k);
  return out;
}

async function set(key, value, userEmail) {
  if (!schemas[key]) throw Object.assign(new Error("Unknown setting " + key), { status: 400 });
  const parsed = schemas[key].safeParse(value);
  if (!parsed.success) throw Object.assign(new Error(parsed.error.issues.map(i => i.message).join("; ")), { status: 400 });
  let v = parsed.data;
  if (key === "classifications") v = [...v].sort((a, b) => b.min - a.min);
  await prisma.setting.upsert({ where: { key }, create: { key, value: v, updatedBy: userEmail }, update: { value: v, updatedBy: userEmail } });
  return v;
}

async function reset(key) {
  await prisma.setting.deleteMany({ where: { key } });
  return DEFAULTS[key];
}

function classify(score, classifications) {
  const sorted = [...classifications].sort((a, b) => b.min - a.min);
  return sorted.find(c => score >= c.min) || sorted[sorted.length - 1];
}

module.exports = { get, getAll, set, reset, classify, DEFAULTS, KEYS };
