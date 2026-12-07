// Training session lifecycle: dashboard creates -> headset claims -> realtime voice runs ->
// completion (Unity, trainer or relay) -> transcript finalized -> AI assessment -> dashboard notified.
//
// Duplicate-safe: the transition into "evaluating" is a single conditional UPDATE (only one caller can
// win it) and Assessment.sessionId is UNIQUE, so repeated completion events never create a second
// assessment. The assessment queue runs in this process but independently of the voice relay.
const { prisma } = require("./db");
const { STATUS, ACTIVE_STATUSES, FINALIZABLE_STATUSES } = require("./constants");
const { broadcast, setSnapshotProvider } = require("./live");
const { audit } = require("./audit");
const config = require("./config");
const scenarios = require("./scenarios");
const assessor = require("./assessor");

const MAX_ACTIVE = Number(process.env.MAX_ACTIVE_TRAINING_SESSIONS || 1);
const CLAIM_TIMEOUT_MS = 90_000;     // claimed by a headset but voice never started
const COMPLETION_WAIT_MS = 4000;     // wait for the relay to hand over its transcript
const PARTIAL_REASON = "Evaluated from a partial conversation (connection was lost)";

let openai = null;
const live = new Map();       // trainingSessionId -> { relay, completion: {source, user}|null }
const devices = new Map();    // deviceId -> { lastSeen, sessionId }
const saveTimers = new Map();

// ---------- serialization ----------
function summary(s) {
  if (!s) return null;
  const a = s.assessment;
  return {
    id: s.id,
    status: s.status,
    statusDetail: s.statusDetail,
    employee: s.employee && { id: s.employee.id, fullName: s.employee.fullName, employeeCode: s.employee.employeeCode, branch: s.employee.branch, designation: s.employee.designation },
    scenarioId: s.scenarioId,
    scenarioTitle: s.scenarioTitle,
    language: s.language,
    personality: s.personality,
    createdAt: s.createdAt,
    vrClaimedAt: s.vrClaimedAt,
    vrDeviceId: s.vrDeviceId,
    vrLastSeenAt: s.vrLastSeenAt,
    conversationStartedAt: s.conversationStartedAt,
    endedAt: s.endedAt,
    durationSec: s.durationSec,
    completionSource: s.completionSource,
    evaluationAttempts: s.evaluationAttempts,
    lastError: s.lastError,
    turnCount: Array.isArray(s.transcript) ? s.transcript.length : 0,
    voiceConnected: live.has(s.id),
    createdBy: s.createdBy ? { name: s.createdBy.name } : undefined,
    assessment: a ? {
      id: a.id, status: a.status, overallScore: a.overallScore, classification: a.classification,
      needsHumanReview: a.needsHumanReview, criticalCount: Array.isArray(a.criticalViolations) ? a.criticalViolations.length : 0,
      reviewedAt: a.reviewedAt,
    } : null,
  };
}

const INCLUDE = { employee: true, assessment: true, createdBy: { select: { name: true } } };

async function load(id) {
  return prisma.trainingSession.findUnique({ where: { id }, include: INCLUDE });
}

async function emit(id, extra) {
  const s = await load(id);
  if (s) broadcast({ type: "session.updated", session: summary(s), ...extra });
  return s;
}

async function activeSessions() {
  const rows = await prisma.trainingSession.findMany({
    where: { status: { in: [...ACTIVE_STATUSES, STATUS.EVALUATING, STATUS.EVALUATION_FAILED] } },
    include: INCLUDE, orderBy: { createdAt: "desc" }, take: 20,
  });
  return rows.map(summary);
}

function deviceList() {
  const now = Date.now();
  return [...devices.entries()].map(([id, d]) => ({ deviceId: id, lastSeen: new Date(d.lastSeen), online: now - d.lastSeen < 10_000, sessionId: d.sessionId || null }));
}

setSnapshotProvider(async () => ({ activeSessions: await activeSessions(), devices: deviceList() }));

