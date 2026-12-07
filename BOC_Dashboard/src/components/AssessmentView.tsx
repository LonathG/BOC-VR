"use client";

import clsx from "clsx";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Info, ShieldAlert, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment, Point, SessionDetail } from "@/lib/types";
import { fmtDateTime, fmtScore, scoreTone, TONE_TEXT } from "@/lib/format";
import { Badge, Button, Card, CardHeader, ErrorNote, ScoreBar, Textarea } from "./ui";

function TurnLinks({ turns, onTurn }: { turns: number[]; onTurn: (n: number) => void }) {
  if (!turns.length) return null;
  return (
    <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">
      {turns.map(t => (
        <button key={t} onClick={() => onTurn(t)} className="num rounded-[4px] border border-line px-1 text-[10.5px] text-muted hover:border-gold hover:text-gold-strong">#{t}</button>
      ))}
    </span>
  );
}

function PointList({ title, items, tone, onTurn, empty }: { title: string; items: Point[] | null; tone: "good" | "alert" | "gold"; onTurn: (n: number) => void; empty: string }) {
  const dot = tone === "good" ? "bg-good" : tone === "alert" ? "bg-alert" : "bg-gold";
  return (
    <Card>
      <CardHeader title={title} />
      <ul className="space-y-2.5 px-5 pb-5">
        {(items || []).length === 0 && <li className="text-[12.5px] text-muted">{empty}</li>}
        {(items || []).map((p, i) => (
          <li key={i} className="flex gap-2.5 text-[13px] leading-relaxed text-ink-2">
            <span className={clsx("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", dot)} />
            <span>{p.text}<TurnLinks turns={p.turns} onTurn={onTurn} /></span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ReviewPanel({ detail, onChanged }: { detail: SessionDetail; onChanged: () => void }) {
  const a = detail.assessment!;
  const [notes, setNotes] = useState(a.reviewNotes || "");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/sessions/${detail.session.id}/review`, { method: "POST", body: { notes } });
      setOpen(false);
      onChanged();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  return (
    <div className="rounded-[8px] border border-line bg-subtle px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-[12.5px]">
          {a.reviewedAt ? <ShieldCheck size={15} className="mt-0.5 text-good" /> : <Info size={15} className="mt-0.5 text-muted" />}
          <div>
            <div className="font-medium text-ink">{a.reviewedAt ? `Reviewed by a trainer on ${fmtDateTime(a.reviewedAt)}` : "AI-generated coaching guidance"}</div>
            <div className="text-muted">{a.reviewedAt ? (a.reviewNotes || "No reviewer notes.") : "Not an employment decision. A trainer should review it before any consequential use."}</div>
          </div>
        </div>
        {!open && <Button size="sm" onClick={() => setOpen(true)}>{a.reviewedAt ? "Edit review" : "Mark as reviewed"}</Button>}
      </div>
      {open && (
        <div className="mt-3 space-y-2">
          <Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Reviewer notes (optional): agreement, corrections, follow-up actions" maxLength={4000} />
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" variant="primary" disabled={busy} onClick={save}>Save review</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function AssessmentView({ detail, onTurn, onChanged }: { detail: SessionDetail; onTurn: (n: number) => void; onChanged: () => void }) {
  const a = detail.assessment as Assessment;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const tone = scoreTone(a.overallScore);
  const crit = a.criticalViolations || [];
  const reasons = a.humanReviewReasons || [];

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="grid gap-6 px-6 py-6 md:grid-cols-[220px_1fr]">
          <div className="md:border-r md:border-line md:pr-6">
            <div className="text-[12px] text-muted">Overall score</div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className={clsx("num text-[56px] font-semibold leading-none tracking-[-0.03em]", TONE_TEXT[tone])}>{fmtScore(a.overallScore)}</span>
              <span className="text-[14px] text-muted">/ 100</span>
            </div>
            <div className="mt-3"><Badge tone={tone} className="text-[12px]">{a.classification}</Badge></div>
            <div className="mt-4"><ScoreBar value={a.overallScore} height={5} /></div>
            <div className="mt-3 text-[11.5px] leading-snug text-faint">
              Weighted across {a.criteria?.length} criteria · rubric {a.rubricVersion}{a.rubricSnapshot?.status === "provisional" ? " (provisional)" : ""}
            </div>
          </div>
          <div className="min-w-0 space-y-4">
            <div>
              <div className="text-[12px] text-muted">Summary</div>
              <p className="mt-1.5 text-[14px] leading-relaxed text-ink">{a.summary}</p>
            </div>
            <ReviewPanel detail={detail} onChanged={onChanged} />
          </div>
        </div>
      </Card>

      {crit.length > 0 && (
        <Card className="border-bad/30">
          <CardHeader title={<span className="flex items-center gap-2 text-bad"><ShieldAlert size={15} /> Critical compliance warnings</span>}
            subtitle="Reported separately from the score. Confirm against the conversation before acting." />
          <ul className="space-y-2 px-5 pb-5">
            {crit.map((c, i) => (
              <li key={i} className="rounded-[8px] border border-bad/20 bg-bad-soft/60 px-3.5 py-2.5 text-[13px]">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="bad" className="capitalize">{c.severity}</Badge>
                  <span className="font-medium capitalize text-ink">{c.category}</span>
                  <TurnLinks turns={[c.turn]} onTurn={onTurn} />
                </div>
                <p className="mt-1.5 text-ink-2">{c.description}</p>
                <p className="mt-1 text-[12.5px] italic text-muted">&ldquo;{c.quote}&rdquo;</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {reasons.length > 0 && !a.reviewedAt && (
        <div className="flex gap-3 rounded-[10px] border border-warn/25 bg-warn-soft px-4 py-3 text-[12.5px]">
          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" />
          <div>
            <div className="font-medium text-ink">Flagged for human review</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-2">{reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
          </div>
        </div>
      )}

      <Card>
        <CardHeader title="Competency scores" subtitle="Each criterion is scored 0–100 with evidence from the conversation. Select a row for the rationale." />
        <div className="border-t border-line">
          {(a.criteria || []).map(c => {
            const open = openKey === c.key;
            return (
              <div key={c.key} className="border-b border-line last:border-b-0">
                <button onClick={() => setOpenKey(open ? null : c.key)} className="grid w-full grid-cols-[minmax(0,1fr)_56px_minmax(120px,220px)_44px_20px] items-center gap-4 px-5 py-3 text-left hover:bg-subtle">
                  <span className="truncate text-[13px] font-medium text-ink">{c.label}</span>
                  <span className="num text-right text-[11.5px] text-muted">{fmtScore(c.normalizedWeight)}%</span>
                  <ScoreBar value={c.score} />
                  <span className={clsx("num text-right text-[14px] font-semibold", TONE_TEXT[scoreTone(c.score)])}>{c.score}</span>
                  <ChevronDown size={14} className={clsx("text-faint transition-transform", open && "rotate-180")} />
                </button>
                {open && (
                  <div className="fade-in space-y-2.5 bg-subtle/60 px-5 pb-4 pt-1">
                    <p className="text-[13px] leading-relaxed text-ink-2">{c.rationale}</p>
                    {c.evidence.length > 0 ? (
                      <ul className="space-y-1.5">
                        {c.evidence.map((e, i) => (
                          <li key={i} className="flex items-start gap-2 text-[12.5px]">
                            {e.kind === "positive" ? <CheckCircle2 size={13} className="mt-0.5 text-good" /> : e.kind === "negative" ? <AlertTriangle size={13} className="mt-0.5 text-alert" /> : <Info size={13} className="mt-0.5 text-muted" />}
                            <span className="italic text-ink-2">&ldquo;{e.quote}&rdquo;</span>
                            <TurnLinks turns={[e.turn]} onTurn={onTurn} />
                          </li>
                        ))}
                      </ul>
                    ) : <p className="text-[12px] text-muted">No direct quote: the behaviour was not observed in the conversation.</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {(a.rubricSnapshot?.excluded?.length || 0) > 0 && (
          <div className="border-t border-line px-5 py-2.5 text-[11.5px] text-muted">Not applicable to this scenario (weights normalised): {a.rubricSnapshot!.excluded.join(", ")}</div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <PointList title="Key strengths" items={a.strengths} tone="good" onTurn={onTurn} empty="No specific strengths were identified." />
        <PointList title="Areas requiring improvement" items={a.improvements} tone="alert" onTurn={onTurn} empty="No improvement areas were identified." />
        <PointList title="Missed opportunities" items={a.missedOpportunities} tone="gold" onTurn={onTurn} empty="No missed opportunities were identified." />
      </div>

      {(a.alternativeResponses || []).length > 0 && (
        <Card>
          <CardHeader title="Recommended alternative responses" subtitle="What a skilled employee could have said at these points." />
          <div className="divide-y divide-line border-t border-line">
            {a.alternativeResponses!.map((r, i) => (
              <div key={i} className="grid gap-4 px-5 py-4 md:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center text-[11.5px] font-medium uppercase tracking-[0.05em] text-muted">Trainee said <TurnLinks turns={[r.turn]} onTurn={onTurn} /></div>
                  <p lang={detail.session.language} className="text-[13px] text-ink-2">&ldquo;{r.original}&rdquo;</p>
                </div>
                <div className="md:border-l md:border-line md:pl-4">
                  <div className="mb-1 text-[11.5px] font-medium uppercase tracking-[0.05em] text-gold-strong">Better response</div>
                  <p className="text-[13px] text-ink">&ldquo;{r.suggested}&rdquo;</p>
                  <p className="mt-1.5 text-[12px] text-muted">{r.reason}</p>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {a.coaching && (
        <Card>
          <CardHeader title="Personalised coaching feedback" />
          <p className="whitespace-pre-wrap px-5 pb-5 text-[13.5px] leading-relaxed text-ink-2">{a.coaching}</p>
        </Card>
      )}

      <p className="px-1 text-[11.5px] text-faint">
        Generated by {a.model} on {fmtDateTime(a.updatedAt)}{a.latencyMs ? ` in ${Math.round(a.latencyMs / 1000)} s` : ""}.
        {(a.validationNotes?.length || 0) > 0 && ` ${a.validationNotes!.length} AI evidence item(s) were discarded because they did not match the transcript.`}
        {" "}Transcript quality: {a.transcriptQuality?.traineeTurns} trainee turns, {a.transcriptQuality?.traineeWords} words{a.transcriptQuality?.sufficient === false ? " (insufficient)" : ""}.
      </p>
    </div>
  );
}
