import type { SessionStatus } from "./types";

export type Tone = "neutral" | "gold" | "good" | "warn" | "alert" | "bad" | "info";

export const STATUS_META: Record<SessionStatus, { label: string; tone: Tone; live?: boolean }> = {
  waiting_vr: { label: "Waiting for VR connection", tone: "gold", live: true },
  vr_connected: { label: "VR connected", tone: "info", live: true },
  in_progress: { label: "Training in progress", tone: "good", live: true },
  evaluating: { label: "Evaluating performance", tone: "gold", live: true },
  completed: { label: "Assessment completed", tone: "neutral" },
  connection_lost: { label: "Connection lost", tone: "alert" },
  evaluation_failed: { label: "Evaluation failed", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export const LANGUAGE_NAMES: Record<string, string> = { en: "English", si: "Sinhala", ta: "Tamil" };

export function scoreTone(score: number | null | undefined): Tone {
  if (score == null) return "neutral";
  if (score >= 80) return "good";
  if (score >= 70) return "warn";
  if (score >= 50) return "alert";
  return "bad";
}

export const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-ink-2", gold: "text-gold-strong", good: "text-good", warn: "text-warn", alert: "text-alert", bad: "text-bad", info: "text-info",
};
export const TONE_BG: Record<Tone, string> = {
  neutral: "bg-subtle", gold: "bg-gold-soft", good: "bg-good-soft", warn: "bg-warn-soft", alert: "bg-alert-soft", bad: "bg-bad-soft", info: "bg-info-soft",
};
export const TONE_BAR: Record<Tone, string> = {
  neutral: "bg-faint", gold: "bg-gold", good: "bg-good", warn: "bg-warn", alert: "bg-alert", bad: "bg-bad", info: "bg-info",
};
export const TONE_HEX: Record<Tone, string> = {
  neutral: "#a39e93", gold: "#a6822e", good: "#2e7a4e", warn: "#a26d14", alert: "#bb5a1e", bad: "#b2362e", info: "#3d5f8a",
};

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export const fmtDate = (d: string | Date | null | undefined) => (d ? dateFmt.format(new Date(d)) : "—");
export const fmtDateTime = (d: string | Date | null | undefined) => (d ? dateTimeFmt.format(new Date(d)) : "—");
export const fmtTime = (d: string | Date | null | undefined) => (d ? timeFmt.format(new Date(d)) : "");

export function fmtDuration(sec: number | null | undefined) {
  if (sec == null) return "—";
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return m ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

export function fmtElapsed(fromIso: string | null, now: number) {
  if (!fromIso) return "00:00";
  const sec = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 1000));
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function fmtScore(n: number | null | undefined) {
  if (n == null) return "—";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase()).join("");
}

export function cap(s: string | null | undefined) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}
