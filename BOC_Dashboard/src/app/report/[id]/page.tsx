"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Printer } from "lucide-react";
import { useApi } from "@/lib/api";
import type { SessionDetail } from "@/lib/types";
import { LANGUAGE_NAMES, fmtDate, fmtTime, fmtDateTime, fmtDuration, fmtScore, scoreTone, TONE_BAR, TONE_TEXT } from "@/lib/format";

const H = ({ children }: { children: React.ReactNode }) => <h2 className="mb-2 mt-6 border-b border-line pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-gold-strong">{children}</h2>;

// Print-optimised assessment report. "Export PDF" opens this page and the browser's Save as PDF
// (keeps Sinhala/Tamil text shaped correctly, which server-side PDF libraries often do not).
export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useApi<SessionDetail>(`/api/sessions/${id}`);
  const [withTranscript, setWithTranscript] = useState(true);

  useEffect(() => {
    if (data?.assessment?.status === "completed") {
      document.title = `Assessment - ${data.session.employee.fullName} - ${new Date(data.session.createdAt).toISOString().slice(0, 10)}`;
      const t = setTimeout(() => window.print(), 600);
      return () => clearTimeout(t);
    }
  }, [data]);

  if (error) return <div className="p-10 text-bad">{error}</div>;
  if (!data) return <div className="p-10 text-muted">Preparing report…</div>;
  const { session: s, assessment: a } = data;
  if (!a || a.status !== "completed") return <div className="p-10 text-muted">This session has no completed assessment.</div>;

  return (
    <div className="min-h-screen bg-[#ebe7df] py-8 print:bg-white print:py-0">
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] items-center justify-between">
        <label className="flex items-center gap-2 text-[13px] text-ink-2"><input type="checkbox" checked={withTranscript} onChange={e => setWithTranscript(e.target.checked)} className="accent-[#a6822e]" /> Include conversation transcript</label>
        <button onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-[7px] bg-ink px-3.5 text-[13px] font-medium text-white"><Printer size={14} /> Save as PDF</button>
      </div>
      <article className="mx-auto max-w-[210mm] bg-white px-[14mm] py-[12mm] text-[11.5px] leading-relaxed text-ink shadow-[var(--shadow-pop)] print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between border-b-2 border-gold pb-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-gold-strong">BOC VR Training · Employee Assessment Report</div>
            <h1 className="mt-1 text-[22px] font-semibold tracking-[-0.015em]">{s.employee.fullName}</h1>
            <div className="text-[11px] text-muted">{[s.employee.employeeCode && `ID ${s.employee.employeeCode}`, s.employee.branch, s.employee.designation].filter(Boolean).join(" · ") || "—"}</div>
          </div>
          <div className="text-right">
            <div className={`num text-[40px] font-semibold leading-none ${TONE_TEXT[scoreTone(a.overallScore)]}`}>{fmtScore(a.overallScore)}</div>
            <div className="text-[10.5px] text-muted">out of 100</div>
            <div className="mt-1 text-[12px] font-semibold">{a.classification}</div>
          </div>
        </header>

        <table className="mt-3 w-full text-[11px]">
          <tbody>
            <tr><td className="w-[22%] py-0.5 text-muted">Scenario</td><td>{s.scenarioTitle}</td><td className="w-[18%] text-muted">Session date</td><td>{fmtDate(s.createdAt)}, {fmtTime(s.createdAt).slice(0, 5)}</td></tr>
            <tr><td className="py-0.5 text-muted">Language</td><td>{LANGUAGE_NAMES[s.language]}</td><td className="text-muted">Duration</td><td>{fmtDuration(s.durationSec)}</td></tr>
            <tr><td className="py-0.5 text-muted">Trainer</td><td>{s.createdBy?.name || "—"}</td><td className="text-muted">Rubric</td><td>{a.rubricVersion}{a.rubricSnapshot?.status === "provisional" ? " (provisional)" : ""}</td></tr>
            <tr><td className="py-0.5 text-muted">Human review</td><td colSpan={3}>{a.reviewedAt ? `Reviewed ${fmtDateTime(a.reviewedAt)}${a.reviewNotes ? ` — ${a.reviewNotes}` : ""}` : a.needsHumanReview ? `Required: ${(a.humanReviewReasons || []).join("; ")}` : "Not yet reviewed"}</td></tr>
          </tbody>
        </table>

        <H>Summary</H>
        <p>{a.summary}</p>

        {(a.criticalViolations || []).length > 0 && (
          <div className="avoid-break">
            <H>Critical compliance warnings</H>
            {a.criticalViolations!.map((c, i) => (
              <p key={i} className="mb-1.5 border-l-2 border-bad pl-2"><b className="capitalize">{c.severity} · {c.category} (turn {c.turn}):</b> {c.description} <i className="text-muted">&ldquo;{c.quote}&rdquo;</i></p>
            ))}
          </div>
        )}

        <H>Competency scores</H>
        <table className="w-full">
          <thead><tr className="text-left text-[10px] uppercase tracking-[0.05em] text-muted"><th className="py-1 font-medium">Criterion</th><th className="w-[12%] text-right font-medium">Weight</th><th className="w-[30%] px-3 font-medium" /><th className="w-[8%] text-right font-medium">Score</th></tr></thead>
          <tbody>
            {(a.criteria || []).map(c => (
              <tr key={c.key} className="avoid-break border-t border-line align-top">
                <td className="py-1.5 pr-2"><div className="font-medium">{c.label}</div><div className="text-[10.5px] text-muted">{c.rationale}</div></td>
                <td className="num py-1.5 text-right text-muted">{fmtScore(c.normalizedWeight)}%</td>
                <td className="px-3 py-2.5"><div className="h-[5px] rounded-full bg-[#efebe3]"><div className={`h-full rounded-full ${TONE_BAR[scoreTone(c.score)]}`} style={{ width: `${c.score}%` }} /></div></td>
                <td className={`num py-1.5 text-right font-semibold ${TONE_TEXT[scoreTone(c.score)]}`}>{c.score}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="grid grid-cols-3 gap-5">
          {([["Key strengths", a.strengths], ["Areas requiring improvement", a.improvements], ["Missed opportunities", a.missedOpportunities]] as const).map(([t, list]) => (
            <div key={t} className="avoid-break">
              <H>{t}</H>
              <ul className="list-disc space-y-1 pl-4">{(list || []).map((p, i) => <li key={i}>{p.text}{p.turns.length ? <span className="text-muted"> (turn {p.turns.join(", ")})</span> : null}</li>)}</ul>
              {(list || []).length === 0 && <p className="text-muted">None identified.</p>}
            </div>
          ))}
        </div>

        {(a.alternativeResponses || []).length > 0 && (
          <>
            <H>Recommended alternative responses</H>
            {a.alternativeResponses!.map((r, i) => (
              <div key={i} className="avoid-break mb-2 grid grid-cols-2 gap-4 border-t border-line pt-1.5">
                <p><span className="text-muted">Turn {r.turn}, trainee said:</span> <span lang={s.language}>&ldquo;{r.original}&rdquo;</span></p>
                <p><span className="font-medium text-gold-strong">Better:</span> &ldquo;{r.suggested}&rdquo; <span className="text-muted">— {r.reason}</span></p>
              </div>
            ))}
          </>
        )}

        <div className="avoid-break">
          <H>Personalised coaching feedback</H>
          <p className="whitespace-pre-wrap">{a.coaching}</p>
        </div>

        {withTranscript && data.transcript.length > 0 && (
          <div className="print-break">
            <H>Conversation transcript</H>
            {data.transcript.map(t => (
              <p key={t.index} className="avoid-break mb-1 grid grid-cols-[26px_110px_1fr] gap-2">
                <span className="num text-faint">{t.index}</span>
                <b className={t.role === "trainee" ? "text-gold-strong" : "text-info"}>{t.role === "trainee" ? "Trainee" : "Customer (AI)"}</b>
                <span lang={s.language}>{t.text}</span>
              </p>
            ))}
          </div>
        )}

        <footer className="mt-6 border-t border-line pt-2 text-[9.5px] text-muted">
          AI-generated coaching guidance ({a.model}) based only on the recorded conversation and the scenario&apos;s documented procedure. Not an employment decision; subject to review by an authorised trainer.
          Training role-play with a simulated customer: no real customer data. Generated {fmtDateTime(new Date())}.
        </footer>
      </article>
    </div>
  );
}