// ---------- dashboard actions ----------
async function createSession(input, user, ip) {
  const scenario = scenarios.getScenario(input.scenarioId);
  const activeCount = await prisma.trainingSession.count({ where: { status: { in: [STATUS.WAITING_VR, STATUS.VR_CONNECTED, STATUS.IN_PROGRESS] } } });
  if (activeCount >= MAX_ACTIVE) {
    throw Object.assign(new Error("Another training session is already active. Finish or cancel it first."), { status: 409 });
  }

  let employee;
  if (input.employeeId) {
    employee = await prisma.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee) throw Object.assign(new Error("Employee not found"), { status: 404 });
    employee = await prisma.employee.update({
      where: { id: employee.id },
      data: { branch: input.branch ?? employee.branch, designation: input.designation ?? employee.designation },
    });
  } else if (input.employeeCode) {
    employee = await prisma.employee.upsert({
      where: { employeeCode: input.employeeCode },
      create: { fullName: input.fullName, employeeCode: input.employeeCode, branch: input.branch, designation: input.designation },
      update: { fullName: input.fullName, ...(input.branch ? { branch: input.branch } : {}), ...(input.designation ? { designation: input.designation } : {}) },
    });
  } else {
    employee = await prisma.employee.create({ data: { fullName: input.fullName, branch: input.branch, designation: input.designation } });
  }

  const s = await prisma.trainingSession.create({
    data: {
      employeeId: employee.id, scenarioId: scenario.id, scenarioTitle: scenario.title,
      language: input.language, personality: input.personality || null,
      status: STATUS.WAITING_VR, statusDetail: "Waiting for the VR headset to pick up this session",
      createdById: user.id, transcript: [],
    },
    include: INCLUDE,
  });
  await audit({ user, action: "session.create", entityType: "TrainingSession", entityId: s.id, details: { employeeId: employee.id, scenarioId: scenario.id, language: input.language }, ip });
  broadcast({ type: "session.updated", session: summary(s) });
  return summary(s);
}

async function cancelSession(id, user, ip) {
  const r = await prisma.trainingSession.updateMany({
    where: { id, status: { in: [STATUS.WAITING_VR, STATUS.VR_CONNECTED, STATUS.IN_PROGRESS, STATUS.CONNECTION_LOST] } },
    data: { status: STATUS.CANCELLED, statusDetail: "Cancelled by " + user.name, endedAt: new Date() },
  });
  if (!r.count) throw Object.assign(new Error("This session can no longer be cancelled."), { status: 409 });
  const entry = live.get(id);
  if (entry) { entry.cancelled = true; try { entry.relay.completeTraining && entry.relay.completeTraining("cancelled"); } catch {} }
  await audit({ user, action: "session.cancel", entityType: "TrainingSession", entityId: id, ip });
  return summary(await emit(id));
}

async function reopenForVr(id, user, ip) {
  const r = await prisma.trainingSession.updateMany({
    where: { id, status: STATUS.CONNECTION_LOST },
    data: { status: STATUS.WAITING_VR, statusDetail: "Waiting for the VR headset to reconnect (conversation continues as a new segment)", vrClaimedAt: null },
  });
  if (!r.count) throw Object.assign(new Error("Only sessions that lost their connection can be reopened."), { status: 409 });
  await audit({ user, action: "session.reopen", entityType: "TrainingSession", entityId: id, ip });
  return summary(await emit(id));
}

// ---------- VR headset ----------
async function vrPoll(deviceId) {
  const d = devices.get(deviceId) || {};
  d.lastSeen = Date.now();
  devices.set(deviceId, d);
  broadcast({ type: "vr.devices", devices: deviceList() });

  const candidate = await prisma.trainingSession.findFirst({
    where: { status: STATUS.WAITING_VR, OR: [{ vrDeviceId: null }, { vrDeviceId: deviceId }] },
    orderBy: { createdAt: "asc" },
  });
  if (!candidate) return null;
  const claimed = await prisma.trainingSession.updateMany({
    where: { id: candidate.id, status: STATUS.WAITING_VR },
    data: { status: STATUS.VR_CONNECTED, statusDetail: "Headset connected, starting the voice conversation", vrClaimedAt: new Date(), vrDeviceId: deviceId, vrLastSeenAt: new Date() },
  });
  if (!claimed.count) return null; // another headset won the race
  d.sessionId = candidate.id;
  await audit({ actor: "vr-device:" + deviceId, action: "session.vr_claim", entityType: "TrainingSession", entityId: candidate.id });
  const s = await emit(candidate.id);
  return {
    trainingSessionId: s.id,
    scenarioId: s.scenarioId,
    language: s.language,
    personality: s.personality || "",
    traineeName: s.employee.fullName,
  };
}

