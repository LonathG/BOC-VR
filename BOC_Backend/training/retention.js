// Transcript retention: after `retention.transcriptDays` (dashboard setting, 0 = keep forever) the
// conversation text of finished sessions is deleted. Scores and feedback are kept; quotes in feedback
// are kept as part of the assessment record. The relay's own sessions/*.json copies follow the same rule.
const fs = require("fs");
const path = require("path");
const { prisma } = require("./db");
const config = require("./config");
const { audit } = require("./audit");
const { STATUS } = require("./constants");

const RELAY_DIR = path.join(__dirname, "..", "sessions");

async function purge() {
  const { transcriptDays } = await config.get("retention");
  if (!transcriptDays) return { purged: 0 };
  const cutoff = new Date(Date.now() - transcriptDays * 86400000);
  const rows = await prisma.trainingSession.findMany({
    where: { createdAt: { lt: cutoff }, transcriptPurgedAt: null, status: { in: [STATUS.COMPLETED, STATUS.CANCELLED, STATUS.EVALUATION_FAILED, STATUS.CONNECTION_LOST] } },
    select: { id: true, relaySessionIds: true },
  });
  for (const r of rows) {
    await prisma.trainingSession.update({ where: { id: r.id }, data: { transcript: [], transcriptPurgedAt: new Date() } });
    for (const rid of Array.isArray(r.relaySessionIds) ? r.relaySessionIds : []) {
      const f = path.join(RELAY_DIR, String(rid).replace(/[^0-9a-f-]/gi, "") + ".json");
      try { fs.unlinkSync(f); } catch {}
    }
  }
  if (rows.length) await audit({ actor: "system", action: "retention.purge", details: { sessions: rows.length, transcriptDays } });
  return { purged: rows.length };
}

function schedule() {
  const run = () => purge().catch(e => console.error("[retention]", e.message));
  setTimeout(run, 30_000).unref();
  setInterval(run, 6 * 3600 * 1000).unref();
}

module.exports = { purge, schedule };
