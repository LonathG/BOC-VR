// Training scenarios are the same JSON files the realtime voice relay uses (scenarios/*.json).
// The optional "assessment" block configures the rubric per scenario:
//   excludedCriteria: [keys]   criteria that do not apply (remaining weights are normalized)
//   weightOverrides: {key: w}  scenario-specific weights (normalized as well)
//   criterionGuidance: {key: "what good looks like in this scenario"}
//   criticalRules: ["..."]     behaviours flagged separately as critical compliance/security violations
const fs = require("fs");
const path = require("path");
const { loadScenario } = require("../realtime/persona");

const DIR = path.join(__dirname, "..", "scenarios");

function listScenarios() {
  return fs.readdirSync(DIR).filter(f => f.endsWith(".json")).map(f => {
    try { return summarize(JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"))); } catch { return null; }
  }).filter(Boolean);
}

function getScenario(id) {
  return loadScenario(id); // validates the id and throws for unknown scenarios
}

function summarize(s) {
  return {
    id: s.id,
    title: s.title,
    category: s.category || "Customer service",
    difficulty: s.difficulty || "Intermediate",
    summary: s.summary || "",
    estimatedMinutes: s.estimated_minutes || null,
    startingPersonality: s.starting_personality,
    customer: { name: s.customer && s.customer.name, age: s.customer && s.customer.age, occupation: s.customer && s.customer.occupation },
    facts: s.facts || [],
    correctProcedure: s.correct_procedure || [],
    assessment: s.assessment || {},
  };
}

// Applicable criteria with weights normalized to 100 for this scenario.
function rubricForScenario(rubric, scenario) {
  const a = scenario.assessment || {};
  const excluded = new Set(a.excludedCriteria || []);
  const overrides = a.weightOverrides || {};
  const guidance = a.criterionGuidance || {};
  const applicable = rubric.criteria
    .filter(c => !excluded.has(c.key))
    .map(c => ({ ...c, weight: Number.isFinite(overrides[c.key]) ? overrides[c.key] : c.weight, guidance: guidance[c.key] || "" }))
    .filter(c => c.weight > 0);
  const total = applicable.reduce((s, c) => s + c.weight, 0) || 1;
  return {
    version: rubric.version,
    status: rubric.status,
    criteria: applicable.map(c => ({ ...c, normalizedWeight: Math.round((c.weight / total) * 10000) / 100 })),
    excluded: rubric.criteria.filter(c => excluded.has(c.key) || (Number.isFinite(overrides[c.key]) && overrides[c.key] <= 0)).map(c => c.key),
    criticalRules: a.criticalRules || [],
  };
}

module.exports = { listScenarios, getScenario, summarize, rubricForScenario };
