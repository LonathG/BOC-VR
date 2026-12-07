// REST API for the training dashboard (/api/...) and the VR headset (/api/vr/...).
const express = require("express");
const { z } = require("zod");
const { prisma } = require("./db");
const auth = require("./auth");
const sessions = require("./sessions");
const scenarios = require("./scenarios");
const config = require("./config");
const analytics = require("./analytics");
const { audit } = require("./audit");
const { STATUS, ALL_STATUSES, ROLES, LANGUAGES } = require("./constants");
const { toCsv } = require("./csv");

const router = express.Router();
router.use(express.json({ limit: "512kb" }));
router.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const parse = (schema, data) => {
  const r = schema.safeParse(data);
  if (!r.success) throw Object.assign(new Error(r.error.issues.map(i => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")), { status: 400 });
  return r.data;
};
const optText = max => z.string().trim().max(max).optional().transform(v => (v ? v : undefined));
const uuid = z.string().uuid();
// Case-insensitive "contains" (SQLite LIKE is already case-insensitive; PostgreSQL needs mode).
const { isSqlite } = require("./dburl");
const ci = v => (isSqlite() ? { contains: v } : { contains: v, mode: "insensitive" });

// ======================= VR headset (Unity) =======================
const vr = express.Router();
vr.use(auth.requireVrDevice);
const deviceIdOf = req => String(req.get("x-vr-device") || req.query.deviceId || "quest-1").replace(/[^\w.\-]/g, "").slice(0, 64) || "quest-1";

// Unity polls this while idle. Returns the next training session prepared on the dashboard (and claims it).
vr.get("/next", wrap(async (req, res) => {
  const s = await sessions.vrPoll(deviceIdOf(req));
  if (!s) return res.status(204).end();
  res.json(s);
}));

vr.get("/sessions/:id", wrap(async (req, res) => {
  const info = await sessions.vrSessionInfo(parse(uuid, req.params.id));
  if (!info) return res.status(404).json({ error: "Not found" });
  res.json(info);
}));

const unityTurn = z.object({ role: z.enum(["trainee", "customer", "user", "assistant"]), text: z.string().max(4000) });
vr.post("/sessions/:id/complete", wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const body = parse(z.object({ transcript: z.array(unityTurn).max(500).optional() }), req.body || {});
  const transcript = (body.transcript || [])
    .filter(t => t.text.trim())
    .map(t => ({ role: t.role === "user" ? "trainee" : t.role === "assistant" ? "customer" : t.role, text: t.text.trim() }));
  const r = await sessions.vrComplete(id, deviceIdOf(req), transcript);
  res.status(r.duplicate ? 200 : 202).json(r);
}));
router.use("/vr", vr);

// ======================= Authentication =======================
router.use(auth.requireCsrfHeader);

router.get("/auth/setup-status", wrap(async (req, res) => {
  res.json({ needsSetup: (await prisma.user.count()) === 0 });
}));

// First-run: create the first administrator. Only possible while there are no users, and only from this PC.
router.post("/auth/setup", wrap(async (req, res) => {
  if (!auth.isLoopback(req)) return res.status(403).json({ error: auth.PUBLIC_DEPLOYMENT ? "On a hosted server, create the first administrator with tools/create-admin.js." : "Initial setup must be done on the server PC." });
  if ((await prisma.user.count()) > 0) return res.status(409).json({ error: "Setup has already been completed." });
  const b = parse(z.object({ name: z.string().trim().min(2).max(80), email: z.string().trim().toLowerCase().email().max(120), password: z.string() }), req.body);
  const problem = auth.passwordProblem(b.password);
  if (problem) return res.status(400).json({ error: problem });
  const user = await prisma.user.create({ data: { name: b.name, email: b.email, role: ROLES.ADMIN, passwordHash: auth.hashPassword(b.password) } });
  await audit({ user, action: "auth.setup_admin", entityType: "User", entityId: user.id, ip: req.ip });
  await auth.createSession(user, req, res);
  res.status(201).json({ user: auth.publicUser(user) });
}));

router.post("/auth/login", wrap(async (req, res) => {
  const b = parse(z.object({ email: z.string().trim().toLowerCase().max(120), password: z.string().max(200) }), req.body);
  const key = req.ip + "|" + b.email;
  // Also per account, whatever the address: behind proxies a client address can be spoofed.
  const accountKey = "account|" + b.email;
  if (auth.throttled(key) || auth.throttled(accountKey, 30)) return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
  const user = await prisma.user.findUnique({ where: { email: b.email } });
  if (!user || !user.active || !auth.verifyPassword(b.password, user.passwordHash)) {
    auth.recordFailure(key);
    auth.recordFailure(accountKey);
    await audit({ actor: b.email, action: "auth.login_failed", ip: req.ip });
    return res.status(401).json({ error: "Incorrect email or password." });
  }
  auth.clearFailures(key);
  auth.clearFailures(accountKey);
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await auth.createSession(user, req, res);
  await audit({ user, action: "auth.login", ip: req.ip });
  res.json({ user: auth.publicUser(user) });
}));

router.post("/auth/logout", wrap(async (req, res) => {
  const user = await auth.userFromRequest(req);
  await auth.destroySession(req, res);
  if (user) await audit({ user, action: "auth.logout", ip: req.ip });
  res.json({ ok: true });
}));

router.get("/auth/me", auth.requireStaff, (req, res) => res.json({ user: auth.publicUser(req.user) }));

router.post("/auth/ws-ticket", auth.requireStaff, (req, res) => res.json({ ticket: auth.issueWsTicket(req.user) }));

router.post("/auth/password", auth.requireStaff, wrap(async (req, res) => {
  const b = parse(z.object({ currentPassword: z.string().max(200), newPassword: z.string() }), req.body);
  if (!auth.verifyPassword(b.currentPassword, req.user.passwordHash)) return res.status(400).json({ error: "Current password is incorrect." });
  const problem = auth.passwordProblem(b.newPassword);
  if (problem) return res.status(400).json({ error: problem });
  await prisma.user.update({ where: { id: req.user.id }, data: { passwordHash: auth.hashPassword(b.newPassword) } });
  await audit({ user: req.user, action: "auth.password_change", ip: req.ip });
  res.json({ ok: true });
}));

// ======================= Users (admin) =======================
router.get("/users", auth.requireAdmin, wrap(async (req, res) => {
  const users = await prisma.user.findMany({ orderBy: { createdAt: "asc" } });
  res.json({ users: users.map(u => ({ ...auth.publicUser(u), active: u.active, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt })) });
}));

router.post("/users", auth.requireAdmin, wrap(async (req, res) => {
  const b = parse(z.object({
    name: z.string().trim().min(2).max(80), email: z.string().trim().toLowerCase().email().max(120),
    role: z.enum([ROLES.ADMIN, ROLES.TRAINER]), password: z.string(),
  }), req.body);
  const problem = auth.passwordProblem(b.password);
  if (problem) return res.status(400).json({ error: problem });
  if (await prisma.user.findUnique({ where: { email: b.email } })) return res.status(409).json({ error: "A user with this email already exists." });
  const u = await prisma.user.create({ data: { name: b.name, email: b.email, role: b.role, passwordHash: auth.hashPassword(b.password) } });
  await audit({ user: req.user, action: "user.create", entityType: "User", entityId: u.id, details: { email: u.email, role: u.role }, ip: req.ip });
  res.status(201).json({ user: auth.publicUser(u) });
}));

router.patch("/users/:id", auth.requireAdmin, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ active: z.boolean().optional(), role: z.enum([ROLES.ADMIN, ROLES.TRAINER]).optional(), password: z.string().optional() }), req.body);
  if (id === req.user.id && (b.active === false || b.role === ROLES.TRAINER)) return res.status(400).json({ error: "You cannot deactivate or demote your own account." });
  const data = {};
  if (b.active !== undefined) data.active = b.active;
  if (b.role) data.role = b.role;
  if (b.password) {
    const problem = auth.passwordProblem(b.password);
    if (problem) return res.status(400).json({ error: problem });
    data.passwordHash = auth.hashPassword(b.password);
  }
  const u = await prisma.user.update({ where: { id }, data });
  if (b.active === false || b.password) await prisma.authSession.deleteMany({ where: { userId: id } });
  await audit({ user: req.user, action: "user.update", entityType: "User", entityId: id, details: { active: b.active, role: b.role, passwordReset: !!b.password }, ip: req.ip });
  res.json({ user: auth.publicUser(u) });
}));

