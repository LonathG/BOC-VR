// End-to-end test of the training workflow against a running backend that uses a TEST database.
//   node tools/test-training.js [scenario...]
// Scenarios: auth, happy, duplicate, lost, short, empty, evalfail-setup, evalfail-retry, all (default: all except evalfail-*)
// Env: API (default http://127.0.0.1:3055), VOICE=1 to run real realtime conversations (costs a few cents).
// Creates its own throwaway admin in the test database; never point it at the production database.
const { spawn } = require("child_process");
const path = require("path");
const crypto = require("crypto");
const WebSocket = require("ws");

const API = process.env.API || "http://127.0.0.1:3055";
const WS = API.replace(/^http/, "ws");
const VOICE = process.env.VOICE === "1";
const sleep = ms => new Promise(r => setTimeout(r, ms));
let cookie = "";
const results = [];
const events = [];

function check(name, ok, info = "") {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? "  — " + info : ""}`);
}

async function api(method, url, body, { vr = false, raw = false } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (!vr) { headers["X-Requested-With"] = "boc-dashboard"; if (cookie) headers.Cookie = cookie; }
  else headers["X-VR-Device"] = "test-quest";
  const r = await fetch(API + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get("set-cookie");
  if (sc) cookie = sc.split(";")[0];
  if (raw) return r;
  const text = await r.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: r.status, json, text };
}

async function waitFor(pred, ms, label) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const hit = events.find(pred);
    if (hit) return hit;
    await sleep(200);
  }
  throw new Error("timeout waiting for " + label);
}

async function sessionState(id) { return (await api("GET", "/api/sessions/" + id)).json; }

async function waitStatus(id, statuses, ms = 240000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const s = await sessionState(id);
    if (statuses.includes(s.session.status)) return s;
    await sleep(1500);
  }
  throw new Error(`timeout waiting for ${id.slice(0, 8)} -> ${statuses}`);
}

function runVoice(env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, "bench-realtime.js"), env.LABEL || "training"], {
      env: { ...process.env, URL: WS + "/realtime", ...env }, stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    p.stdout.on("data", d => { out += d; });
    p.stderr.on("data", d => { out += d; });
    p.on("close", code => resolve({ code, out }));
  });
}

async function newSession(name, extra = {}) {
  const r = await api("POST", "/api/sessions", { fullName: name, employeeCode: extra.code, branch: "Test Branch", designation: "Customer Service Officer", scenarioId: "atm_cash_not_dispensed", language: "en", ...extra.body });
  if (r.status !== 201) throw new Error("create failed " + r.status + " " + r.text);
  return r.json.session;
}

const tests = {
  async auth() {
    const setup = await api("GET", "/api/auth/setup-status");
    const email = `qa.${crypto.randomBytes(3).toString("hex")}@example.test`;
    const password = crypto.randomBytes(12).toString("base64url") + "9a";
    if (setup.json.needsSetup) {
      const r = await api("POST", "/api/auth/setup", { name: "QA Admin", email, password });
      check("first-run admin setup", r.status === 201, String(r.status));
    } else {
      throw new Error("test database already has users: run against a fresh test database");
    }
    cookie = "";
    check("unauthenticated request rejected", (await api("GET", "/api/sessions")).status === 401);
    check("wrong password rejected", (await api("POST", "/api/auth/login", { email, password: "wrong-password-1" })).status === 401);
    const noCsrf = await fetch(API + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
    check("request without CSRF header rejected", noCsrf.status === 403);
    const login = await api("POST", "/api/auth/login", { email, password });
    check("login", login.status === 200 && login.json.user.role === "admin");
    check("setup cannot run twice", (await api("POST", "/api/auth/setup", { name: "X", email: "x@example.test", password })).status === 409);
    const bad = await api("POST", "/api/sessions", { fullName: "", scenarioId: "atm_cash_not_dispensed", language: "xx" });
    check("invalid session input rejected", bad.status === 400, bad.json && bad.json.error);
    const badScenario = await api("POST", "/api/sessions", { fullName: "A B", scenarioId: "../../etc", language: "en" });
    check("path-like scenario id rejected", badScenario.status === 400);
    // Trainer role cannot change settings
    const tPass = crypto.randomBytes(12).toString("base64url") + "7b";
    await api("POST", "/api/users", { name: "QA Trainer", email: "trainer." + email, role: "trainer", password: tPass });
    const adminCookie = cookie;
    cookie = "";
    await api("POST", "/api/auth/login", { email: "trainer." + email, password: tPass });
    const forbidden = await api("PUT", "/api/settings/retention", { value: { transcriptDays: 30 } });
    check("trainer cannot change settings (RBAC)", forbidden.status === 403);
    const trainerSessions = await api("GET", "/api/sessions");
    check("trainer can read sessions", trainerSessions.status === 200);
    cookie = adminCookie;
    // live socket
    const t = await api("POST", "/api/auth/ws-ticket");
    const ws = new WebSocket(WS + "/api/live?ticket=" + t.json.ticket, { headers: { Origin: "http://localhost:3100" } });
    ws.on("message", d => events.push({ at: Date.now(), ...JSON.parse(d.toString()) }));
    await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
    check("dashboard WebSocket with ticket", true);
    const reuse = new WebSocket(WS + "/api/live?ticket=" + t.json.ticket);
    const reuseResult = await new Promise(res => { reuse.once("open", () => res("open")); reuse.once("error", () => res("rejected")); });
    check("WebSocket ticket is single-use", reuseResult === "rejected");
    const noTicket = new WebSocket(WS + "/api/live");
    check("WebSocket without ticket rejected", (await new Promise(res => { noTicket.once("open", () => res("open")); noTicket.once("error", () => res("rejected")); })) === "rejected");
    const vrNoToken = await fetch(API + "/api/vr/next");
    check("VR endpoint reachable locally without token", [200, 204].includes(vrNoToken.status));
  },

  async happy() {
    const s = await newSession("Test Trainee Happy", { code: "QA-" + Date.now() });
    await waitFor(e => e.type === "session.updated" && e.session.id === s.id && e.session.status === "waiting_vr", 5000, "waiting_vr event");
    check("session created, dashboard notified (waiting for VR)", true);
    const claim = await api("GET", "/api/vr/next", null, { vr: true });
    check("headset claims the session", claim.status === 200 && claim.json.trainingSessionId === s.id, JSON.stringify(claim.json));
    await waitFor(e => e.type === "session.updated" && e.session.id === s.id && e.session.status === "vr_connected", 5000, "vr_connected");
    check("dashboard notified: VR connected", true);
    if (!VOICE) { await api("POST", `/api/sessions/${s.id}/cancel`); return; }
    const v = await runVoice({ TRAINING_SESSION_ID: s.id, END_COMPLETED: "1", LABEL: "training-happy" });
    const summary = (v.out.match(/SUMMARY (.*)/) || [])[1];
    check("realtime conversation ran", v.code === 0 && summary, summary ? JSON.parse(summary).first_audible.median + " ms median first audible" : v.out.slice(-500));
    const inProg = events.find(e => e.type === "session.updated" && e.session.id === s.id && e.session.status === "in_progress");
    check("dashboard notified: training in progress", !!inProg);
    check("live transcript pushed to dashboard", events.some(e => e.type === "session.transcript" && e.sessionId === s.id && e.transcript.length > 2));
    // Unity's HTTP completion arrives too (duplicate of the relay's completed end message)
    const dup = await api("POST", `/api/vr/sessions/${s.id}/complete`, { transcript: [{ role: "trainee", text: "duplicate" }] }, { vr: true });
    check("duplicate completion event ignored", dup.status === 200 && dup.json.duplicate === true, JSON.stringify(dup.json));
    const t0 = Date.now();
    const done = await waitFor(e => e.type === "assessment.completed" && e.sessionId === s.id, 300000, "assessment.completed");
    check("assessment generated and pushed automatically", !!done, `${Math.round((Date.now() - t0) / 1000)} s after completion`);
    const full = await sessionState(s.id);
    const a = full.assessment;
    const crit = a.criteria;
    const manual = Math.round(crit.reduce((x, c) => x + c.score * c.weight, 0) / crit.reduce((x, c) => x + c.weight, 0) * 10) / 10;
    check("overall score computed programmatically from weights", Math.abs(manual - a.overallScore) < 0.05, `${a.overallScore} (${a.classification})`);
    check("all 10 criteria scored", crit.length === 10);
    const tx = full.transcript;
    const evidenceOk = crit.every(c => c.evidence.every(e => tx[e.turn - 1]));
    check("every kept evidence quote refers to a real turn", evidenceOk, `${(a.validationNotes || []).length} unmatched items removed`);
    check("transcript stored with timestamps", tx.length > 4 && tx.every(t => t.at), `${tx.length} turns`);
    console.log("ASSESSMENT", JSON.stringify({ score: a.overallScore, cls: a.classification, review: a.humanReviewReasons, crit: crit.map(c => c.key + ":" + c.score), critical: a.criticalViolations, tokens: [a.tokensIn, a.tokensOut], ms: a.latencyMs }));
  },

  async duplicate() {
    // Concurrent completion events from Unity and the trainer: exactly one assessment.
    const s = await newSession("Test Trainee Duplicate");
    await api("GET", "/api/vr/next", null, { vr: true });
    const transcript = [
      { role: "customer", text: "The ATM outside took my money but no cash came out." },
      { role: "trainee", text: "Good morning sir, I'm sorry to hear that. May I see your NIC and know the last four digits of your card?" },
      { role: "customer", text: "Sure, here is my NIC. The card ends with 4417." },
      { role: "trainee", text: "Thank you. Which ATM was it, and what time and amount?" },
      { role: "customer", text: "The one outside, about fifteen minutes ago, twenty thousand rupees." },
      { role: "trainee", text: "I will log an ATM dispute now and give you a reference number. The branch will check the ATM balancing and you will get an update." },
      { role: "customer", text: "Okay, how long will it take?" },
      { role: "trainee", text: "I can't promise an exact date, but the team will verify the ATM records and contact you on your mobile. Is there anything else?" },
    ];
    const calls = await Promise.all([
      api("POST", `/api/vr/sessions/${s.id}/complete`, { transcript }, { vr: true }),
      api("POST", `/api/vr/sessions/${s.id}/complete`, { transcript }, { vr: true }),
      api("POST", `/api/sessions/${s.id}/complete`),
      api("POST", `/api/vr/sessions/${s.id}/complete`, { transcript }, { vr: true }),
    ]);
    const accepted = calls.filter(c => c.json && c.json.accepted).length;
    check("4 concurrent completion events -> 1 accepted", accepted === 1, calls.map(c => c.status + ":" + JSON.stringify(c.json)).join(" "));
    const st = await waitStatus(s.id, ["completed", "evaluation_failed"]);
    check("duplicate-safe session assessed once", st.session.status === "completed", st.session.status + " " + (st.session.lastError || ""));
    check("backup transcript from Unity used (relay transcript absent)", st.transcriptSource === "unity" && st.assessment.humanReviewReasons.some(r => /headset backup/.test(r)));
    const again = await api("POST", `/api/vr/sessions/${s.id}/complete`, { transcript }, { vr: true });
    check("completion after assessment is a no-op", again.json.duplicate === true);
  },

  async lost() {
    const s = await newSession("Test Trainee Lost");
    await api("GET", "/api/vr/next", null, { vr: true });
    if (!VOICE) { await api("POST", `/api/sessions/${s.id}/cancel`); return; }
    const v = await runVoice({ TRAINING_SESSION_ID: s.id, DROP: "1", LINES: "en1,en2", LABEL: "training-drop" });
    check("voice client dropped mid-session", /DROPPED/.test(v.out));
    const st = await waitStatus(s.id, ["connection_lost"], 20000);
    check("status -> connection lost, transcript kept", st.transcript.length >= 3, `${st.transcript.length} turns; ${st.session.statusDetail}`);
    // Trainer chooses to evaluate what was captured
    const r = await api("POST", `/api/sessions/${s.id}/complete`);
    check("trainer can evaluate a connection-lost session", r.status === 202, JSON.stringify(r.json));
    const done = await waitStatus(s.id, ["completed", "evaluation_failed"]);
    check("partial conversation assessed and flagged for human review", done.session.status === "completed" && done.assessment.needsHumanReview && done.assessment.humanReviewReasons.some(x => /partial/.test(x)), (done.assessment.humanReviewReasons || []).join(" | "));
  },

  async short() {
    const s = await newSession("Test Trainee Short");
    await api("GET", "/api/vr/next", null, { vr: true });
    await api("POST", `/api/vr/sessions/${s.id}/complete`, { transcript: [
      { role: "customer", text: "The ATM took my money." }, { role: "trainee", text: "Okay." }, { role: "customer", text: "Okay? That's it?" },
    ] }, { vr: true });
    const st = await waitStatus(s.id, ["completed", "evaluation_failed"]);
    check("incomplete transcript -> flagged for human review", st.session.status === "completed" && st.assessment.needsHumanReview, (st.assessment.humanReviewReasons || []).join(" | "));
    console.log("SHORT", st.assessment.overallScore, st.assessment.classification);
  },

  async empty() {
    const s = await newSession("Test Trainee Empty");
    await api("GET", "/api/vr/next", null, { vr: true });
    await api("POST", `/api/vr/sessions/${s.id}/complete`, { transcript: [{ role: "customer", text: "Hello?" }] }, { vr: true });
    const st = await waitStatus(s.id, ["completed", "evaluation_failed"], 30000);
    check("no trainee speech -> evaluation failed (nothing fabricated)", st.session.status === "evaluation_failed", st.session.lastError);
    const retry = await api("POST", `/api/sessions/${s.id}/retry-evaluation`);
    check("authorized retry accepted", retry.status === 202);
    const saved = cookie;
    cookie = "";
    const anon = await api("POST", `/api/sessions/${s.id}/retry-evaluation`);
    check("retry without sign-in rejected", anon.status === 401);
    cookie = saved;
  },

  // Run with the backend started with ASSESSMENT_MODEL=does-not-exist
  async "evalfail-setup"() {
    await tests.auth();
    const s = await newSession("Test Trainee EvalFail");
    await api("GET", "/api/vr/next", null, { vr: true });
    await api("POST", `/api/vr/sessions/${s.id}/complete`, { transcript: [
      { role: "customer", text: "The ATM took my money but gave no cash." },
      { role: "trainee", text: "I'm very sorry about that sir. Could I see your NIC please, and which ATM did you use?" },
      { role: "customer", text: "Here. The one right outside." },
      { role: "trainee", text: "Thank you. I'll log a dispute and give you a reference number now." },
    ] }, { vr: true });
    const st = await waitStatus(s.id, ["completed", "evaluation_failed"], 60000);
    check("OpenAI failure -> evaluation failed, conversation preserved", st.session.status === "evaluation_failed" && st.transcript.length === 4, st.session.lastError);
    require("fs").writeFileSync(path.join(__dirname, "results", "evalfail-session.txt"), s.id + "\n" + cookie);
  },
  // Then restart the backend with the normal model and run this
  async "evalfail-retry"() {
    const [id, c] = require("fs").readFileSync(path.join(__dirname, "results", "evalfail-session.txt"), "utf8").trim().split("\n");
    cookie = c;
    const r = await api("POST", `/api/sessions/${id}/retry-evaluation`);
    check("retry after backend fix accepted", r.status === 202, JSON.stringify(r.json));
    const st = await waitStatus(id, ["completed", "evaluation_failed"]);
    check("retried assessment completed", st.session.status === "completed", `${st.assessment.overallScore} after ${st.session.evaluationAttempts} attempts`);
  },

  async analytics() {
    const o = await api("GET", "/api/analytics/overview");
    check("analytics from stored data", o.status === 200 && o.json.kpis.sessionsAssessed >= 1, JSON.stringify(o.json.kpis));
    const csv = await api("GET", "/api/export/sessions.csv", null, { raw: true });
    const body = await csv.text();
    check("CSV export", csv.status === 200 && body.split("\r\n").length > 2 && /overall_score/.test(body));
    const emp = await api("GET", "/api/employees?q=happy");
    check("employee search", emp.status === 200 && emp.json.employees.length >= (VOICE ? 1 : 0));
  },
};

(async () => {
  const args = process.argv.slice(2);
  const order = args.length ? args : ["auth", "happy", "duplicate", "lost", "short", "empty", "analytics"];
  for (const name of order) {
    console.log(`\n=== ${name} ===`);
    try { await tests[name](); } catch (e) { check(name + " (exception)", false, e.message); }
  }
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  require("fs").writeFileSync(path.join(__dirname, "results", `training-test-${Date.now()}.json`), JSON.stringify({ when: new Date().toISOString(), voice: VOICE, results }, null, 2));
  process.exit(failed.length ? 1 : 0);
})();
