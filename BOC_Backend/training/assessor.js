// AI assessment of a finished training conversation.
// Runs after the conversation has ended, on its own (never on the realtime voice path).
//   1. Checks transcript quality (too short -> human review flag; nothing from the trainee -> fail).
//   2. Sends the numbered transcript, the scenario's documented procedure and the applicable rubric
//      to OpenAI with a strict JSON schema (Structured Outputs).
//   3. Validates the result: every criterion present exactly once, every quote must actually occur in
//      the turn it cites (unmatched evidence is removed and noted), turn numbers must exist.
//   4. Computes the weighted overall score in code (the model never produces the total).
const { z } = require("zod");
const { LANGUAGES } = require("./constants");

const MODEL = () => process.env.ASSESSMENT_MODEL || "gpt-5.5";
const REASONING = () => process.env.ASSESSMENT_REASONING || "medium";
const TIMEOUT_MS = Number(process.env.ASSESSMENT_TIMEOUT_MS || 180000);

// ---------- transcript helpers ----------
function normalizeTranscript(transcript) {
  return (Array.isArray(transcript) ? transcript : [])
    .filter(t => t && (t.role === "trainee" || t.role === "customer") && typeof t.text === "string" && t.text.trim())
    .map((t, i) => ({ ...t, n: i + 1 }));
}

function spokenText(t) {
  // For an interrupted customer line, the trainee only heard part of it.
  return t.interrupted && t.heard ? t.heard.replace(/\s*—\s*$/, "") : t.text;
}

function transcriptStats(turns) {
  const trainee = turns.filter(t => t.role === "trainee");
  const words = trainee.reduce((s, t) => s + t.text.trim().split(/\s+/).filter(Boolean).length, 0);
  return { totalTurns: turns.length, traineeTurns: trainee.length, customerTurns: turns.length - trainee.length, traineeWords: words };
}

const norm = s => String(s || "").toLowerCase().normalize("NFC").replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();

function quoteMatches(quote, text) {
  const q = norm(quote), t = norm(text);
  if (!q) return false;
  if (t.includes(q)) return true;
  // Allow light paraphrase from ellipses/omitted words: 85% of quote tokens appear in order-insensitive form.
  const qt = q.split(" "), tt = new Set(t.split(" "));
  if (qt.length < 3) return false;
  return qt.filter(w => tt.has(w)).length / qt.length >= 0.85;
}

