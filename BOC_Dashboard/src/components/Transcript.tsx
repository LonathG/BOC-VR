"use client";

import clsx from "clsx";
import { useEffect, useRef } from "react";
import { AlertTriangle, CheckCircle2, Lightbulb, MessageSquareQuote, ShieldAlert } from "lucide-react";
import type { Assessment, Turn } from "@/lib/types";
import { fmtTime } from "@/lib/format";

const FB = {
  positive: { icon: CheckCircle2, cls: "border-good/25 bg-good-soft text-good", label: "Good practice" },
  mistake: { icon: AlertTriangle, cls: "border-alert/25 bg-alert-soft text-alert", label: "Mistake" },
  compliance: { icon: ShieldAlert, cls: "border-bad/25 bg-bad-soft text-bad", label: "Compliance concern" },
  suggestion: { icon: Lightbulb, cls: "border-gold-line bg-gold-soft text-gold-strong", label: "Suggestion" },
} as const;

function offset(first: string | null, at: string | null) {
  if (!first || !at) return null;
  const s = Math.max(0, Math.round((new Date(at).getTime() - new Date(first).getTime()) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function Transcript({ turns, assessment, traineeName, language, focusTurn, live }: {
  turns: Turn[]; assessment?: Assessment | null; traineeName: string; language: string; focusTurn?: number | null; live?: boolean;
}) {
  const refs = useRef<Record<number, HTMLDivElement | null>>({});
  const end = useRef<HTMLDivElement | null>(null);
  const first = turns.find(t => t.at)?.at || null;

  useEffect(() => {
    if (focusTurn && refs.current[focusTurn]) refs.current[focusTurn]!.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusTurn]);
  useEffect(() => {
    if (live) end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [turns.length, live]);

  const feedback = new Map<number, NonNullable<Assessment["turnFeedback"]>>();
  for (const f of assessment?.turnFeedback || []) feedback.set(f.turn, [...(feedback.get(f.turn) || []), f]);
  const alternatives = new Map((assessment?.alternativeResponses || []).map(a => [a.turn, a]));
  const critical = new Map((assessment?.criticalViolations || []).map(c => [c.turn, c]));
  const cited = new Map<number, { label: string; kind: string }[]>();
  for (const c of assessment?.criteria || []) for (const e of c.evidence) cited.set(e.turn, [...(cited.get(e.turn) || []), { label: c.label, kind: e.kind }]);

  if (!turns.length) {
    return <div className="px-5 py-12 text-center text-[13px] text-muted">{live ? "Waiting for the conversation to start…" : "No conversation was captured for this session."}</div>;
  }

  return (
    <div className="divide-y divide-line">
      {turns.map((t, i) => {
        const n = t.index ?? i + 1;
        const trainee = t.role === "trainee";
        const prevSeg = i > 0 ? turns[i - 1].segment || 1 : t.segment || 1;
        return (
          <div key={n}>
            {i > 0 && (t.segment || 1) !== prevSeg && (
              <div className="bg-subtle px-5 py-1.5 text-center text-[11.5px] text-muted">Headset reconnected · conversation resumed</div>
            )}
            <div ref={el => { refs.current[n] = el; }} className={clsx("grid grid-cols-[64px_1fr] gap-4 px-5 py-3.5 transition-colors", focusTurn === n && "bg-gold-soft/40")}>
              <div className="pt-0.5 text-right">
                <div className="num text-[11.5px] text-faint">#{n}</div>
                {t.at && <div className="num text-[11px] text-faint" title={fmtTime(t.at)}>{offset(first, t.at)}</div>}
              </div>
              <div className="min-w-0">
                <div className="mb-1 flex items-center gap-2">
                  <span className={clsx("text-[11.5px] font-semibold uppercase tracking-[0.05em]", trainee ? "text-gold-strong" : "text-info")}>
                    {trainee ? traineeName : "Customer (AI)"}
                  </span>
                  {!trainee && t.emotion && <span className="text-[11px] text-faint">{t.emotion}</span>}
                  {t.interrupted && <span className="text-[11px] text-faint">· interrupted by trainee</span>}
                </div>
                <p lang={language} className={clsx("whitespace-pre-wrap text-[13.5px] leading-relaxed", trainee ? "text-ink" : "text-ink-2")}>
                  {t.interrupted && t.heard ? <>
                    <span>{t.heard.replace(/\s*—\s*$/, "")}</span>
                    <span className="text-faint line-through decoration-faint/50"> {t.text.slice(t.heard.replace(/\s*—\s*$/, "").length)}</span>
                  </> : t.text}
                </p>

                {(cited.get(n)?.length || 0) > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {cited.get(n)!.map((c, j) => (
                      <span key={j} className={clsx("rounded-[4px] border px-1.5 py-px text-[10.5px]",
                        c.kind === "positive" ? "border-good/25 text-good" : c.kind === "negative" ? "border-alert/30 text-alert" : "border-line-strong text-muted")}>
                        {c.kind === "positive" ? "+" : c.kind === "negative" ? "−" : "·"} {c.label}
                      </span>
                    ))}
                  </div>
                )}

                {critical.get(n) && (
                  <div className="mt-2.5 flex gap-2 rounded-[7px] border border-bad/25 bg-bad-soft px-3 py-2 text-[12.5px] text-bad">
                    <ShieldAlert size={14} className="mt-0.5 shrink-0" />
                    <span><b className="font-semibold capitalize">{critical.get(n)!.severity} {critical.get(n)!.category} issue:</b> {critical.get(n)!.description}</span>
                  </div>
                )}

                {(feedback.get(n) || []).map((f, j) => {
                  const m = FB[f.type];
                  const Icon = m.icon;
                  return (
                    <div key={j} className={clsx("mt-2.5 flex gap-2 rounded-[7px] border px-3 py-2 text-[12.5px]", m.cls)}>
                      <Icon size={14} className="mt-0.5 shrink-0" />
                      <span className="text-ink-2"><b className={clsx("font-semibold", m.cls.split(" ").pop())}>{m.label}:</b> {f.comment}</span>
                    </div>
                  );
                })}

                {alternatives.get(n) && (
                  <div className="mt-2.5 rounded-[7px] border border-line bg-subtle px-3 py-2.5 text-[12.5px]">
                    <div className="mb-1 flex items-center gap-1.5 font-semibold text-ink-2"><MessageSquareQuote size={13} className="text-gold" /> Recommended alternative</div>
                    <p className="text-ink">&ldquo;{alternatives.get(n)!.suggested}&rdquo;</p>
                    <p className="mt-1 text-muted">{alternatives.get(n)!.reason}</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
      {live && <div ref={end} className="flex items-center gap-2 px-5 py-3 text-[12px] text-muted"><span className="h-1.5 w-1.5 rounded-full bg-good pulse-dot" /> Live — new turns appear automatically</div>}
    </div>
  );
}
