"use client";

import clsx from "clsx";
import Link from "next/link";
import { useState } from "react";
import { Check, Headset, RotateCcw, Square, X } from "lucide-react";
import { api } from "@/lib/api";
import { useLive, useNow } from "@/lib/live";
import { LANGUAGE_NAMES, STATUS_META, fmtElapsed, fmtDuration } from "@/lib/format";
import type { SessionStatus, SessionSummary } from "@/lib/types";
import { Avatar, Button, Card, ErrorNote, StatusBadge } from "./ui";

const STEPS: { key: SessionStatus; label: string }[] = [
  { key: "waiting_vr", label: "Waiting for VR" },
  { key: "vr_connected", label: "VR connected" },
  { key: "in_progress", label: "In progress" },
  { key: "evaluating", label: "Evaluating" },
  { key: "completed", label: "Completed" },
];
const ORDER: Record<string, number> = { waiting_vr: 0, vr_connected: 1, in_progress: 2, connection_lost: 2, evaluating: 3, evaluation_failed: 3, completed: 4 };

export function Stepper({ status }: { status: SessionStatus }) {
  const at = ORDER[status] ?? 0;
  const problem = status === "connection_lost" || status === "evaluation_failed";
  return (
    <ol className="flex items-center gap-0">
      {STEPS.map((s, i) => {
        const done = i < at || status === "completed";
        const current = i === at && status !== "completed";
        return (
          <li key={s.key} className="flex flex-1 items-center last:flex-none">
            <div className="flex items-center gap-2">
              <span className={clsx("flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-semibold",
                done ? "border-gold bg-gold text-white" :
                current ? (problem ? "border-bad bg-bad-soft text-bad" : "border-gold bg-gold-soft text-gold-strong") : "border-line-strong bg-surface text-faint")}>
                {done ? <Check size={11} strokeWidth={3} /> : current && problem ? "!" : i + 1}
              </span>
              <span className={clsx("whitespace-nowrap text-[12px]", done || current ? "text-ink" : "text-faint", current && "font-medium")}>
                {current && problem ? STATUS_META[status].label : s.label}
              </span>
            </div>
            {i < STEPS.length - 1 && <span className={clsx("mx-3 h-px flex-1", i < at ? "bg-gold" : "bg-line")} />}
          </li>
        );
      })}
    </ol>
  );
}

export function SessionActions({ s, compact }: { s: SessionSummary; compact?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function act(path: string, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(path);
    setError(null);
    try { await api(`/api/sessions/${s.id}/${path}`, { method: "POST" }); } catch (e) { setError((e as Error).message); }
    setBusy(null);
  }
  const size = compact ? "sm" : "md";
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        {s.status === "in_progress" && (
          <Button size={size} variant="primary" disabled={!!busy} onClick={() => act("complete", "End the conversation now and generate the assessment?")}>
            <Square size={13} /> End &amp; evaluate
          </Button>
        )}
        {s.status === "connection_lost" && (
          <>
            <Button size={size} disabled={!!busy} onClick={() => act("reopen")}><Headset size={14} /> Reconnect VR</Button>
            <Button size={size} variant="primary" disabled={!!busy || s.turnCount === 0} onClick={() => act("complete", "Evaluate the conversation captured so far? It will be flagged as partial.")}>
              Evaluate partial
            </Button>
          </>
        )}
        {s.status === "evaluation_failed" && (
          <Button size={size} variant="primary" disabled={!!busy} onClick={() => act("retry-evaluation")}><RotateCcw size={13} /> Retry evaluation</Button>
        )}
        {["waiting_vr", "vr_connected", "in_progress", "connection_lost"].includes(s.status) && (
          <Button size={size} variant="ghost" disabled={!!busy} onClick={() => act("cancel", "Cancel this training session? The conversation will not be assessed.")}>
            <X size={14} /> Cancel
          </Button>
        )}
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

export function LiveSessionPanel({ s, showLink = true }: { s: SessionSummary; showLink?: boolean }) {
  const { devices, state } = useLive();
  const running = ["vr_connected", "in_progress"].includes(s.status);
  const now = useNow(running || s.status === "waiting_vr" || s.status === "evaluating");
  const device = devices.find(d => d.deviceId === s.vrDeviceId);
  const vrOnline = s.voiceConnected || (device && device.online);
  const elapsedFrom = s.conversationStartedAt || (s.status === "waiting_vr" ? s.createdAt : s.vrClaimedAt);

  return (
    <Card className="fade-in overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={s.employee.fullName} size={38} />
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="truncate text-[15px] font-semibold">{s.employee.fullName}</span>
              <StatusBadge status={s.status} />
            </div>
            <div className="mt-0.5 truncate text-[12.5px] text-muted">
              {s.scenarioTitle} · {LANGUAGE_NAMES[s.language]}{s.employee.branch ? ` · ${s.employee.branch}` : ""}
            </div>
          </div>
        </div>
        <SessionActions s={s} />
      </div>
      <div className="grid gap-6 px-5 py-4 md:grid-cols-[1fr_auto]">
        <div className="min-w-0 space-y-3">
          <Stepper status={s.status} />
          {s.statusDetail && <p className="text-[12.5px] text-muted">{s.statusDetail}</p>}
          {s.status === "waiting_vr" && (
            <p className="text-[12.5px] text-ink-2">Put on the headset and start the training app. It will pick up this session automatically.</p>
          )}
        </div>
        <dl className="grid grid-cols-3 gap-6 text-[12px] md:min-w-[330px]">
          <div>
            <dt className="text-muted">{s.status === "waiting_vr" ? "Waiting" : running ? "Elapsed" : "Duration"}</dt>
            <dd className="num mt-1 text-[18px] font-semibold tracking-tight">
              {running || s.status === "waiting_vr" ? fmtElapsed(elapsedFrom, now) : fmtDuration(s.durationSec)}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Turns</dt>
            <dd className="num mt-1 text-[18px] font-semibold tracking-tight">{s.turnCount}</dd>
          </div>
          <div>
            <dt className="text-muted">Connection</dt>
            <dd className="mt-1.5 flex items-center gap-1.5 text-[12.5px] font-medium">
              <span className={clsx("h-2 w-2 rounded-full", state !== "live" ? "bg-warn" : vrOnline ? "bg-good" : s.status === "connection_lost" ? "bg-bad" : "bg-faint")} />
              {state !== "live" ? "Dashboard reconnecting" : vrOnline ? (s.voiceConnected ? "Voice live" : "Headset online") : s.status === "connection_lost" ? "Lost" : "Headset offline"}
            </dd>
          </div>
        </dl>
      </div>
      {showLink && (
        <div className="border-t border-line bg-subtle px-5 py-2.5 text-right">
          <Link href={`/sessions/${s.id}`} className="text-[12.5px] font-medium text-gold-strong hover:underline">Open session →</Link>
        </div>
      )}
    </Card>
  );
}