// ---------- prompt ----------
function buildPrompt({ scenario, rubric, language, turns, partial }) {
  const lines = turns.map(t => {
    const who = t.role === "trainee" ? "EMPLOYEE (trainee)" : "CUSTOMER (AI)";
    const extra = t.role === "customer" && t.interrupted ? `   [interrupted by the employee; the employee only heard: "${spokenText(t)}"]` : "";
    return `[${t.n}] ${who}: ${t.text}${extra}`;
  }).join("\n");

  const criteria = rubric.criteria.map(c =>
    `- ${c.key} — ${c.label} (weight ${c.normalizedWeight}%): ${c.description}${c.guidance ? " Scenario guidance: " + c.guidance : ""}`).join("\n");

  const instructions = `
You are an experienced, fair assessor of bank front-line staff, reviewing a training role-play between a trainee bank employee and an AI-simulated customer at a Sri Lankan bank branch. Your output is coaching guidance for a human trainer; it is not an employment decision.

Strict rules:
- Base every judgement ONLY on what is in the numbered transcript. Never invent statements, events, mistakes or praise.
- Cite evidence with the turn number and an exact short quote copied character-for-character from that turn (in the original language). If there is no evidence for something, say so instead of guessing.
- Judge procedure and accuracy ONLY against the scenario's documented correct procedure and the rubric below. Do not invent bank policies, product rules, fees or timelines. If something would depend on a policy not given here, say "verify against bank policy" instead of asserting one.
- The transcript comes from speech recognition. Do not penalise obvious recognition errors (odd words, cut-off fragments). If recognition quality makes a fair assessment impossible, set transcript_quality.sufficient = false and explain.
- Score each criterion 0-100 for how well the EMPLOYEE performed it (the customer's lines are context only). 90-100 excellent, 75-89 good, 60-74 adequate with gaps, 40-59 weak, below 40 missing or wrong. A required behaviour that never happened scores low, with evidence "not observed" explained in the rationale (empty evidence list is allowed then).
- critical_violations: list only clear, evidenced breaches of these critical rules: ${rubric.criticalRules.length ? rubric.criticalRules.join(" | ") : "asking for PIN/OTP/password/full card number; disclosing account details to an unverified person"}. Leave the list empty when none occurred. These are reported separately from the score.
- alternative_responses: for the employee's weakest turns, give what a skilled employee could have said instead (natural, concise, consistent with the documented procedure).
- turn_feedback: short comments attached to specific employee turns (positive examples, mistakes, compliance concerns, suggestions).
- Write all feedback in clear professional English${language !== "en" ? `; the conversation was in ${LANGUAGES[language]}, keep quotes in the original language` : ""}.
${partial ? "- The conversation ended early (connection lost or ended before completion). Assess what is there and mention that it is partial; do not penalise for steps that could not happen after the cut-off, but note them as not observed." : ""}
`.trim();

  const input = `
# Scenario
${scenario.title}
${scenario.summary || ""}
Customer facts (ground truth of the role-play):
${(scenario.facts || []).map(f => "- " + f).join("\n")}

Documented correct procedure for this scenario (provisional training procedure):
${(scenario.correct_procedure || []).map((p, i) => `${i + 1}. ${p}`).join("\n")}

# Rubric (provisional, version ${rubric.version}). Assess exactly these criteria:
${criteria}

# Transcript (${LANGUAGES[language] || "English"})
${lines}
`.trim();

  return { instructions, input };
}

// ---------- structured output schema ----------
function jsonSchema(keys) {
  const turnRef = { type: "integer", description: "Transcript turn number [n]" };
  const evidence = {
    type: "array",
    items: {
      type: "object", additionalProperties: false,
      required: ["turn", "quote", "kind"],
      properties: { turn: turnRef, quote: { type: "string" }, kind: { type: "string", enum: ["positive", "negative", "neutral"] } },
    },
  };
  const pointList = {
    type: "array",
    items: { type: "object", additionalProperties: false, required: ["text", "turns"], properties: { text: { type: "string" }, turns: { type: "array", items: turnRef } } },
  };
  return {
    type: "object", additionalProperties: false,
    required: ["summary", "transcript_quality", "criteria", "critical_violations", "strengths", "improvements", "missed_opportunities", "alternative_responses", "turn_feedback", "coaching"],
    properties: {
      summary: { type: "string", description: "2-3 sentence overview of the employee's performance" },
      transcript_quality: {
        type: "object", additionalProperties: false, required: ["sufficient", "issues"],
        properties: { sufficient: { type: "boolean" }, issues: { type: "array", items: { type: "string" } } },
      },
      criteria: {
        type: "array",
        items: {
          type: "object", additionalProperties: false,
          required: ["key", "score", "rationale", "evidence"],
          properties: { key: { type: "string", enum: keys }, score: { type: "integer" }, rationale: { type: "string" }, evidence },
        },
      },
      critical_violations: {
        type: "array",
        items: {
          type: "object", additionalProperties: false,
          required: ["category", "severity", "description", "turn", "quote"],
          properties: {
            category: { type: "string", enum: ["security", "confidentiality", "compliance", "conduct"] },
            severity: { type: "string", enum: ["critical", "major"] },
            description: { type: "string" }, turn: turnRef, quote: { type: "string" },
          },
        },
      },
      strengths: pointList,
      improvements: pointList,
      missed_opportunities: pointList,
      alternative_responses: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["turn", "original", "suggested", "reason"],
          properties: { turn: turnRef, original: { type: "string" }, suggested: { type: "string" }, reason: { type: "string" } },
        },
      },
      turn_feedback: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["turn", "type", "comment"],
          properties: { turn: turnRef, type: { type: "string", enum: ["positive", "mistake", "compliance", "suggestion"] }, comment: { type: "string" } },
        },
      },
      coaching: { type: "string", description: "Personalised coaching paragraph addressed to the employee" },
    },
  };
}