async function vrSessionInfo(id) {
  const s = await load(id);
  return s && { trainingSessionId: s.id, status: s.status, statusDetail: s.statusDetail };
}

// Explicit completion event from Unity (HTTP). Unity also sends its own copy of the conversation as a
// backup transcript (used only if the relay transcript is missing, e.g. after a legacy-pipeline fallback).
async function vrComplete(id, deviceId, unityTranscript) {
  return requestCompletion(id, { source: "unity", actor: "vr-device:" + deviceId, unityTranscript });
}

// ---------- realtime relay hooks ----------
// Called synchronously by the relay; everything here is deferred so the voice path never waits.
const relayHooks = {
  onStart(relay) {
    const id = relay.trainingSessionId;
    if (!id) return;
    setImmediate(async () => {
      try {
        const s = await prisma.trainingSession.findUnique({ where: { id } });
        if (!s || ![STATUS.VR_CONNECTED, STATUS.IN_PROGRESS].includes(s.status)) {
          console.warn(`[training] relay ${relay.id.slice(0, 8)} referenced session ${id} in state ${s ? s.status : "missing"}; not linked`);
          relay.trainingSessionId = null;
          return;
        }
        live.set(id, { relay, completion: null, segment: (Array.isArray(s.transcript) && s.transcript.length) ? Math.max(...s.transcript.map(t => t.segment || 1)) + 1 : 1, baseTranscript: Array.isArray(s.transcript) ? s.transcript : [] });
        const ids = Array.isArray(s.relaySessionIds) ? s.relaySessionIds : [];
        await prisma.trainingSession.update({
          where: { id },
          data: {
            status: STATUS.IN_PROGRESS, statusDetail: "Conversation in progress",
            conversationStartedAt: s.conversationStartedAt || new Date(), vrLastSeenAt: new Date(),
            relaySessionIds: [...ids, relay.id],
          },
        });
        await emit(id);
      } catch (e) { console.error("[training] onStart failed:", e.message); }
    });
  },

  onTranscript(relay) {
    const id = relay.trainingSessionId;
    if (!id || !live.has(id)) return;
    clearTimeout(saveTimers.get(id));
    saveTimers.set(id, setTimeout(() => persistTranscript(id, relay).catch(e => console.error("[training] transcript save failed:", e.message)), 400));
  },

  onClose(relay, reason) {
    const id = relay.trainingSessionId;
    if (!id) return;
    setImmediate(() => handleRelayClosed(id, relay, reason).catch(e => console.error("[training] onClose failed:", e.message)));
  },
};

function mergedTranscript(id, relay) {
  const entry = live.get(id);
  const base = entry ? entry.baseTranscript : [];
  const segment = entry ? entry.segment : 1;
  const current = relay.transcript
    .filter(t => t.text && t.text.trim())
    .map(t => ({
      role: t.role, text: t.text.trim(), at: t.at || null, segment,
      ...(t.interrupted ? { interrupted: true, heard: t.heard } : {}),
      ...(t.emotion ? { emotion: t.emotion } : {}),
    }));
  return [...base, ...current].map((t, i) => ({ ...t, index: i + 1 }));
}

async function persistTranscript(id, relay) {
  const transcript = mergedTranscript(id, relay);
  await prisma.trainingSession.update({ where: { id }, data: { transcript, transcriptSource: "relay", vrLastSeenAt: new Date() } });
  broadcast({ type: "session.transcript", sessionId: id, transcript });
}

