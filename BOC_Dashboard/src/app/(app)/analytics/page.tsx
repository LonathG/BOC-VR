"use client";

import { useEffect, useMemo, useState } from "react";
import { BarChart3, Download, X } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { useLive } from "@/lib/live";
import { fmtScore, scoreTone, TONE_BAR, TONE_TEXT, type Tone } from "@/lib/format";
import { Card, CardHeader, EmptyState, ErrorNote, PageHeader, ScoreBar, Select, Skeleton, Stat } from "@/components/ui";
import { CompareChart, TrendChart } from "@/components/charts";
import { RANGES, rangeFrom, type Overview } from "@/components/analytics-types";

interface Meta { scenarios: { id: string; title: string }[] }
interface EmpRow { id: string; fullName: string; assessedCount: number }

const TONE_MAP: Record<string, Tone> = { green: "good", amber: "warn", orange: "alert", red: "bad" };

export default function AnalyticsPage() {
  const { version } = useLive();
  const { data: meta } = useApi<Meta>("/api/meta");
  const { data: emp } = useApi<{ employees: EmpRow[]; branches: string[] }>("/api/employees", version);
  const [range, setRange] = useState("90");
  const [branch, setBranch] = useState("");
  const [scenarioId, setScenarioId] = useState("");
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    const from = rangeFrom(range);
    if (from) p.set("from", from);
    if (branch) p.set("branch", branch);
    if (scenarioId) p.set("scenarioId", scenarioId);
    return p.toString();
  }, [range, branch, scenarioId]);
  const { data: ov, error } = useApi<Overview>(`/api/analytics/overview?${qs}`, version);

  // Employee comparison
  const [compare, setCompare] = useState<string[]>([]);
  const [series, setSeries] = useState<{ name: string; points: { date: string; score: number }[] }[]>([]);
  useEffect(() => {
    let cancel = false;
    Promise.all(compare.map(id => api<{ employee: { fullName: string }; trend: { date: string; score: number }[] }>(`/api/employees/${id}`)))
      .then(rs => { if (!cancel) setSeries(rs.map(r => ({ name: r.employee.fullName, points: r.trend }))); })
      .catch(() => {});
    return () => { cancel = true; };
  }, [compare, version]);
  const assessedEmployees = (emp?.employees || []).filter(e => e.assessedCount > 0);
  const maxClass = Math.max(1, ...(ov?.classifications.map(c => c.count) || [1]));
  const empty = ov && ov.kpis.sessionsAssessed === 0;

  return (
    <>
      <PageHeader eyebrow="Insights" title="Performance analytics" description="Computed from stored assessments. Filter by period, branch and scenario."
        actions={<a href={`/api/export/sessions.csv?${qs}`} className="inline-flex h-9 items-center gap-1.5 rounded-[7px] border border-line-strong bg-surface px-3.5 text-[13px] font-medium hover:bg-subtle"><Download size={14} /> Export CSV</a>} />

      <div className="mb-5 flex flex-wrap gap-2">
        <Select value={range} onChange={e => setRange(e.target.value)} className="w-[160px]">{RANGES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
        <Select value={branch} onChange={e => setBranch(e.target.value)} className="w-[180px]"><option value="">All branches</option>{emp?.branches.map(b => <option key={b} value={b}>{b}</option>)}</Select>
        <Select value={scenarioId} onChange={e => setScenarioId(e.target.value)} className="w-[230px]"><option value="">All scenarios</option>{meta?.scenarios.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</Select>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!ov ? <div className="grid grid-cols-4 gap-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[104px]" />)}</div> : empty ? (
        <Card><EmptyState icon={<BarChart3 size={18} />} title="No assessed sessions for these filters" description="Analytics are calculated from completed assessments. Widen the period or start a training session." /></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Average score" value={fmtScore(ov.kpis.averageScore)} delta={ov.previous && ov.previous.sessions && ov.kpis.averageScore != null && ov.previous.averageScore != null ? ov.kpis.averageScore - ov.previous.averageScore : null} deltaSuffix=" pts" sub="vs previous period" />
            <Stat label="Assessments" value={ov.kpis.sessionsAssessed} sub={`${ov.kpis.traineesAssessed} trainees`} />
            <Stat label="At or above Competent" value={ov.kpis.passRate != null ? `${fmtScore(ov.kpis.passRate)}%` : "—"} sub={`Score ≥ ${ov.kpis.passThreshold}`} />
            <Stat label="Critical warnings" value={ov.kpis.criticalWarnings} sub={`${ov.kpis.awaitingReview} awaiting human review`} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <Card>
              <CardHeader title="Score trend" subtitle="Average overall score per period" />
              <div className="px-3 pb-4"><TrendChart data={ov.trend} threshold={ov.kpis.passThreshold} height={260} /></div>
            </Card>
            <Card>
              <CardHeader title="Recurring weaknesses" subtitle="Competencies with the lowest averages" />
              <div className="space-y-3 px-5 pb-5">
                {ov.weaknesses.map((w, i) => (
                  <div key={w.key} className="rounded-[8px] border border-line px-3.5 py-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium"><span className="num mr-2 text-faint">{i + 1}</span>{w.label}</span>
                      <span className={`num text-[14px] font-semibold ${TONE_TEXT[scoreTone(w.average)]}`}>{fmtScore(w.average)}</span>
                    </div>
                    <div className="mt-2"><ScoreBar value={w.average} height={4} /></div>
                    <div className="mt-1.5 text-[12px] text-muted">Below Competent in {w.belowCompetent} of {w.assessed} assessments</div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <Card>
              <CardHeader title="Competency averages" subtitle="All rubric criteria" />
              <div className="border-t border-line">
                {ov.competencies.map(c => (
                  <div key={c.key} className="grid grid-cols-[minmax(0,1fr)_minmax(120px,260px)_44px_70px] items-center gap-4 border-b border-line px-5 py-2.5 last:border-b-0">
                    <span className="truncate text-[13px]">{c.label}</span>
                    <ScoreBar value={c.average} tone="gold" />
                    <span className={`num text-right text-[13px] font-semibold ${TONE_TEXT[scoreTone(c.average)]}`}>{c.average != null ? Math.round(c.average) : "—"}</span>
                    <span className="num text-right text-[11.5px] text-muted">n={c.assessed}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card>
              <CardHeader title="Performance classification" subtitle="Distribution of assessed sessions" />
              <div className="space-y-3 px-5 pb-5">
                {ov.classifications.map(c => (
                  <div key={c.label} className="grid grid-cols-[130px_1fr_28px] items-center gap-3 text-[12.5px]">
                    <span className="text-ink-2">{c.label}</span>
                    <div className="h-[6px] overflow-hidden rounded-full bg-[#efebe3]"><div className={`h-full rounded-full ${TONE_BAR[TONE_MAP[c.tone] || "neutral"]}`} style={{ width: `${(c.count / maxClass) * 100}%` }} /></div>
                    <span className="num text-right font-semibold">{c.count}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="By branch" />
              <div className="space-y-2.5 px-5 pb-5">
                {ov.branches.map(b => (
                  <div key={b.branch} className="grid grid-cols-[minmax(0,1fr)_minmax(100px,200px)_40px_36px] items-center gap-3 text-[12.5px]">
                    <span className="truncate">{b.branch}</span><ScoreBar value={b.average} tone="gold" /><span className={`num text-right font-semibold ${TONE_TEXT[scoreTone(b.average)]}`}>{fmtScore(b.average)}</span><span className="num text-right text-muted">{b.sessions}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card>
              <CardHeader title="By scenario" />
              <div className="space-y-2.5 px-5 pb-5">
                {ov.scenarios.map(s => (
                  <div key={s.scenarioId} className="grid grid-cols-[minmax(0,1fr)_minmax(100px,200px)_40px_36px] items-center gap-3 text-[12.5px]">
                    <span className="truncate">{s.title}</span><ScoreBar value={s.average} tone="gold" /><span className={`num text-right font-semibold ${TONE_TEXT[scoreTone(s.average)]}`}>{fmtScore(s.average)}</span><span className="num text-right text-muted">{s.sessions}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </>
      )}

      <Card className="mt-4">
        <CardHeader title="Compare employees over time" subtitle="Select up to four employees with assessed sessions" />
        <div className="px-5 pb-5">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {compare.map(id => {
              const e = assessedEmployees.find(x => x.id === id);
              return (
                <span key={id} className="inline-flex items-center gap-1.5 rounded-[6px] border border-line bg-subtle px-2 py-1 text-[12.5px]">
                  {e?.fullName || "…"}
                  <button onClick={() => setCompare(compare.filter(x => x !== id))} className="text-muted hover:text-ink"><X size={12} /></button>
                </span>
              );
            })}
            {compare.length < 4 && (
              <Select value="" onChange={e => e.target.value && setCompare([...compare, e.target.value])} className="w-[230px]">
                <option value="">Add employee…</option>
                {assessedEmployees.filter(e => !compare.includes(e.id)).map(e => <option key={e.id} value={e.id}>{e.fullName}</option>)}
              </Select>
            )}
          </div>
          {compare.length === 0 ? <EmptyState title="No employees selected" description="Pick employees above to plot their overall scores session by session." className="py-8" /> :
            <CompareChart series={series} />}
        </div>
      </Card>
    </>
  );
}