// ======================= Scenarios & settings =======================
router.get("/meta", auth.requireStaff, wrap(async (req, res) => {
  res.json({ languages: LANGUAGES, statuses: ALL_STATUSES, scenarios: scenarios.listScenarios().map(s => ({ id: s.id, title: s.title, category: s.category, startingPersonality: s.startingPersonality })) });
}));

router.get("/scenarios", auth.requireStaff, wrap(async (req, res) => {
  const rubric = await config.get("rubric");
  const list = scenarios.listScenarios();
  const counts = await prisma.trainingSession.groupBy({ by: ["scenarioId"], _count: { _all: true } });
  const avg = await analytics.scenarioAverages();
  res.json({
    scenarios: list.map(s => ({
      ...s,
      rubric: scenarios.rubricForScenario(rubric, s),
      sessions: (counts.find(c => c.scenarioId === s.id) || { _count: { _all: 0 } })._count._all,
      averageScore: avg[s.id] ?? null,
    })),
  });
}));

router.get("/settings", auth.requireStaff, wrap(async (req, res) => {
  res.json({ settings: await config.getAll(), defaults: config.DEFAULTS, editable: req.user.role === ROLES.ADMIN });
}));

router.put("/settings/:key", auth.requireAdmin, wrap(async (req, res) => {
  const key = req.params.key;
  const before = await config.get(key).catch(() => null);
  const value = await config.set(key, req.body && req.body.value, req.user.email);
  await audit({ user: req.user, action: "settings.update", entityType: "Setting", entityId: key, details: { before, after: value }, ip: req.ip });
  res.json({ value });
}));

