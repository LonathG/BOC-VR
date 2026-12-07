"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ChevronLeft, ClipboardCheck, Plus, TrendingDown, TrendingUp } from "lucide-react";
import { useApi } from "@/lib/api";
import { useLive } from "@/lib/live";
import { LANGUAGE_NAMES, STATUS_META, fmtDate, fmtDuration, fmtScore, scoreTone, TONE_TEXT } from "@/lib/format";
import type { SessionStatus } from "@/lib/types";
import { Avatar, Badge, ButtonLink, Card, CardHeader, EmptyState, ErrorNote, ScoreBar, Skeleton, Stat, StatusBadge, Td, Th } from "@/components/ui";
import { CompareChart } from "@/components/charts";

interface Profile {
  employee: { id: string; fullName: string; employeeCode: string | null; branch: string | null; designation: string | null; createdAt: string };
  stats: { sessions: number; assessed: number; averageScore: number | null; bestScore: number | null; latestScore: number | null; criticalWarnings: number };
  trend: { date: string; score: number; sessionId: string; scenario: string }[];
  competencies: { key: string; label: string; average: number | null; assessed: number; belowCompetent: number }[];
  weaknesses: { key: string; label: string; average: number | null; belowCompetent: number; assessed: number }[];
  progress: { key: string; label: string; first: number | null; latest: number | null; change: number | null }[];
  sessions: { id: string; createdAt: string; scenarioTitle: string; language: string; status: SessionStatus; durationSec: number | null; overallScore: number | null; classification: string | null; needsHumanReview: boolean }[];
}

export default function EmployeePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { version } = useLive();
  const { data, error } = useApi<Profile>(`/api/employees/${id}`, version);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <div className="space-y-4"><Skeleton className="h-16" /><Skeleton className="h-28" /><Skeleton className="h-72" /></div>;
  const { employee: e, stats } = data;

  return (
    <>
      <Link href="/employees" className="mb-4 inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-ink"><ChevronLeft size={14} /> Employee records</Link>
      <header className="mb-7 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={e.fullName} size={48} />
          <div>
            <h1 className="text-[24px] font-semibold tracking-[-0.02em]">{e.fullName}</h1>
            <div className="mt-0.5 flex flex-wrap gap-x-4 text-[12.5px] text-muted">
              <span>{e.employeeCode ? `ID ${e.employeeCode}` : "No employee ID"}</span>
              {e.branch && <span>{e.branch}</span>}
              {e.designation && <span>{e.designation}</span>}
              <span>Registered {fmtDate(e.createdAt)}</span>
            </div>
          </div>
        </div>
        <ButtonLink href="/sessions/new" variant="primary"><Plus size={15} /> New session</ButtonLink>
      </header>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Sessions" value={stats.sessions} sub={`${stats.assessed} assessed`} />
        <Stat label="Average score" value={fmtScore(stats.averageScore)} sub="Across assessed sessions" />
        <Stat label="Latest score" value={fmtScore(stats.latestScore)} sub={stats.bestScore != null ? `Best ${fmtScore(stats.bestScore)}` : "—"} />
        <Stat label="Critical warnings" value={stats.criticalWarnings} sub={stats.criticalWarnings ? <span className="text-bad">Review flagged sessions</span> : "None recorded"} />
      </div>

      {stats.assessed === 0 ? (
        <Card className="mt-4"><EmptyState icon={<ClipboardCheck size={18} />} title="No assessed sessions yet" description="Performance history appears after this employee's first assessed VR session." /></Card>
      ) : (
        <>
          <div className="mt-4 grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <Card>
              <CardHeader title="Score history" subtitle="Overall score per assessed session" />
              <div className="px-3 pb-4"><CompareChart series={[{ name: "Overall score", points: data.trend }]} height={230} /></div>
            </Card>
            <Card>
              <CardHeader title="Recurring weaknesses" subtitle="Lowest-scoring competencies (average below 75)" />
              <div className="space-y-3 px-5 pb-5">
                {data.weaknesses.length === 0 ? <p className="text-[12.5px] text-muted">No competency averages below 75.</p> : data.weaknesses.map(w => (
                  <div key={w.key} className="rounded-[8px] border border-line px-3.5 py-2.5">
                    <div className="flex items-center justify-between text-[13px]"><span className="font-medium">{w.label}</span><span className={`num font-semibold ${TONE_TEXT[scoreTone(w.average)]}`}>{fmtScore(w.average)}</span></div>
                    <div className="mt-0.5 text-[12px] text-muted">Below Competent in {w.belowCompetent} of {w.assessed} session{w.assessed === 1 ? "" : "s"}</div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card className="mt-4">
            <CardHeader title="Competency development" subtitle={stats.assessed > 1 ? "Average per criterion, and change from the first to the latest assessment" : "Average per criterion (change appears after a second assessment)"} />
            <div className="border-t border-line">
              {data.competencies.map(c => {
                const p = data.progress.find(x => x.key === c.key);
                return (
                  <div key={c.key} className="grid grid-cols-[minmax(0,1fr)_minmax(120px,240px)_44px_90px] items-center gap-4 border-b border-line px-5 py-2.5 last:border-b-0">
                    <span className="truncate text-[13px]">{c.label}</span>
                    <ScoreBar value={c.average} tone="gold" />
                    <span className={`num text-right text-[13px] font-semibold ${TONE_TEXT[scoreTone(c.average)]}`}>{c.average != null ? Math.round(c.average) : "—"}</span>
                    <span className="num flex items-center justify-end gap-1 text-[12px]">
                      {p?.change == null ? <span className="text-faint">—</span> : p.change > 0 ? <span className="flex items-center gap-1 text-good"><TrendingUp size={13} /> +{p.change}</span> :
                        p.change < 0 ? <span className="flex items-center gap-1 text-bad"><TrendingDown size={13} /> {p.change}</span> : <span className="text-muted">±0</span>}
                    </span>
                  </div>
                );
              })}
            </div>
          </Card>
        </>
      )}

      <Card className="mt-4 overflow-hidden">
        <CardHeader title="Training sessions" />
        {data.sessions.length === 0 ? <EmptyState title="No sessions" /> : (
          <table className="w-full">
            <thead><tr><Th>Date</Th><Th>Scenario</Th><Th>Language</Th><Th>Status</Th><Th className="text-right">Duration</Th><Th className="text-right">Score</Th><Th>Result</Th></tr></thead>
            <tbody>
              {data.sessions.map(s => (
                <tr key={s.id} onClick={() => router.push(`/sessions/${s.id}`)} className="cursor-pointer hover:bg-subtle">
                  <Td className="text-ink-2">{fmtDate(s.createdAt)}</Td>
                  <Td>{s.scenarioTitle}</Td>
                  <Td className="text-ink-2">{LANGUAGE_NAMES[s.language]}</Td>
                  <Td>{s.status === "completed" ? <span className="text-[12.5px] text-muted">{STATUS_META.completed.label}</span> : <StatusBadge status={s.status} />}</Td>
                  <Td className="num text-right text-ink-2">{fmtDuration(s.durationSec)}</Td>
                  <Td className={`num text-right font-semibold ${TONE_TEXT[scoreTone(s.overallScore)]}`}>{fmtScore(s.overallScore)}</Td>
                  <Td>{s.classification && <Badge tone={scoreTone(s.overallScore)}>{s.classification}</Badge>}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
