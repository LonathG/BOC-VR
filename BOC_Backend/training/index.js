// Training & assessment module: plugs into the existing backend (server.js) without changing the
// voice endpoints. Provides /api (dashboard + VR REST), /api/live (dashboard WebSocket) and the
// realtime-relay hooks that link a voice conversation to a training session.
const routes = require("./routes");
const live = require("./live");
const sessions = require("./sessions");
const retention = require("./retention");

function mount(app) {
  app.use("/api", routes);
}

// ws's server-mode WebSocketServer answers 400 to every upgrade whose path it does not own, so two of
// them cannot share one HTTP server. Route upgrades by path instead: /realtime -> existing relay
// listener(s), /api/live -> dashboard hub.
function routeUpgrades(server) {
  const relayListeners = server.listeners("upgrade");
  server.removeAllListeners("upgrade");
  live.createLiveServer();
  server.on("upgrade", (req, socket, head) => {
    const pathname = (req.url || "").split("?")[0];
    if (pathname === "/api/live") return live.handleUpgrade(req, socket, head);
    for (const l of relayListeners) l.call(server, req, socket, head);
  });
}

function start(server, openai) {
  routeUpgrades(server);
  sessions.init(openai);
  retention.schedule();
}

module.exports = { mount, start, relayHooks: sessions.relayHooks };
