"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ClipboardCheck, FileText, Plus, ShieldAlert } from "lucide-react";
import { useApi } from "@/lib/api";
import { useLive } from "@/lib/live";
import { useUser } from "@/lib/auth";
import type { SessionSummary } from "@/lib/types";
import { fmtDate, fmtScore, scoreTone, TONE_TEXT, LANGUAGE_NAMES } from "@/lib/format";
import { Avatar, Badge, ButtonLink, Card, CardHeader, EmptyState, PageHeader, ScoreBar, Select, Skeleton, Stat, StatusBadge, Td, Th, ErrorNote } from "@/components/ui";
import { TrendChart } from "@/components/charts";
import { LiveSessionPanel } from "@/components/LiveSessionPanel";
import { RANGES, rangeFrom, type Overview } from "@/components/analytics-types";

export default function OverviewPage() {
  const user = useUser();
  const router = useRouter();
  const { version, sessions: liveSessions } = useLive();
  const [range, setRange] = useState("30");
  const from = useMemo(() => rangeFrom(range), [range]);
  const { data: ov, error } = useApi<Overview>(`/api/analytics/overview${from ? `?from=${encodeURIComponent(from)}` : ""}`, version);
  const { data: recent } = useApi<{ sessions: SessionSummary[] }>("/api/sessions?limit=6", version);

  const active = Object.values(liveSessions)
    .filter(s => ["waiting_vr", "vr_connected", "in_progress", "evaluating", "connection_lost", "evaluation_failed"].includes(s.status))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const latest = recent?.sessions.find(s => s.assessment?.status === "completed");
  const k = ov?.kpis;
  const delta = (a: number | null | undefined, b: number | null | undefined) => (a != null && b != null && ov?.previous?.sessions ? a - b : null);

  return (
    <>
      <PageHeader
        eyebrow="Employee Training & Assessment"
        title="Overview"
        description={`Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, ${user.name.split(" ")[0]}. Trainee performance from assessed VR sessions.`}
        actions={
          <>
            <Select value={range} onChange={e => setRange(e.target.value)} className="w-[150px]">
              {RANGES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
            <ButtonLink href="/sessions/new" variant="primary"><Plus size={15} /> New session</ButtonLink>
          </>
        }
      />

      {error && <div className="mb-6"><ErrorNote>{error}</ErrorNote></div>}

      {active.length > 0 && (
        <div className="mb-6 space-y-3">
          <div className="text-[12px] font-medium uppercase tracking-[0.06em] text-muted">Live training</div>
          {active.slice(0, 3).map(s => <LiveSessionPanel key={s.id} s={s} />)}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {!k ? [0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[104px]" />) : (
          <>
            <Stat label="Trainees assessed" value={k.traineesAssessed} delta={delta(k.traineesAssessed, ov?.previous?.trainees)} sub={`${k.sessionsTotal} sessions in period`} />
            <Stat label="Average score" value={k.averageScore != null ? fmtScore(k.averageScore) : "—"} delta={delta(k.averageScore, ov?.previous?.averageScore)} deltaSuffix=" pts" sub="Weighted rubric score / 100" />
            <Stat label="Assessments completed" value={k.sessionsAssessed} delta={delta(k.sessionsAssessed, ov?.previous?.sessions)} sub={k.awaitingReview ? `${k.awaitingReview} awaiting human review` : "All reviewed or clear"} />
            <Stat label="At or above Competent" value={k.passRate != null ? `${fmtScore(k.passRate)}%` : "—"} sub={k.criticalWarnings ? <span className="text-bad">{k.criticalWarnings} critical compliance warning{k.criticalWarnings > 1 ? "s" : ""}</span> : `Score ≥ ${k.passThreshold}`} />
          </>
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.55fr_1fr]">
        <Card>
          <CardHeader title="Performance trend" subtitle="Average overall score of assessed sessions" />
          <div className="px-3 pb-4">
            {!ov ? <Skeleton className="mx-2 h-[240px]" /> : ov.trend.length ? <TrendChart data={ov.trend} threshold={ov.kpis.passThreshold} /> :
              <EmptyState icon={<ClipboardCheck size={18} />} title="No assessed sessions in this period" description="Scores appear here after a trainee completes a VR session and the assessment finishes." className="h-[240px]" />}
          </div>
        </Card>
        <Card>
          <CardHeader title="Competency breakdown" subtitle="Average score per rubric criterion" action={<Link href="/analytics" className="text-[12px] font-medium text-gold-strong hover:underline">Analytics</Link>} />
          <div className="space-y-3 px-5 pb-5">
            {!ov ? [0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-6" />) :
              ov.competencies.every(c => c.average == null) ? <EmptyState title="No competency data yet" className="py-10" /> :
              ov.competencies.map(c => (
                <div key={c.key} className="grid grid-cols-[1fr_96px_34px] items-center gap-3">
                  <span className="truncate text-[12.5px] text-ink-2" title={c.label}>{c.label}</span>
                  <ScoreBar value={c.average} tone="gold" />
                  <span className={`num text-right text-[12.5px] font-semibold ${TONE_TEXT[scoreTone(c.average)]}`}>{c.average != null ? Math.round(c.average) : "—"}</span>
                </div>
              ))}
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.55fr_1fr]">
        <Card className="overflow-hidden">
          <CardHeader title="Recent training sessions" action={<Link href="/sessions" className="inline-flex items-center gap-1 text-[12px] font-medium text-gold-strong hover:underline">View all <ArrowRight size={12} /></Link>} />
          {!recent ? <div className="space-y-2 px-5 pb-5">{[0, 1, 2].map(i => <Skeleton key={i} className="h-10" />)}</div> :
            recent.sessions.length === 0 ? (
              <EmptyState icon={<FileText size={18} />} title="No training sessions yet" description="Register a trainee and start their first VR session." action={<ButtonLink href="/sessions/new" variant="primary" size="sm"><Plus size={14} /> New session</ButtonLink>} />
            ) : (
              <table className="w-full">
                <thead><tr><Th>Trainee</Th><Th>Scenario</Th><Th>Score</Th><Th>Status</Th><Th className="text-right">Date</Th></tr></thead>
                <tbody>
                  {recent.sessions.map(s => (
                    <tr key={s.id} className="cursor-pointer transition-colors hover:bg-subtle" onClick={() => router.push(`/sessions/${s.id}`)}>
                      <Td><span className="flex items-center gap-2.5"><Avatar name={s.employee.fullName} size={26} /><span className="whitespace-nowrap font-medium">{s.employee.fullName}</span></span></Td>
                      <Td className="max-w-[220px] truncate text-ink-2">{s.scenarioTitle}</Td>
                      <Td><span className={`num font-semibold ${TONE_TEXT[scoreTone(s.assessment?.overallScore)]}`}>{s.assessment?.overallScore != null ? fmtScore(s.assessment.overallScore) : "—"}</span></Td>
                      <Td>{s.status === "completed" && s.assessment?.classification ? <Badge tone={scoreTone(s.assessment.overallScore)}>{s.assessment.classification}</Badge> : <StatusBadge status={s.status} />}</Td>
                      <Td className="whitespace-nowrap text-right text-muted">{fmtDate(s.createdAt)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </Card>

        <Card className="flex flex-col">
          <CardHeader title="Latest assessment" />
          {!recent ? <Skeleton className="mx-5 mb-5 h-40" /> : !latest ? (
            <EmptyState icon={<ClipboardCheck size={18} />} title="No assessments yet" description="The most recent completed assessment will appear here automatically." />
          ) : (
            <div className="flex flex-1 flex-col px-5 pb-5">
              <div className="flex items-start justify-between gap-3 border-t border-line pt-4">
                <div className="flex items-center gap-3">
                  <Avatar name={latest.employee.fullName} size={40} />
                  <div>
                    <div className="text-[14.5px] font-semibold">{latest.employee.fullName}</div>
                    <div className="text-[12px] text-muted">{latest.scenarioTitle} · {LANGUAGE_NAMES[latest.language]} · {fmtDate(latest.createdAt)}</div>
                  </div>
                </div>
                <div className="text-right">
                  <div className={`num text-[30px] font-semibold leading-none tracking-[-0.02em] ${TONE_TEXT[scoreTone(latest.assessment?.overallScore)]}`}>{fmtScore(latest.assessment?.overallScore)}</div>
                  <div className="mt-1 text-[11.5px] text-muted">/ 100</div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Badge tone={scoreTone(latest.assessment?.overallScore)}>{latest.assessment?.classification}</Badge>
                {latest.assessment?.criticalCount ? <Badge tone="bad"><ShieldAlert size={12} /> {latest.assessment.criticalCount} critical warning</Badge> : null}
                {latest.assessment?.needsHumanReview && !latest.assessment.reviewedAt ? <Badge tone="warn">Awaiting human review</Badge> : null}
                {latest.assessment?.reviewedAt ? <Badge tone="good">Reviewed</Badge> : null}
              </div>
              <div className="mt-auto flex gap-2 pt-5">
                <ButtonLink href={`/sessions/${latest.id}?tab=conversation`} size="sm" className="flex-1"><FileText size={14} /> Transcript</ButtonLink>
                <ButtonLink href={`/sessions/${latest.id}`} size="sm" variant="primary" className="flex-1">Full assessment</ButtonLink>
              </div>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