async function handleRelayClosed(id, relay, reason) {
  clearTimeout(saveTimers.get(id));
  const entry = live.get(id);
  live.delete(id);
  if (!entry) return;
  const transcript = mergedTranscript(id, relay);
  await prisma.trainingSession.update({
    where: { id },
    data: { transcript, transcriptSource: "relay", voiceUsage: relay.usage || undefined },
  });
  broadcast({ type: "session.transcript", sessionId: id, transcript });
  if (entry.cancelled) return emit(id);

  const completedByClient = reason === "completed";
  if (completedByClient || entry.completion) {
    const c = entry.completion || { source: "unity", actor: "vr-device" };
    return finalize(id, c);
  }
  // Ended without a completion event: keep everything, let the trainer decide.
  const detail = /client ended/.test(reason)
    ? "The VR app ended the conversation before the training was completed"
    : `Connection lost (${reason}). Conversation so far is saved.`;
  await prisma.trainingSession.updateMany({
    where: { id, status: { in: [STATUS.IN_PROGRESS, STATUS.VR_CONNECTED] } },
    data: { status: STATUS.CONNECTION_LOST, statusDetail: detail },
  });
  await audit({ actor: "system", action: "session.connection_lost", entityType: "TrainingSession", entityId: id, details: { reason } });
  await emit(id);
}

// ---------- completion ----------
async function requestCompletion(id, c) {
  const s = await prisma.trainingSession.findUnique({ where: { id }, include: { assessment: true } });
  if (!s) throw Object.assign(new Error("Training session not found"), { status: 404 });
  if ([STATUS.EVALUATING, STATUS.COMPLETED, STATUS.EVALUATION_FAILED].includes(s.status)) {
    return { accepted: false, duplicate: true, status: s.status };
  }
  if (!FINALIZABLE_STATUSES.includes(s.status)) {
    throw Object.assign(new Error(`Session cannot be completed from state "${s.status}"`), { status: 409 });
  }
  if (c.unityTranscript && c.unityTranscript.length) c.unityTranscriptSaved = c.unityTranscript;

  const entry = live.get(id);
  if (entry) {
    if (entry.completion) return { accepted: false, duplicate: true, status: s.status };
    entry.completion = c;
    // Tell the headset (if it initiated nothing) and close the relay; onClose finalizes with its transcript.
    try { entry.relay.completeTraining ? entry.relay.completeTraining(c.source === "trainer" ? "ended by trainer" : "completed") : entry.relay.close("completed"); } catch {}
    // Safety net if the relay never reports back.
    setTimeout(() => { if (live.get(id) === entry) { live.delete(id); finalize(id, c).catch(() => {}); } }, COMPLETION_WAIT_MS).unref();
    return { accepted: true, status: STATUS.EVALUATING };
  }
  const won = await finalize(id, c);
  if (!won) {
    const now = await prisma.trainingSession.findUnique({ where: { id }, select: { status: true } });
    return { accepted: false, duplicate: true, status: now ? now.status : STATUS.EVALUATING };
  }
  return { accepted: true, status: STATUS.EVALUATING };
}

async function finalize(id, c) {
  const s = await prisma.trainingSession.findUnique({ where: { id } });
  if (!s) return false;
  const partial = s.status === STATUS.CONNECTION_LOST && c.source === "trainer";
  let transcript = Array.isArray(s.transcript) ? s.transcript : [];
  let transcriptSource = s.transcriptSource;
  if (!transcript.length && Array.isArray(c.unityTranscriptSaved) && c.unityTranscriptSaved.length) {
    transcript = c.unityTranscriptSaved.map((t, i) => ({ index: i + 1, role: t.role, text: t.text, at: null, segment: 1 }));
    transcriptSource = "unity";
  }
  const endedAt = new Date();
  const start = s.conversationStartedAt || s.vrClaimedAt || s.createdAt;
  const won = await prisma.trainingSession.updateMany({
    where: { id, status: { in: FINALIZABLE_STATUSES } },
    data: {
      status: STATUS.EVALUATING, statusDetail: "Generating the performance assessment",
      completedAt: endedAt, endedAt, completionSource: c.source,
      durationSec: Math.max(0, Math.round((endedAt - start) / 1000)),
      transcript, transcriptSource,
    },
  });
  if (!won.count) return false; // someone else already finalized: duplicate event
  await prisma.assessment.upsert({
    where: { sessionId: id },
    create: { sessionId: id, status: "pending", humanReviewReasons: partial ? [PARTIAL_REASON] : [] },
    update: { status: "pending", error: null, humanReviewReasons: partial ? [PARTIAL_REASON] : [] },
  });
  await audit({ user: c.user, actor: c.actor, action: "session.complete", entityType: "TrainingSession", entityId: id, details: { source: c.source, turns: transcript.length, transcriptSource, partial } });
  await emit(id);
  enqueueEvaluation(id, { partial });
  return true;
}

