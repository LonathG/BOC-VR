// Append-only audit trail of security-relevant and data-changing actions.
const { prisma } = require("./db");

async function audit({ user, actor, action, entityType, entityId, details, ip }) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: user ? user.id : null,
        actor: actor || (user ? user.email : "system"),
        action,
        entityType: entityType || null,
        entityId: entityId || null,
        details: details === undefined ? undefined : details,
        ip: ip || null,
      },
    });
  } catch (e) {
    console.error("[audit] write failed:", e.message);
  }
}

module.exports = { audit };
