"use client";

import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Headset, Play, UserCheck, X } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { useLive } from "@/lib/live";
import { LANGUAGE_NAMES, cap } from "@/lib/format";
import type { EmployeeRef, SessionSummary } from "@/lib/types";
import { Avatar, Button, Card, CardHeader, ErrorNote, Field, Input, PageHeader, Select, ButtonLink } from "@/components/ui";
import { LiveSessionPanel } from "@/components/LiveSessionPanel";

interface Meta { scenarios: { id: string; title: string; category: string; startingPersonality: string }[]; languages: Record<string, string> }
interface EmpRow extends EmployeeRef { sessionCount: number; averageScore: number | null }

const PERSONALITIES = ["calm", "confused", "impatient", "frustrated", "worried"];

export default function NewSessionPage() {
  const router = useRouter();
  const { sessions, devices } = useLive();
  const { data: meta } = useApi<Meta>("/api/meta");
  const [form, setForm] = useState({ fullName: "", employeeCode: "", branch: "", designation: "", scenarioId: "", language: "en", personality: "" });
  const [selected, setSelected] = useState<EmpRow | null>(null);
  const [matches, setMatches] = useState<EmpRow[]>([]);
  const [showMatches, setShowMatches] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const scenarioId = form.scenarioId || meta?.scenarios[0]?.id || "";
  const scenario = meta?.scenarios.find(s => s.id === scenarioId);
  const blocking = Object.values(sessions).find(s => ["waiting_vr", "vr_connected", "in_progress"].includes(s.status));
  const online = devices.filter(d => d.online);

  useEffect(() => {
    if (selected || form.fullName.trim().length < 2) return;
    const t = setTimeout(() => {
      api<{ employees: EmpRow[] }>(`/api/employees?q=${encodeURIComponent(form.fullName.trim())}`).then(r => setMatches(r.employees.slice(0, 5))).catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [form.fullName, selected]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  function pick(e: EmpRow) {
    setSelected(e);
    setForm({ ...form, fullName: e.fullName, employeeCode: e.employeeCode || "", branch: e.branch || "", designation: e.designation || "" });
    setShowMatches(false);
  }
  function clearPick() {
    setSelected(null);
    setForm({ ...form, fullName: "", employeeCode: "", branch: "", designation: "" });
  }

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        employeeId: selected?.id,
        fullName: form.fullName.trim(),
        employeeCode: form.employeeCode.trim() || undefined,
        branch: form.branch.trim() || undefined,
        designation: form.designation.trim() || undefined,
        scenarioId, language: form.language,
        personality: form.personality || undefined,
      };
      const r = await api<{ session: SessionSummary }>("/api/sessions", { method: "POST", body });
      router.push(`/sessions/${r.session.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const ready = form.fullName.trim().length >= 2 && !!scenarioId && !blocking;
  const personalityLabel = useMemo(() => scenario ? `Scenario default (${cap(scenario.startingPersonality)})` : "Scenario default", [scenario]);

  return (
    <>
      <PageHeader eyebrow="Training" title="New training session" description="Register the trainee, choose the scenario, then start. The VR headset picks up the session automatically." />

      {blocking && (
        <div className="mb-6 space-y-3">
          <ErrorNote>One training session is already active. Finish or cancel it before starting another.</ErrorNote>
          <LiveSessionPanel s={blocking} />
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <Card>
          <form onSubmit={start}>
            <CardHeader title="Trainee" subtitle="Search an existing employee record or register a new one." />
            <div className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
              <div className="relative sm:col-span-2">
                <Field label="Employee full name">
                  {selected ? (
                    <div className="flex h-9 items-center justify-between rounded-[7px] border border-gold-line bg-gold-soft/50 px-3">
                      <span className="flex items-center gap-2 text-[13px]"><UserCheck size={14} className="text-gold-strong" /> {selected.fullName}
                        <span className="text-muted">· existing record, {selected.sessionCount} previous session{selected.sessionCount === 1 ? "" : "s"}</span></span>
                      <button type="button" onClick={clearPick} className="text-muted hover:text-ink"><X size={14} /></button>
                    </div>
                  ) : (
                    <Input value={form.fullName} onChange={e => { set("fullName")(e); setShowMatches(true); }} onBlur={() => setTimeout(() => setShowMatches(false), 150)}
                      placeholder="e.g. Nimali Perera" required autoFocus autoComplete="off" maxLength={120} />
                  )}
                </Field>
                {showMatches && !selected && form.fullName.trim().length >= 2 && matches.length > 0 && (
                  <div className="absolute left-0 right-0 top-[64px] z-10 overflow-hidden rounded-[8px] border border-line bg-surface shadow-[var(--shadow-pop)]">
                    <div className="border-b border-line px-3 py-1.5 text-[11px] uppercase tracking-[0.05em] text-muted">Existing employees</div>
                    {matches.map(m => (
                      <button type="button" key={m.id} onMouseDown={() => pick(m)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-subtle">
                        <Avatar name={m.fullName} size={24} />
                        <span className="text-[13px] font-medium">{m.fullName}</span>
                        <span className="text-[12px] text-muted">{[m.employeeCode, m.branch].filter(Boolean).join(" · ")}</span>
                        <span className="ml-auto text-[12px] text-muted">{m.sessionCount} sessions</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <Field label="Employee ID" optional><Input value={form.employeeCode} onChange={set("employeeCode")} placeholder="e.g. EMP-10482" maxLength={40} disabled={!!selected?.employeeCode} /></Field>
              <Field label="Branch" optional><Input value={form.branch} onChange={set("branch")} placeholder="e.g. Kandy City" maxLength={80} /></Field>
              <Field label="Designation" optional><Input value={form.designation} onChange={set("designation")} placeholder="e.g. Customer Service Officer" maxLength={80} /></Field>
            </div>

            <div className="border-t border-line" />
            <CardHeader title="Training" subtitle="Scenario and conversation settings for the AI customer." />
            <div className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Field label="Training scenario">
                  <div className="grid gap-2">
                    {(meta?.scenarios || []).map(s => (
                      <label key={s.id} className={clsx("flex cursor-pointer items-center gap-3 rounded-[8px] border px-3.5 py-3 transition-colors",
                        scenarioId === s.id ? "border-gold bg-gold-soft/40" : "border-line hover:border-line-strong")}>
                        <input type="radio" name="scenario" className="accent-[#a6822e]" checked={scenarioId === s.id} onChange={() => setForm({ ...form, scenarioId: s.id })} />
                        <span>
                          <span className="block text-[13px] font-medium">{s.title}</span>
                          <span className="block text-[12px] text-muted">{s.category} · customer starts {s.startingPersonality}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </Field>
              </div>
              <Field label="Conversation language">
                <Select value={form.language} onChange={set("language")}>
                  {Object.entries(meta?.languages || LANGUAGE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              <Field label="Customer temperament" optional>
                <Select value={form.personality} onChange={set("personality")}>
                  <option value="">{personalityLabel}</option>
                  {PERSONALITIES.map(p => <option key={p} value={p}>{cap(p)}</option>)}
                </Select>
              </Field>
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-line bg-subtle px-5 py-3.5">
              <p className="text-[12px] text-muted">Use fictional customer data only. The AI assessment is coaching guidance and can be reviewed by a trainer.</p>
              <Button variant="primary" disabled={!ready || busy}><Play size={14} /> {busy ? "Starting…" : "Start training"}</Button>
            </div>
            {error && <div className="px-5 pb-4"><ErrorNote>{error}</ErrorNote></div>}
          </form>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader title="VR headset" />
            <div className="px-5 pb-5">
              {online.length ? online.map(d => (
                <div key={d.deviceId} className="flex items-center gap-3 rounded-[8px] border border-line px-3 py-2.5">
                  <Headset size={16} className="shrink-0 text-good" />
                  <div className="text-[12.5px]"><div className="font-medium">{d.deviceId}</div><div className="text-muted">Online, ready for a session</div></div>
                </div>
              )) : (
                <div className="flex items-center gap-3 rounded-[8px] border border-dashed border-line-strong px-3 py-3">
                  <Headset size={16} className="shrink-0 text-faint" />
                  <div className="text-[12.5px] text-muted">No headset detected yet. You can still start: the session waits until the VR app connects.</div>
                </div>
              )}
            </div>
          </Card>
          <Card>
            <CardHeader title="What happens next" />
            <ol className="space-y-3 px-5 pb-5 text-[12.5px] text-ink-2">
              {["The session is registered and waits for the headset.", "The VR app picks it up and the AI customer starts the conversation.", "When the trainee finishes (or you end it), the conversation is assessed automatically.", "Scores, transcript and coaching feedback appear here without refreshing."].map((t, i) => (
                <li key={i} className="flex gap-3"><span className="num mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line-strong text-[10.5px] text-muted">{i + 1}</span>{t}</li>
              ))}
            </ol>
          </Card>
          <ButtonLink href="/scenarios" variant="ghost" size="sm" className="w-full">Review training scenarios and rubric</ButtonLink>
        </div>
      </div>
    </>
  );
}
