// Dashboard live-update hub: authenticated WebSocket at /api/live (one-time ticket from
// POST /api/auth/ws-ticket). Broadcasts session, transcript, assessment and VR-device events.
const WebSocket = require("ws");
const { redeemWsTicket } = require("./auth");

const allowedOrigins = () => (process.env.DASHBOARD_ORIGINS || "http://localhost:3100,http://127.0.0.1:3100")
  .split(",").map(s => s.trim()).filter(Boolean);

let wss = null;
let snapshotProvider = async () => ({});

function createLiveServer() {
  wss = new WebSocket.Server({ noServer: true, perMessageDeflate: false, maxPayload: 64 * 1024 });
  wss.on("connection", async (ws) => {
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });
    ws.on("message", (d) => {
      // Clients only send pings; anything else is ignored.
      try { const m = JSON.parse(d.toString()); if (m.type === "ping") ws.send(JSON.stringify({ type: "pong", t: m.t })); } catch {}
    });
    try { send(ws, { type: "snapshot", ...(await snapshotProvider()) }); } catch (e) { console.error("[live] snapshot failed", e.message); }
  });
  const iv = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    }
  }, 25_000);
  iv.unref();
  return wss;
}

function handleUpgrade(req, socket, head) {
  const url = new URL(req.url, "http://x");
  const origin = req.headers.origin;
  if (origin && !allowedOrigins().includes(origin)) { socket.write("HTTP/1.1 403 Forbidden\r\n\r\n"); return socket.destroy(); }
  const ticket = redeemWsTicket(url.searchParams.get("ticket") || "");
  if (!ticket) { socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n"); return socket.destroy(); }
  wss.handleUpgrade(req, socket, head, (ws) => { ws.user = ticket; wss.emit("connection", ws, req); });
}

function send(ws, obj) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function broadcast(obj) {
  if (!wss) return;
  const data = JSON.stringify(obj);
  for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) ws.send(data);
}

function setSnapshotProvider(fn) { snapshotProvider = fn; }

module.exports = { createLiveServer, handleUpgrade, broadcast, setSnapshotProvider };
