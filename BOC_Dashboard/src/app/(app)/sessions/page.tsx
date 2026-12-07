"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, ListChecks, Plus, Search } from "lucide-react";
import { useApi } from "@/lib/api";
import { useLive } from "@/lib/live";
import type { SessionSummary } from "@/lib/types";
import { LANGUAGE_NAMES, STATUS_META, fmtDateTime, fmtDuration, fmtScore, scoreTone, TONE_TEXT } from "@/lib/format";
import { Avatar, Badge, ButtonLink, Card, EmptyState, ErrorNote, Input, PageHeader, Select, Skeleton, StatusBadge, Td, Th, Button } from "@/components/ui";

interface Meta { scenarios: { id: string; title: string }[] }

export default function SessionsPage() {
  const router = useRouter();
  const { version } = useLive();
  const { data: meta } = useApi<Meta>("/api/meta");
  const { data: emp } = useApi<{ branches: string[] }>("/api/employees");
  const [f, setF] = useState({ q: "", status: "", scenarioId: "", branch: "", from: "", to: "" });
  const [page, setPage] = useState(0);
  const PAGE = 25;
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => v && p.set(k, v));
    return p.toString();
  }, [f]);
  const { data, error, loading } = useApi<{ total: number; sessions: SessionSummary[] }>(`/api/sessions?limit=${PAGE}&offset=${page * PAGE}&${qs}`, version);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setPage(0); setF({ ...f, [k]: e.target.value }); };
  const filtered = Object.values(f).some(Boolean);

  return (
    <>
      <PageHeader eyebrow="Training" title="Training sessions" description="Every VR training session with its status and assessment result."
        actions={<>
          <a href={`/api/export/sessions.csv?${qs}`} className="inline-flex h-9 items-center gap-1.5 rounded-[7px] border border-line-strong bg-surface px-3.5 text-[13px] font-medium hover:bg-subtle"><Download size={14} /> Export CSV</a>
          <ButtonLink href="/sessions/new" variant="primary"><Plus size={15} /> New session</ButtonLink>
        </>} />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
          <div className="relative min-w-[220px] flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
            <Input value={f.q} onChange={set("q")} placeholder="Search trainee name or employee ID" className="pl-8" />
          </div>
          <Select value={f.status} onChange={set("status")} className="w-[190px]">
            <option value="">All statuses</option>
            {Object.entries(STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
          <Select value={f.scenarioId} onChange={set("scenarioId")} className="w-[200px]">
            <option value="">All scenarios</option>
            {meta?.scenarios.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
          </Select>
          <Select value={f.branch} onChange={set("branch")} className="w-[160px]">
            <option value="">All branches</option>
            {emp?.branches.map(b => <option key={b} value={b}>{b}</option>)}
          </Select>
          <Input type="date" value={f.from} onChange={set("from")} className="w-[140px]" title="From" />
          <Input type="date" value={f.to} onChange={set("to")} className="w-[140px]" title="To" />
          {filtered && <Button size="sm" variant="ghost" onClick={() => setF({ q: "", status: "", scenarioId: "", branch: "", from: "", to: "" })}>Clear</Button>}
        </div>
        {error && <div className="p-5"><ErrorNote>{error}</ErrorNote></div>}
        {loading && !data ? <div className="space-y-2 p-5">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-11" />)}</div> :
          data && data.sessions.length === 0 ? (
            filtered ? <EmptyState icon={<Search size={18} />} title="No sessions match these filters" description="Try a wider date range or clear the filters." /> :
              <EmptyState icon={<ListChecks size={18} />} title="No training sessions yet" description="Sessions appear here once a trainer registers a trainee and starts training." action={<ButtonLink href="/sessions/new" variant="primary" size="sm"><Plus size={14} /> New session</ButtonLink>} />
          ) : data && (
            <>
              <table className="w-full">
                <thead>
                  <tr><Th>Trainee</Th><Th>Scenario</Th><Th>Language</Th><Th>Status</Th><Th className="text-right">Duration</Th><Th className="text-right">Score</Th><Th>Result</Th><Th className="text-right">Date</Th></tr>
                </thead>
                <tbody>
                  {data.sessions.map(s => (
                    <tr key={s.id} onClick={() => router.push(`/sessions/${s.id}`)} className="cursor-pointer transition-colors hover:bg-subtle">
                      <Td>
                        <span className="flex items-center gap-2.5">
                          <Avatar name={s.employee.fullName} size={26} />
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{s.employee.fullName}</span>
                            <span className="block truncate text-[11.5px] text-muted">{[s.employee.employeeCode, s.employee.branch].filter(Boolean).join(" · ") || "—"}</span>
                          </span>
                        </span>
                      </Td>
                      <Td className="max-w-[220px] truncate text-ink-2">{s.scenarioTitle}</Td>
                      <Td className="text-ink-2">{LANGUAGE_NAMES[s.language]}</Td>
                      <Td><StatusBadge status={s.status} /></Td>
                      <Td className="num text-right text-ink-2">{fmtDuration(s.durationSec)}</Td>
                      <Td className={`num text-right font-semibold ${TONE_TEXT[scoreTone(s.assessment?.overallScore)]}`}>{s.assessment?.overallScore != null ? fmtScore(s.assessment.overallScore) : "—"}</Td>
                      <Td>
                        <span className="flex flex-wrap gap-1">
                          {s.assessment?.classification && <Badge tone={scoreTone(s.assessment.overallScore)}>{s.assessment.classification}</Badge>}
                          {s.assessment?.criticalCount ? <Badge tone="bad">{s.assessment.criticalCount} critical</Badge> : null}
                          {s.assessment?.needsHumanReview && !s.assessment.reviewedAt ? <Badge tone="warn">Review</Badge> : null}
                        </span>
                      </Td>
                      <Td className="whitespace-nowrap text-right text-muted">{fmtDateTime(s.createdAt)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex items-center justify-between px-5 py-3 text-[12.5px] text-muted">
                <span>{data.total} session{data.total === 1 ? "" : "s"}</span>
                {data.total > PAGE && (
                  <span className="flex items-center gap-2">
                    <Button size="sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</Button>
                    <span className="num">{page + 1} / {Math.ceil(data.total / PAGE)}</span>
                    <Button size="sm" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(p => p + 1)}>Next</Button>
                  </span>
                )}
              </div>
            </>
          )}
      </Card>
    </>
  );
}
