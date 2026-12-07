// Gradual emotional state for the AI customer.
// "upset" runs 0 (relaxed) .. 100 (very upset). After each trainee turn a small text model
// rates how the employee handled it; the state moves at most MAX_STEP per turn so the
// customer's mood changes believably instead of flipping.
const MAX_STEP = 15;
const behavior = require("./behavior");

const START_UPSET = { frustrated: 80, impatient: 65, worried: 60, confused: 50, calm: 30 };

// Label shown to the voice model (and to Unity for animation). Bands are wide so one good
// answer softens the customer without flipping the label from angry to calm.
function labelFor(upset, personality, resolved) {
  if (resolved && upset < 35) return "satisfied";
  if (upset >= 75) return "frustrated";
  if (upset >= 50) return personality === "worried" || personality === "confused" ? personality : "impatient";
  if (upset >= 35) return personality === "calm" ? "calm" : personality === "frustrated" ? "impatient" : personality;
  return resolved ? "satisfied" : "calm";
}

function initialState(personality) {
  const p = START_UPSET[personality] !== undefined ? personality : "frustrated";
  const upset = START_UPSET[p];
  return { personality: p, upset, resolved: false, label: labelFor(upset, p, false), reason: "" };
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    effect: { type: "integer", minimum: -3, maximum: 3, description: "-3 very harmful (rude, dismissive, wrong procedure) .. +3 excellent (empathetic, clear, correct next step)" },
    resolved: { type: "boolean", description: "true only if ALL of: dispute logged, a reference number given, timeline explained, the customer's urgent need acknowledged, and the customer's latest reply sounds accepting. Otherwise false." },
    reason: { type: "string", description: "max 12 words, from the customer's point of view" },
    // Avatar behaviour cues, generated in the same call (no extra request). Validated in behavior.js.
    ...behavior.SCHEMA_PROPERTIES,
  },
  required: ["effect", "resolved", "reason", ...Object.keys(behavior.SCHEMA_PROPERTIES)],
};

async function rateTraineeTurn(openai, model, scenario, transcript) {
  const recent = transcript.slice(-8).map(t => (t.role === "trainee" ? "Employee: " : "Customer: ") + (t.heard ?? t.text)).join("\n");
  const r = await openai.responses.create({
    model,
    store: false,
    instructions: "You judge how a bank employee's LATEST reply affects a customer's mood in a training simulation. Scenario: " +
      scenario.title + ". Good handling: " + scenario.correct_procedure.join(" ") +
      " Output how much the latest employee reply calms (+) or upsets (-) the customer." +
      " A polite greeting or a reasonable clarifying question is 0 or +1. Use negative values only when the employee is" +
      " dismissive, rude, blames the customer, gives wrong or unsafe information (e.g. asks for a PIN), or ignores the concern." +
      behavior.SCHEMA_GUIDE,
    input: recent,
    text: { format: { type: "json_schema", name: "mood_effect", strict: true, schema: SCHEMA } },
  });
  return JSON.parse(r.output_text);
}

function applyRating(state, rating) {
  const delta = Math.max(-MAX_STEP, Math.min(MAX_STEP, -rating.effect * 5));
  const upset = Math.max(0, Math.min(100, state.upset + delta));
  const resolved = state.resolved || !!rating.resolved;
  return { ...state, upset, resolved, label: labelFor(upset, state.personality, resolved), reason: rating.reason || "" };
}

module.exports = { initialState, rateTraineeTurn, applyRating, labelFor };