function zodSchema(keys) {
  const ev = z.object({ turn: z.number().int(), quote: z.string(), kind: z.enum(["positive", "negative", "neutral"]) });
  const pts = z.array(z.object({ text: z.string().min(1), turns: z.array(z.number().int()) }));
  return z.object({
    summary: z.string(),
    transcript_quality: z.object({ sufficient: z.boolean(), issues: z.array(z.string()) }),
    criteria: z.array(z.object({ key: z.enum(keys), score: z.number().int(), rationale: z.string(), evidence: z.array(ev) })),
    critical_violations: z.array(z.object({
      category: z.enum(["security", "confidentiality", "compliance", "conduct"]), severity: z.enum(["critical", "major"]),
      description: z.string(), turn: z.number().int(), quote: z.string(),
    })),
    strengths: pts, improvements: pts, missed_opportunities: pts,
    alternative_responses: z.array(z.object({ turn: z.number().int(), original: z.string(), suggested: z.string(), reason: z.string() })),
    turn_feedback: z.array(z.object({ turn: z.number().int(), type: z.enum(["positive", "mistake", "compliance", "suggestion"]), comment: z.string() })),
    coaching: z.string(),
  });
}

// ---------- validation against the transcript ----------
function validateAgainstTranscript(out, turns, rubric) {
  const byN = new Map(turns.map(t => [t.n, t]));
  const notes = [];
  const validTurn = n => byN.has(n);

  // Criteria: exactly once each.
  const seen = new Map();
  for (const c of out.criteria) if (!seen.has(c.key)) seen.set(c.key, c);
  const missing = rubric.criteria.filter(c => !seen.has(c.key)).map(c => c.key);
  if (missing.length) throw new Error("Assessment is missing criteria: " + missing.join(", "));

  const criteria = rubric.criteria.map(rc => {
    const c = seen.get(rc.key);
    const evidence = [];
    for (const e of c.evidence) {
      const t = byN.get(e.turn);
      if (t && quoteMatches(e.quote, t.text)) evidence.push({ turn: e.turn, quote: e.quote, kind: e.kind, role: t.role });
      else notes.push({ where: "criterion:" + rc.key, turn: e.turn, quote: e.quote, reason: t ? "quote not found in cited turn" : "turn does not exist" });
    }
    return {
      key: rc.key, label: rc.label, weight: rc.weight, normalizedWeight: rc.normalizedWeight,
      score: Math.max(0, Math.min(100, Math.round(c.score))), rationale: c.rationale.trim(), evidence,
    };
  });

  const critical = [];
  for (const v of out.critical_violations) {
    const t = byN.get(v.turn);
    if (t && quoteMatches(v.quote, t.text)) critical.push({ ...v, role: t.role });
    else notes.push({ where: "critical_violation", turn: v.turn, quote: v.quote, reason: "evidence not found; violation discarded" });
  }

  const cleanPoints = list => list.map(p => ({ text: p.text.trim(), turns: p.turns.filter(validTurn) })).filter(p => p.text);

  const alternatives = [];
  for (const a of out.alternative_responses) {
    const t = byN.get(a.turn);
    if (!t || t.role !== "trainee") { notes.push({ where: "alternative_response", turn: a.turn, reason: "not an employee turn" }); continue; }
    // Always show the employee's actual words, never a paraphrase.
    alternatives.push({ turn: a.turn, original: t.text, suggested: a.suggested.trim(), reason: a.reason.trim() });
  }

  const turnFeedback = out.turn_feedback.filter(f => validTurn(f.turn)).map(f => ({ ...f, role: byN.get(f.turn).role }));

  return {
    criteria, critical, notes,
    strengths: cleanPoints(out.strengths),
    improvements: cleanPoints(out.improvements),
    missedOpportunities: cleanPoints(out.missed_opportunities),
    alternatives, turnFeedback,
  };
}