router.delete("/settings/:key", auth.requireAdmin, wrap(async (req, res) => {
  if (!config.KEYS.includes(req.params.key)) return res.status(400).json({ error: "Unknown setting" });
  const value = await config.reset(req.params.key);
  await audit({ user: req.user, action: "settings.reset", entityType: "Setting", entityId: req.params.key, ip: req.ip });
  res.json({ value });
}));

router.get("/audit", auth.requireAdmin, wrap(async (req, res) => {
  const take = Math.min(200, Number(req.query.limit) || 100);
  const rows = await prisma.auditLog.findMany({ orderBy: { at: "desc" }, take });
  res.json({ entries: rows });
}));

// ======================= Employees =======================
router.get("/employees", auth.requireStaff, wrap(async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 80);
  const branch = String(req.query.branch || "").trim().slice(0, 80);
  const where = {
    ...(q ? { OR: [{ fullName: ci(q) }, { employeeCode: ci(q) }] } : {}),
    ...(branch ? { branch } : {}),
  };
  const rows = await prisma.employee.findMany({
    where, orderBy: { fullName: "asc" }, take: 200,
    include: { sessions: { select: { id: true, createdAt: true, status: true, assessment: { select: { overallScore: true, status: true } } }, orderBy: { createdAt: "desc" } } },
  });
  const branches = (await prisma.employee.findMany({ where: { branch: { not: null } }, select: { branch: true }, distinct: ["branch"] })).map(b => b.branch).filter(Boolean).sort();
  res.json({
    branches,
    employees: rows.map(e => {
      const scored = e.sessions.filter(s => s.assessment && s.assessment.status === "completed" && s.assessment.overallScore != null);
      return {
        id: e.id, fullName: e.fullName, employeeCode: e.employeeCode, branch: e.branch, designation: e.designation, createdAt: e.createdAt,
        sessionCount: e.sessions.length,
        assessedCount: scored.length,
        averageScore: scored.length ? Math.round(scored.reduce((s, x) => s + x.assessment.overallScore, 0) / scored.length * 10) / 10 : null,
        latestScore: scored.length ? scored[0].assessment.overallScore : null,
        lastSessionAt: e.sessions.length ? e.sessions[0].createdAt : null,
      };
    }),
  });
}));

