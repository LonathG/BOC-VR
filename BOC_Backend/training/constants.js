// Shared constants for the training & assessment module.

const STATUS = Object.freeze({
  WAITING_VR: "waiting_vr",          // created on the dashboard, no headset has picked it up yet
  VR_CONNECTED: "vr_connected",      // a headset claimed the session, voice not started yet
  IN_PROGRESS: "in_progress",        // realtime conversation running
  EVALUATING: "evaluating",          // conversation finalized, AI assessment running
  COMPLETED: "completed",            // assessment stored
  CONNECTION_LOST: "connection_lost",// VR / voice connection dropped before completion (transcript kept)
  EVALUATION_FAILED: "evaluation_failed", // transcript kept, assessment can be retried
  CANCELLED: "cancelled",
});

const ACTIVE_STATUSES = [STATUS.WAITING_VR, STATUS.VR_CONNECTED, STATUS.IN_PROGRESS, STATUS.CONNECTION_LOST];
const FINALIZABLE_STATUSES = [STATUS.VR_CONNECTED, STATUS.IN_PROGRESS, STATUS.CONNECTION_LOST];
const ALL_STATUSES = Object.values(STATUS);

const ROLES = Object.freeze({ ADMIN: "admin", TRAINER: "trainer" });

const LANGUAGES = { en: "English", si: "Sinhala", ta: "Tamil" };

module.exports = { STATUS, ACTIVE_STATUSES, FINALIZABLE_STATUSES, ALL_STATUSES, ROLES, LANGUAGES };