function weightedScore(criteria) {
  const total = criteria.reduce((s, c) => s + c.weight, 0);
  if (!total) return 0;
  return Math.round((criteria.reduce((s, c) => s + c.score * c.weight, 0) / total) * 10) / 10;
}

// ---------- main ----------
async function evaluate({ openai, scenario, rubric, classifications, quality, language, transcript, partial }) {
  const turns = normalizeTranscript(transcript);
  const stats = transcriptStats(turns);
  if (stats.traineeTurns === 0) {
    throw Object.assign(new Error("The transcript has no employee speech to assess."), { code: "EMPTY_TRANSCRIPT" });
  }

  const keys = rubric.criteria.map(c => c.key);
  const { instructions, input } = buildPrompt({ scenario, rubric, language, turns, partial });
  const schema = zodSchema(keys);

  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const t0 = Date.now();
    try {
      const params = {
        model: MODEL(),
        instructions,
        input,
        store: false,
        text: { format: { type: "json_schema", name: "employee_assessment", strict: true, schema: jsonSchema(keys) } },
      };
      if (REASONING() && /^(gpt-5|o\d)/.test(MODEL())) params.reasoning = { effort: REASONING() };
      const resp = await openai.responses.create(params, { timeout: TIMEOUT_MS, maxRetries: 1 });
      const raw = JSON.parse(resp.output_text);
      const parsed = schema.parse(raw);
      const v = validateAgainstTranscript(parsed, turns, rubric);
      const overall = weightedScore(v.criteria);
      const cls = require("./config").classify(overall, classifications);

      const reviewReasons = [];
      if (!parsed.transcript_quality.sufficient) reviewReasons.push("Assessor reported insufficient transcript quality: " + parsed.transcript_quality.issues.join("; "));
      if (stats.traineeTurns < quality.minTraineeTurns || stats.traineeWords < quality.minTraineeWords)
        reviewReasons.push(`Short conversation (${stats.traineeTurns} employee turns, ${stats.traineeWords} words)`);
      if (v.critical.length) reviewReasons.push("Critical compliance/security warning requires trainer confirmation");
      if (v.notes.length >= 3) reviewReasons.push(`${v.notes.length} AI evidence items did not match the transcript and were removed`);

      return {
        model: resp.model || MODEL(),
        latencyMs: Date.now() - t0,
        tokensIn: resp.usage ? resp.usage.input_tokens : null,
        tokensOut: resp.usage ? resp.usage.output_tokens : null,
        overallScore: overall,
        classification: cls.label,
        summary: parsed.summary.trim(),
        criteria: v.criteria,
        criticalViolations: v.critical,
        strengths: v.strengths,
        improvements: v.improvements,
        missedOpportunities: v.missedOpportunities,
        alternativeResponses: v.alternatives,
        turnFeedback: v.turnFeedback,
        coaching: parsed.coaching.trim(),
        transcriptQuality: { ...parsed.transcript_quality, ...stats },
        needsHumanReview: reviewReasons.length > 0,
        humanReviewReasons: reviewReasons,
        validationNotes: v.notes,
      };
    } catch (e) {
      lastErr = e;
      const retryable = e instanceof z.ZodError || e instanceof SyntaxError || /missing criteria/.test(e.message);
      console.error(`[assess] attempt ${attempt} failed: ${e.message}`);
      if (!retryable) break;
    }
  }
  throw lastErr;
}

module.exports = { evaluate, normalizeTranscript, transcriptStats, weightedScore, quoteMatches, validateAgainstTranscript, buildPrompt };