router.get("/employees/:id", auth.requireStaff, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const e = await prisma.employee.findUnique({ where: { id } });
  if (!e) return res.status(404).json({ error: "Employee not found" });
  res.json(await analytics.employeeProfile(e));
}));

router.patch("/employees/:id", auth.requireStaff, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ fullName: z.string().trim().min(2).max(120).optional(), employeeCode: optText(40), branch: optText(80), designation: optText(80) }), req.body);
  const e = await prisma.employee.update({ where: { id }, data: b });
  await audit({ user: req.user, action: "employee.update", entityType: "Employee", entityId: id, details: b, ip: req.ip });
  res.json({ employee: e });
}));

// ======================= Training sessions =======================
const createSchema = z.object({
  employeeId: uuid.optional(),
  fullName: z.string().trim().min(2, "Employee full name is required").max(120),
  employeeCode: optText(40),
  branch: optText(80),
  designation: optText(80),
  scenarioId: z.string().regex(/^[a-z0-9_\-]{1,64}$/i),
  language: z.enum(Object.keys(LANGUAGES)),
  personality: z.enum(["calm", "confused", "impatient", "frustrated", "worried"]).optional(),
});

router.post("/sessions", auth.requireStaff, wrap(async (req, res) => {
  const b = parse(createSchema, req.body);
  res.status(201).json({ session: await sessions.createSession(b, req.user, req.ip) });
}));

router.get("/sessions/active", auth.requireStaff, wrap(async (req, res) => {
  res.json({ sessions: await sessions.activeSessions(), devices: sessions.deviceList() });
}));

function sessionFilters(q) {
  const where = {};
  if (q.status && ALL_STATUSES.includes(q.status)) where.status = q.status;
  if (q.scenarioId) where.scenarioId = String(q.scenarioId).slice(0, 64);
  if (q.employeeId) where.employeeId = String(q.employeeId).slice(0, 64);
  if (q.branch) where.employee = { branch: String(q.branch).slice(0, 80) };
  if (q.q) where.employee = { ...(where.employee || {}), OR: [{ fullName: ci(String(q.q).slice(0, 80)) }, { employeeCode: ci(String(q.q).slice(0, 80)) }] };
  const from = q.from ? new Date(q.from) : null, to = q.to ? new Date(q.to) : null;
  if ((from && !isNaN(from)) || (to && !isNaN(to))) {
    where.createdAt = {};
    if (from && !isNaN(from)) where.createdAt.gte = from;
    if (to && !isNaN(to)) { to.setHours(23, 59, 59, 999); where.createdAt.lte = to; }
  }
  return where;
}

router.get("/sessions", auth.requireStaff, wrap(async (req, res) => {
  const take = Math.min(200, Number(req.query.limit) || 50);
  const skip = Math.max(0, Number(req.query.offset) || 0);
  const where = sessionFilters(req.query);
  const [rows, total] = await Promise.all([
    prisma.trainingSession.findMany({ where, include: sessions.INCLUDE, orderBy: { createdAt: "desc" }, take, skip }),
    prisma.trainingSession.count({ where }),
  ]);
  res.json({ total, sessions: rows.map(sessions.summary) });
}));

router.get("/sessions/:id", auth.requireStaff, wrap(async (req, res) => {
  const s = await sessions.load(parse(uuid, req.params.id));
  if (!s) return res.status(404).json({ error: "Training session not found" });
  await audit({ user: req.user, action: "session.view", entityType: "TrainingSession", entityId: s.id, ip: req.ip });
  res.json({
    session: sessions.summary(s),
    transcript: s.transcript || [],
    transcriptSource: s.transcriptSource,
    transcriptPurgedAt: s.transcriptPurgedAt,
    assessment: s.assessment,
    scenario: (() => { try { return scenarios.summarize(scenarios.getScenario(s.scenarioId)); } catch { return null; } })(),
  });
}));