// ---------- assessment queue ----------
const queue = [];
let running = 0;
const CONCURRENCY = Number(process.env.ASSESSMENT_CONCURRENCY || 2);

function enqueueEvaluation(id, opts = {}) {
  if (queue.some(q => q.id === id)) return;
  queue.push({ id, ...opts });
  pump();
}

function pump() {
  while (running < CONCURRENCY && queue.length) {
    const job = queue.shift();
    running++;
    runEvaluation(job).catch(e => console.error("[assess] job crashed:", e)).finally(() => { running--; pump(); });
  }
}

async function runEvaluation({ id, partial }) {
  const s = await prisma.trainingSession.findUnique({ where: { id } });
  if (!s || s.status !== STATUS.EVALUATING) return;
  await prisma.trainingSession.update({ where: { id }, data: { evaluationAttempts: { increment: 1 } } });
  const t0 = Date.now();
  const existing = await prisma.assessment.findUnique({ where: { sessionId: id } });
  const extraReasons = (Array.isArray(existing && existing.humanReviewReasons) ? existing.humanReviewReasons : [])
    .filter(r => r === PARTIAL_REASON);
  const wasPartial = extraReasons.includes(PARTIAL_REASON);
  try {
    const scenario = scenarios.getScenario(s.scenarioId);
    const rubricCfg = await config.get("rubric");
    const rubric = scenarios.rubricForScenario(rubricCfg, scenario);
    const result = await assessor.evaluate({
      openai, scenario, rubric,
      classifications: await config.get("classifications"),
      quality: await config.get("transcriptQuality"),
      language: s.language, transcript: s.transcript,
      partial: partial || wasPartial,
    });
    if (s.transcriptSource === "unity") extraReasons.push("Transcript came from the headset backup (voice relay transcript was unavailable)");
    const reasons = [...new Set([...extraReasons, ...result.humanReviewReasons])];
    await prisma.$transaction(async (tx) => {
      const a = await tx.assessment.update({
        where: { sessionId: id },
        data: {
          status: "completed", model: result.model, rubricVersion: rubric.version, rubricSnapshot: rubric,
          overallScore: result.overallScore, classification: result.classification, summary: result.summary,
          criteria: result.criteria, criticalViolations: result.criticalViolations, strengths: result.strengths,
          improvements: result.improvements, missedOpportunities: result.missedOpportunities,
          alternativeResponses: result.alternativeResponses, coaching: result.coaching, turnFeedback: result.turnFeedback,
          transcriptQuality: result.transcriptQuality, needsHumanReview: reasons.length > 0, humanReviewReasons: reasons,
          validationNotes: result.validationNotes, tokensIn: result.tokensIn, tokensOut: result.tokensOut, latencyMs: result.latencyMs, error: null,
        },
      });
      await tx.criterionScore.deleteMany({ where: { assessmentId: a.id } });
      await tx.criterionScore.createMany({ data: result.criteria.map(c => ({ assessmentId: a.id, criterionKey: c.key, score: c.score, weight: c.normalizedWeight })) });
      await tx.trainingSession.update({ where: { id }, data: { status: STATUS.COMPLETED, statusDetail: "Assessment completed", lastError: null } });
    });
    console.log(`[assess] ${id.slice(0, 8)} scored ${result.overallScore} (${result.classification}) in ${Date.now() - t0} ms, ${result.tokensIn}/${result.tokensOut} tokens`);
    await audit({ actor: "system", action: "assessment.completed", entityType: "TrainingSession", entityId: id, details: { score: result.overallScore, model: result.model, review: reasons.length > 0 } });
    const fresh = await emit(id);
    broadcast({ type: "assessment.completed", sessionId: id, session: summary(fresh) });
  } catch (e) {
    const msg = e.code === "EMPTY_TRANSCRIPT" ? e.message : "Assessment failed: " + String(e.message || e).slice(0, 300);
    console.error(`[assess] ${id.slice(0, 8)} failed: ${e.message}`);
    await prisma.assessment.update({ where: { sessionId: id }, data: { status: "failed", error: msg } }).catch(() => {});
    await prisma.trainingSession.update({ where: { id }, data: { status: STATUS.EVALUATION_FAILED, statusDetail: "Evaluation failed. The conversation is saved and the assessment can be retried.", lastError: msg } });
    await audit({ actor: "system", action: "assessment.failed", entityType: "TrainingSession", entityId: id, details: { error: msg } });
    const fresh = await emit(id);
    broadcast({ type: "assessment.failed", sessionId: id, session: summary(fresh) });
  }
}

