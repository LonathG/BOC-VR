"use client";

import { useState } from "react";
import { BookOpen, ChevronDown, ShieldAlert } from "lucide-react";
import clsx from "clsx";
import { useApi } from "@/lib/api";
import type { ScenarioInfo } from "@/lib/types";
import { cap, fmtScore, scoreTone, TONE_TEXT } from "@/lib/format";
import { Badge, ButtonLink, Card, EmptyState, ErrorNote, PageHeader, Skeleton } from "@/components/ui";

interface Scenario extends ScenarioInfo {
  rubric: { version: string; status: string; excluded: string[]; criteria: { key: string; label: string; normalizedWeight: number; guidance: string }[]; criticalRules: string[] };
  sessions: number;
  averageScore: number | null;
}

export default function ScenariosPage() {
  const { data, error } = useApi<{ scenarios: Scenario[] }>("/api/scenarios");
  const [open, setOpen] = useState<string | null>(null);

  return (
    <>
      <PageHeader eyebrow="Content" title="Training scenarios" description="Scenarios define the AI customer, the facts of the situation, the documented procedure and how the rubric applies. New scenarios are added as JSON files in BOC_Backend/scenarios without code changes." />
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data ? <Skeleton className="h-40" /> : data.scenarios.length === 0 ? <Card><EmptyState icon={<BookOpen size={18} />} title="No scenarios found" description="Add a scenario JSON file to BOC_Backend/scenarios." /></Card> : (
        <div className="space-y-3">
          {data.scenarios.map(s => {
            const isOpen = open === s.id || data.scenarios.length === 1;
            return (
              <Card key={s.id} className="overflow-hidden">
                <button onClick={() => setOpen(isOpen ? null : s.id)} className="flex w-full items-start justify-between gap-6 px-5 py-4 text-left hover:bg-subtle/60">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-semibold">{s.title}</span>
                      <Badge>{s.category}</Badge>
                      <Badge>{s.difficulty}</Badge>
                      {s.estimatedMinutes && <Badge>~{s.estimatedMinutes} min</Badge>}
                    </div>
                    <p className="mt-1.5 max-w-3xl text-[13px] text-muted">{s.summary}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-6 text-right">
                    <div><div className="text-[11.5px] text-muted">Sessions</div><div className="num text-[16px] font-semibold">{s.sessions}</div></div>
                    <div><div className="text-[11.5px] text-muted">Average</div><div className={clsx("num text-[16px] font-semibold", TONE_TEXT[scoreTone(s.averageScore)])}>{fmtScore(s.averageScore)}</div></div>
                    <ChevronDown size={16} className={clsx("text-faint transition-transform", isOpen && "rotate-180")} />
                  </div>
                </button>
                {isOpen && (
                  <div className="grid gap-6 border-t border-line px-5 py-5 lg:grid-cols-2">
                    <div className="space-y-5">
                      <section>
                        <h3 className="mb-2 text-[12px] font-medium uppercase tracking-[0.05em] text-muted">AI customer</h3>
                        <p className="text-[13px]">{s.customer.name}, {s.customer.age}, {s.customer.occupation}. Starts <b className="font-medium">{s.startingPersonality}</b>; temperament can be changed per session ({["calm", "confused", "impatient", "frustrated", "worried"].map(cap).join(", ")}).</p>
                      </section>
                      <section>
                        <h3 className="mb-2 text-[12px] font-medium uppercase tracking-[0.05em] text-muted">Situation facts</h3>
                        <ul className="space-y-1.5 text-[13px] text-ink-2">{s.facts.map((f, i) => <li key={i} className="flex gap-2"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-faint" />{f}</li>)}</ul>
                      </section>
                      <section>
                        <h3 className="mb-2 text-[12px] font-medium uppercase tracking-[0.05em] text-muted">Documented procedure (provisional)</h3>
                        <ol className="space-y-1.5 text-[13px] text-ink-2">{s.correctProcedure.map((p, i) => <li key={i} className="flex gap-2.5"><span className="num w-4 shrink-0 text-right text-faint">{i + 1}</span>{p}</li>)}</ol>
                      </section>
                    </div>
                    <div className="space-y-5">
                      <section>
                        <h3 className="mb-2 text-[12px] font-medium uppercase tracking-[0.05em] text-muted">Assessment weights for this scenario</h3>
                        <div className="overflow-hidden rounded-[8px] border border-line">
                          {s.rubric.criteria.map(c => (
                            <div key={c.key} className="border-b border-line px-3.5 py-2 last:border-b-0">
                              <div className="flex items-center justify-between text-[13px]"><span>{c.label}</span><span className="num text-muted">{fmtScore(c.normalizedWeight)}%</span></div>
                              {c.guidance && <p className="mt-0.5 text-[12px] text-muted">{c.guidance}</p>}
                            </div>
                          ))}
                        </div>
                        {s.rubric.excluded.length > 0 && <p className="mt-2 text-[12px] text-muted">Not applicable: {s.rubric.excluded.join(", ")} (remaining weights normalised).</p>}
                      </section>
                      {s.rubric.criticalRules.length > 0 && (
                        <section>
                          <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-[0.05em] text-bad"><ShieldAlert size={13} /> Critical rules (flagged separately)</h3>
                          <ul className="space-y-1.5 text-[13px] text-ink-2">{s.rubric.criticalRules.map((r, i) => <li key={i} className="flex gap-2"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-bad" />{r}</li>)}</ul>
                        </section>
                      )}
                      <ButtonLink href="/sessions/new" size="sm" variant="primary">Start a session with this scenario</ButtonLink>
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