router.post("/sessions/:id/complete", auth.requireStaff, wrap(async (req, res) => {
  const r = await sessions.trainerComplete(parse(uuid, req.params.id), req.user, req.ip);
  res.status(r && r.duplicate ? 200 : 202).json(r);
}));
router.post("/sessions/:id/cancel", auth.requireStaff, wrap(async (req, res) => {
  res.json({ session: await sessions.cancelSession(parse(uuid, req.params.id), req.user, req.ip) });
}));
router.post("/sessions/:id/reopen", auth.requireStaff, wrap(async (req, res) => {
  res.json({ session: await sessions.reopenForVr(parse(uuid, req.params.id), req.user, req.ip) });
}));
router.post("/sessions/:id/retry-evaluation", auth.requireStaff, wrap(async (req, res) => {
  res.status(202).json(await sessions.retryEvaluation(parse(uuid, req.params.id), req.user, req.ip));
}));

// Human review of an AI assessment (sign-off before any consequential decision).
router.post("/sessions/:id/review", auth.requireStaff, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ notes: z.string().trim().max(4000).optional() }), req.body);
  const a = await prisma.assessment.findUnique({ where: { sessionId: id } });
  if (!a || a.status !== "completed") return res.status(409).json({ error: "There is no completed assessment to review." });
  const upd = await prisma.assessment.update({ where: { sessionId: id }, data: { reviewedById: req.user.id, reviewedAt: new Date(), reviewNotes: b.notes || null } });
  await audit({ user: req.user, action: "assessment.review", entityType: "TrainingSession", entityId: id, details: { notes: !!b.notes }, ip: req.ip });
  res.json({ assessment: upd });
}));

// ======================= Analytics & export =======================
router.get("/analytics/overview", auth.requireStaff, wrap(async (req, res) => {
  res.json(await analytics.overview(sessionFilters(req.query), req.query));
}));

router.get("/export/sessions.csv", auth.requireStaff, wrap(async (req, res) => {
  const rows = await prisma.trainingSession.findMany({ where: sessionFilters(req.query), include: sessions.INCLUDE, orderBy: { createdAt: "desc" }, take: 5000 });
  const rubric = await config.get("rubric");
  const keys = rubric.criteria.map(c => c.key);
  const header = ["session_id", "date", "employee", "employee_id", "branch", "designation", "scenario", "language", "status", "duration_sec", "overall_score", "classification", "critical_warnings", "needs_human_review", "reviewed_at", ...keys];
  const data = rows.map(s => {
    const a = s.assessment || {};
    const crit = Array.isArray(a.criteria) ? a.criteria : [];
    return [
      s.id, s.createdAt.toISOString(), s.employee.fullName, s.employee.employeeCode || "", s.employee.branch || "", s.employee.designation || "",
      s.scenarioTitle, s.language, s.status, s.durationSec ?? "", a.overallScore ?? "", a.classification || "",
      Array.isArray(a.criticalViolations) ? a.criticalViolations.length : "", a.needsHumanReview ? "yes" : (a.status === "completed" ? "no" : ""), a.reviewedAt ? new Date(a.reviewedAt).toISOString() : "",
      ...keys.map(k => { const c = crit.find(x => x.key === k); return c ? c.score : ""; }),
    ];
  });
  await audit({ user: req.user, action: "export.csv", details: { rows: rows.length, filters: req.query }, ip: req.ip });
  res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="boc-training-sessions-${new Date().toISOString().slice(0, 10)}.csv"` });
  res.send("﻿" + toCsv([header, ...data]));
}));

// ======================= errors =======================
router.use((req, res) => res.status(404).json({ error: "Not found" }));
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  const status = err.status || (err.code === "P2025" ? 404 : 500);
  if (status >= 500) console.error("[api]", req.method, req.originalUrl, err);
  res.status(status).json({ error: status >= 500 ? "Internal server error" : err.message });
});

module.exports = router;
