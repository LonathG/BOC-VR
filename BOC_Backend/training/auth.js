// Trainer / administrator authentication: scrypt password hashes, opaque session cookies
// (only a SHA-256 of the token is stored), role checks, login throttling, one-time WebSocket tickets.
const crypto = require("crypto");
const { prisma } = require("./db");
const { ROLES } = require("./constants");

const COOKIE = "boc_session";
const SESSION_HOURS = Number(process.env.AUTH_SESSION_HOURS || 12);
const SECURE_COOKIE = process.env.COOKIE_SECURE === "1";

// ---------- passwords ----------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

function verifyPassword(password, stored) {
  try {
    const [alg, N, r, p, salt, hash] = String(stored).split("$");
    if (alg !== "scrypt") return false;
    const expected = Buffer.from(hash, "base64");
    const actual = crypto.scryptSync(password, Buffer.from(salt, "base64"), expected.length, { N: +N, r: +r, p: +p });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function passwordProblem(pw) {
  if (typeof pw !== "string" || pw.length < 10) return "Password must be at least 10 characters.";
  if (pw.length > 200) return "Password is too long.";
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return "Password must contain letters and numbers.";
  return null;
}

// ---------- sessions ----------
const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");

async function createSession(user, req, res) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600 * 1000);
  await prisma.authSession.create({
    data: { id: sha256(token), userId: user.id, expiresAt, ip: req.ip, userAgent: String(req.headers["user-agent"] || "").slice(0, 200) },
  });
  res.setHeader("Set-Cookie", cookieHeader(token, expiresAt));
}

function cookieHeader(value, expires) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Expires=${expires.toUTCString()}${SECURE_COOKIE ? "; Secure" : ""}`;
}

function readCookie(req) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return null;
}

async function userFromRequest(req) {
  const token = readCookie(req);
  if (!token) return null;
  const s = await prisma.authSession.findUnique({ where: { id: sha256(token) }, include: { user: true } });
  if (!s || s.expiresAt < new Date() || !s.user.active) return null;
  return s.user;
}

async function destroySession(req, res) {
  const token = readCookie(req);
  if (token) await prisma.authSession.deleteMany({ where: { id: sha256(token) } });
  res.setHeader("Set-Cookie", cookieHeader("", new Date(0)));
}

function publicUser(u) {
  return u && { id: u.id, email: u.email, name: u.name, role: u.role };
}

// ---------- middleware ----------
// State-changing requests must carry a custom header. Browsers cannot add it cross-site without a
// CORS preflight (which this server never approves), so together with SameSite=Strict this blocks CSRF.
function requireCsrfHeader(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.get("x-requested-with") !== "boc-dashboard") return res.status(403).json({ error: "Missing request header" });
  next();
}

function requireAuth(...roles) {
  return async (req, res, next) => {
    try {
      const user = await userFromRequest(req);
      if (!user) return res.status(401).json({ error: "Not signed in" });
      if (roles.length && !roles.includes(user.role)) return res.status(403).json({ error: "Not permitted for your role" });
      req.user = user;
      next();
    } catch (e) {
      next(e);
    }
  };
}

const requireAdmin = requireAuth(ROLES.ADMIN);
const requireStaff = requireAuth(ROLES.ADMIN, ROLES.TRAINER);

// ---------- login throttling ----------
const attempts = new Map(); // key -> {count, first}
const WINDOW_MS = 15 * 60 * 1000, MAX_ATTEMPTS = 8;

function throttled(key, max = MAX_ATTEMPTS) {
  const a = attempts.get(key);
  if (!a) return false;
  if (Date.now() - a.first > WINDOW_MS) { attempts.delete(key); return false; }
  return a.count >= max;
}
function recordFailure(key) {
  const a = attempts.get(key);
  if (!a || Date.now() - a.first > WINDOW_MS) attempts.set(key, { count: 1, first: Date.now() });
  else a.count++;
}
function clearFailures(key) { attempts.delete(key); }

// ---------- WebSocket tickets ----------
const tickets = new Map(); // ticket -> {userId, expires}
function issueWsTicket(user) {
  const t = crypto.randomBytes(24).toString("base64url");
  tickets.set(t, { userId: user.id, role: user.role, expires: Date.now() + 60_000 });
  return t;
}
function redeemWsTicket(t) {
  const v = tickets.get(t);
  tickets.delete(t);
  if (!v || v.expires < Date.now()) return null;
  return v;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of tickets) if (v.expires < now) tickets.delete(k);
}, 60_000).unref();

// ---------- VR device auth ----------
// VR_DEVICE_TOKEN must be sent as X-VR-Token by a headset. Requests made on the backend PC itself (Unity Editor)
// are trusted without it, except on a public deployment (PUBLIC_DEPLOYMENT=1), where loopback means nothing:
// the platform's proxy or another tenant may connect from 127.0.0.1-like addresses.
const PUBLIC_DEPLOYMENT = process.env.PUBLIC_DEPLOYMENT === "1";
const LOOPBACK = ip => ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
// True only for requests made on this PC (also through the dashboard's local proxy, which forwards
// the original client address in X-Forwarded-For).
function isLoopback(req) {
  if (PUBLIC_DEPLOYMENT) return false;
  if (!LOOPBACK(req.socket.remoteAddress || "")) return false;
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(Boolean);
  return fwd.every(LOOPBACK);
}
function tokenMatches(got, expected) {
  got = String(got || "");
  expected = String(expected || "");
  if (!expected || got.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}
function isTrustedDevice(req) {
  return tokenMatches(req.get ? req.get("x-vr-token") : req.headers["x-vr-token"], process.env.VR_DEVICE_TOKEN) || isLoopback(req);
}
function requireVrDevice(req, res, next) {
  if (isTrustedDevice(req)) return next();
  return res.status(401).json({ error: process.env.VR_DEVICE_TOKEN ? "Invalid VR device token" : "VR_DEVICE_TOKEN must be configured for non-local headsets" });
}

module.exports = {
  hashPassword, verifyPassword, passwordProblem, createSession, destroySession, userFromRequest, publicUser,
  requireAuth, requireAdmin, requireStaff, requireCsrfHeader, requireVrDevice, isLoopback, tokenMatches, PUBLIC_DEPLOYMENT,
  throttled, recordFailure, clearFailures, issueWsTicket, redeemWsTicket,
};