async function retryEvaluation(id, user, ip) {
  const r = await prisma.trainingSession.updateMany({
    where: { id, status: STATUS.EVALUATION_FAILED },
    data: { status: STATUS.EVALUATING, statusDetail: "Retrying the performance assessment", lastError: null },
  });
  if (!r.count) throw Object.assign(new Error("Only failed evaluations can be retried."), { status: 409 });
  await prisma.assessment.update({ where: { sessionId: id }, data: { status: "pending", error: null } });
  await audit({ user, action: "assessment.retry", entityType: "TrainingSession", entityId: id, ip });
  await emit(id);
  enqueueEvaluation(id);
  return { accepted: true };
}

// Trainer ends the session from the dashboard (also used to evaluate a connection-lost session).
async function trainerComplete(id, user, ip) {
  const s = await prisma.trainingSession.findUnique({ where: { id } });
  if (!s) throw Object.assign(new Error("Training session not found"), { status: 404 });
  const partial = s.status === STATUS.CONNECTION_LOST;
  const res = await requestCompletion(id, { source: "trainer", user, actor: user.email });
  await audit({ user, action: "session.trainer_complete", entityType: "TrainingSession", entityId: id, details: { partial }, ip });
  return res;
}

// ---------- watchdog & recovery ----------
async function recoverOnBoot() {
  const stuck = await prisma.trainingSession.updateMany({
    where: { status: { in: [STATUS.VR_CONNECTED, STATUS.IN_PROGRESS] } },
    data: { status: STATUS.CONNECTION_LOST, statusDetail: "The backend restarted during the conversation. Conversation so far is saved." },
  });
  if (stuck.count) console.log(`[training] ${stuck.count} in-flight session(s) marked connection lost after restart`);
  const evaluating = await prisma.trainingSession.findMany({ where: { status: STATUS.EVALUATING }, select: { id: true } });
  for (const e of evaluating) enqueueEvaluation(e.id);
  if (evaluating.length) console.log(`[training] resumed ${evaluating.length} pending assessment(s)`);
}

async function watchdog() {
  const cutoff = new Date(Date.now() - CLAIM_TIMEOUT_MS);
  const stale = await prisma.trainingSession.findMany({ where: { status: STATUS.VR_CONNECTED, vrClaimedAt: { lt: cutoff } }, select: { id: true } });
  for (const s of stale) {
    if (live.has(s.id)) continue;
    const r = await prisma.trainingSession.updateMany({
      where: { id: s.id, status: STATUS.VR_CONNECTED },
      data: { status: STATUS.CONNECTION_LOST, statusDetail: "The headset picked up the session but the voice conversation never started" },
    });
    if (r.count) await emit(s.id);
  }
  // Prune devices not seen for 10 minutes.
  for (const [k, d] of devices) if (Date.now() - d.lastSeen > 600_000) devices.delete(k);
}

function init(openaiClient) {
  openai = openaiClient;
  recoverOnBoot().catch(e => console.error("[training] recovery failed:", e.message));
  setInterval(() => watchdog().catch(e => console.error("[training] watchdog:", e.message)), 10_000).unref();
  setInterval(() => broadcast({ type: "vr.devices", devices: deviceList() }), 5_000).unref();
}

module.exports = {
  init, relayHooks, summary, load, INCLUDE, activeSessions, deviceList,
  createSession, cancelSession, reopenForVr, trainerComplete, retryEvaluation,
  vrPoll, vrComplete, vrSessionInfo, requestCompletion,
};
