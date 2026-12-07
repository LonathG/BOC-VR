"use client";

import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useUser } from "@/lib/auth";
import { fmtDateTime, cap } from "@/lib/format";
import { Badge, Button, Card, CardHeader, ErrorNote, Field, Input, PageHeader, Select, Skeleton, Tabs, Td, Th } from "@/components/ui";

interface Criterion { key: string; label: string; weight: number; description: string }
interface Settings {
  rubric: { version: string; status: "provisional" | "approved"; note: string; criteria: Criterion[] };
  classifications: { min: number; label: string; tone: string }[];
  transcriptQuality: { minTraineeTurns: number; minTraineeWords: number };
  retention: { transcriptDays: number };
}

function useSaver(key: string, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(value: unknown) {
    setBusy(true); setMsg(null);
    try { await api(`/api/settings/${key}`, { method: "PUT", body: { value } }); setMsg({ ok: true, text: "Saved. New assessments use this configuration." }); onDone(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
  }
  async function reset() {
    if (!confirm("Restore the default configuration?")) return;
    setBusy(true);
    try { await api(`/api/settings/${key}`, { method: "DELETE" }); setMsg({ ok: true, text: "Defaults restored." }); onDone(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
  }
  return { busy, msg, save, reset };
}

function Msg({ m }: { m: { ok: boolean; text: string } | null }) {
  if (!m) return null;
  return m.ok ? <span className="text-[12.5px] text-good">{m.text}</span> : <ErrorNote>{m.text}</ErrorNote>;
}

function RubricEditor({ s, editable, reload }: { s: Settings; editable: boolean; reload: () => void }) {
  const [r, setR] = useState(s.rubric);
  const saver = useSaver("rubric", reload);
  const total = r.criteria.reduce((a, c) => a + (Number(c.weight) || 0), 0);
  const setW = (i: number, w: string) => setR({ ...r, criteria: r.criteria.map((c, j) => (j === i ? { ...c, weight: Number(w) } : c)) });
  return (
    <Card>
      <CardHeader title="Assessment rubric" subtitle="Weighted criteria used for every assessment. Scenario files can exclude criteria or override weights; remaining weights are normalised."
        action={<Badge tone={r.status === "approved" ? "good" : "warn"}>{cap(r.status)}</Badge>} />
      <div className="border-t border-line">
        <table className="w-full">
          <thead><tr><Th>Criterion</Th><Th>What is assessed</Th><Th className="w-[110px] text-right">Weight %</Th></tr></thead>
          <tbody>
            {r.criteria.map((c, i) => (
              <tr key={c.key}>
                <Td className="w-[260px] font-medium">{c.label}</Td>
                <Td className="py-2.5 text-[12.5px] text-muted">{c.description}</Td>
                <Td className="text-right">
                  {editable ? <Input type="number" min={0} max={100} step={1} value={c.weight} onChange={e => setW(i, e.target.value)} className="num ml-auto w-[76px] text-right" /> : <span className="num">{c.weight}</span>}
                </Td>
              </tr>
            ))}
            <tr><Td className="font-semibold">Total</Td><Td /><Td className={`num text-right font-semibold ${Math.abs(total - 100) < 0.01 ? "text-good" : "text-bad"}`}>{total}</Td></tr>
          </tbody>
        </table>
      </div>
      {editable && (
        <div className="grid gap-4 border-t border-line px-5 py-4 sm:grid-cols-[1fr_180px]">
          <Field label="Version label"><Input value={r.version} onChange={e => setR({ ...r, version: e.target.value })} maxLength={60} /></Field>
          <Field label="Status">
            <Select value={r.status} onChange={e => setR({ ...r, status: e.target.value as Settings["rubric"]["status"] })}>
              <option value="provisional">Provisional</option><option value="approved">Approved by BOC</option>
            </Select>
          </Field>
          <div className="flex items-center gap-3 sm:col-span-2">
            <Button variant="primary" disabled={saver.busy || Math.abs(total - 100) > 0.01} onClick={() => saver.save(r)}>Save rubric</Button>
            <Button variant="ghost" disabled={saver.busy} onClick={saver.reset}>Restore defaults</Button>
            <Msg m={saver.msg} />
          </div>
        </div>
      )}
      {!editable && <p className="border-t border-line px-5 py-3 text-[12px] text-muted">Only administrators can change the rubric.</p>}
    </Card>
  );
}

function ThresholdEditor({ s, editable, reload }: { s: Settings; editable: boolean; reload: () => void }) {
  const [c, setC] = useState(s.classifications);
  const saver = useSaver("classifications", reload);
  const sorted = [...c].sort((a, b) => b.min - a.min);
  return (
    <Card>
      <CardHeader title="Performance classifications" subtitle="Minimum overall score for each classification." />
      <div className="space-y-2 px-5 pb-4">
        {sorted.map(row => {
          const i = c.indexOf(row);
          const max = sorted[sorted.indexOf(row) - 1]?.min;
          return (
            <div key={i} className="grid grid-cols-[1fr_120px_120px] items-center gap-3">
              {editable ? <Input value={row.label} onChange={e => setC(c.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /> : <span className="text-[13px]">{row.label}</span>}
              {editable ? <Input type="number" min={0} max={100} value={row.min} onChange={e => setC(c.map((x, j) => (j === i ? { ...x, min: Number(e.target.value) } : x)))} className="num" /> : <span className="num">{row.min}</span>}
              <span className="num text-[12.5px] text-muted">{row.min}–{max != null ? max - 1 : 100}</span>
            </div>
          );
        })}
      </div>
      {editable && <div className="flex items-center gap-3 border-t border-line px-5 py-4"><Button variant="primary" disabled={saver.busy} onClick={() => saver.save(c)}>Save thresholds</Button><Button variant="ghost" onClick={saver.reset}>Restore defaults</Button><Msg m={saver.msg} /></div>}
    </Card>
  );
}

function DataPolicies({ s, editable, reload }: { s: Settings; editable: boolean; reload: () => void }) {
  const [q, setQ] = useState(s.transcriptQuality);
  const [ret, setRet] = useState(s.retention);
  const sq = useSaver("transcriptQuality", reload);
  const sr = useSaver("retention", reload);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="Transcript quality" subtitle="Assessments of shorter conversations are flagged for human review." />
        <div className="grid grid-cols-2 gap-4 px-5 pb-4">
          <Field label="Minimum trainee turns"><Input type="number" min={1} value={q.minTraineeTurns} disabled={!editable} onChange={e => setQ({ ...q, minTraineeTurns: Number(e.target.value) })} /></Field>
          <Field label="Minimum trainee words"><Input type="number" min={1} value={q.minTraineeWords} disabled={!editable} onChange={e => setQ({ ...q, minTraineeWords: Number(e.target.value) })} /></Field>
        </div>
        {editable && <div className="flex items-center gap-3 border-t border-line px-5 py-4"><Button variant="primary" disabled={sq.busy} onClick={() => sq.save(q)}>Save</Button><Msg m={sq.msg} /></div>}
      </Card>
      <Card>
        <CardHeader title="Transcript retention" subtitle="Conversation text of finished sessions is deleted after this period; scores and feedback are kept. Raw audio is never stored." />
        <div className="px-5 pb-4">
          <Field label="Keep transcripts for (days)" hint="0 keeps transcripts indefinitely.">
            <Input type="number" min={0} max={3650} value={ret.transcriptDays} disabled={!editable} onChange={e => setRet({ transcriptDays: Number(e.target.value) })} />
          </Field>
        </div>
        {editable && <div className="flex items-center gap-3 border-t border-line px-5 py-4"><Button variant="primary" disabled={sr.busy} onClick={() => sr.save(ret)}>Save</Button><Msg m={sr.msg} /></div>}
      </Card>
    </div>
  );
}

interface UserRow { id: string; name: string; email: string; role: string; active: boolean; lastLoginAt: string | null }

function UsersAdmin() {
  const me = useUser();
  const { data, reload } = useApi<{ users: UserRow[] }>("/api/users");
  const [f, setF] = useState({ name: "", email: "", role: "trainer", password: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function create(e: React.FormEvent) {
    e.preventDefault();
    try { await api("/api/users", { method: "POST", body: f }); setF({ name: "", email: "", role: "trainer", password: "" }); setMsg({ ok: true, text: "User created. Share the temporary password securely." }); reload(); }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
  }
  async function toggle(u: UserRow) {
    try { await api(`/api/users/${u.id}`, { method: "PATCH", body: { active: !u.active } }); reload(); } catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
  }
  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <CardHeader title="Users" subtitle="Administrators manage settings and users. Trainers run sessions and review assessments." />
        {!data ? <Skeleton className="m-5 h-20" /> : (
          <table className="w-full">
            <thead><tr><Th>Name</Th><Th>Email</Th><Th>Role</Th><Th>Last sign-in</Th><Th className="text-right">Status</Th></tr></thead>
            <tbody>{data.users.map(u => (
              <tr key={u.id}>
                <Td className="font-medium">{u.name}{u.id === me.id && <span className="ml-1.5 text-[11.5px] text-muted">(you)</span>}</Td>
                <Td className="text-ink-2">{u.email}</Td>
                <Td><Badge tone={u.role === "admin" ? "gold" : "neutral"}>{cap(u.role)}</Badge></Td>
                <Td className="text-muted">{fmtDateTime(u.lastLoginAt)}</Td>
                <Td className="text-right">{u.id !== me.id ? <Button size="sm" variant={u.active ? "ghost" : "secondary"} onClick={() => toggle(u)}>{u.active ? "Deactivate" : "Reactivate"}</Button> : <Badge tone="good">Active</Badge>}</Td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card>
        <CardHeader title="Add user" />
        <form onSubmit={create} className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
          <Field label="Full name"><Input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} required /></Field>
          <Field label="Email"><Input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} required /></Field>
          <Field label="Role"><Select value={f.role} onChange={e => setF({ ...f, role: e.target.value })}><option value="trainer">Trainer</option><option value="admin">Administrator</option></Select></Field>
          <Field label="Temporary password" hint="At least 10 characters with letters and numbers."><Input type="password" autoComplete="new-password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} required /></Field>
          <div className="flex items-center gap-3 sm:col-span-2"><Button variant="primary">Create user</Button><Msg m={msg} /></div>
        </form>
      </Card>
    </div>
  );
}

function AuditLog() {
  const { data } = useApi<{ entries: { id: string; at: string; actor: string; action: string; entityType: string | null; entityId: string | null; ip: string | null }[] }>("/api/audit?limit=150");
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Audit log" subtitle="Most recent 150 security-relevant and data-changing actions." />
      {!data ? <Skeleton className="m-5 h-40" /> : (
        <table className="w-full">
          <thead><tr><Th>Time</Th><Th>Actor</Th><Th>Action</Th><Th>Record</Th><Th>IP</Th></tr></thead>
          <tbody>{data.entries.map(e => (
            <tr key={e.id}>
              <Td className="whitespace-nowrap text-muted">{fmtDateTime(e.at)}</Td>
              <Td className="text-ink-2">{e.actor}</Td>
              <Td><code className="rounded bg-subtle px-1.5 py-0.5 text-[12px]">{e.action}</code></Td>
              <Td className="text-[12px] text-muted">{e.entityType ? `${e.entityType} ${e.entityId?.slice(0, 8)}` : "—"}</Td>
              <Td className="text-[12px] text-muted">{e.ip || "—"}</Td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}

function Account() {
  const [f, setF] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (f.newPassword !== f.confirm) return setMsg({ ok: false, text: "New passwords do not match." });
    try { await api("/api/auth/password", { method: "POST", body: { currentPassword: f.currentPassword, newPassword: f.newPassword } }); setMsg({ ok: true, text: "Password changed." }); setF({ currentPassword: "", newPassword: "", confirm: "" }); }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="Change password" />
        <form onSubmit={submit} className="space-y-4 px-5 pb-5">
          <Field label="Current password"><Input type="password" autoComplete="current-password" value={f.currentPassword} onChange={e => setF({ ...f, currentPassword: e.target.value })} required /></Field>
          <Field label="New password"><Input type="password" autoComplete="new-password" value={f.newPassword} onChange={e => setF({ ...f, newPassword: e.target.value })} required /></Field>
          <Field label="Confirm new password"><Input type="password" autoComplete="new-password" value={f.confirm} onChange={e => setF({ ...f, confirm: e.target.value })} required /></Field>
          <div className="flex items-center gap-3"><Button variant="primary">Change password</Button><Msg m={msg} /></div>
        </form>
      </Card>
      <Card>
        <CardHeader title="VR headset connection" />
        <div className="space-y-2 px-5 pb-5 text-[12.5px] text-ink-2">
          <p>The VR app polls the backend for the next session prepared here (<code className="rounded bg-subtle px-1">GET /api/vr/next</code>) and links its voice conversation to it.</p>
          <p>For a standalone Quest on the network, set <code className="rounded bg-subtle px-1">HOST=0.0.0.0</code>, <code className="rounded bg-subtle px-1">RELAY_TOKEN</code> and <code className="rounded bg-subtle px-1">VR_DEVICE_TOKEN</code> in the backend <code className="rounded bg-subtle px-1">.env</code>, and enter the same tokens and the PC&apos;s address in the Unity components.</p>
        </div>
      </Card>
    </div>
  );
}

export default function SettingsPage() {
  const user = useUser();
  const admin = user.role === "admin";
  const { data, reload } = useApi<{ settings: Settings; editable: boolean }>("/api/settings");
  const [tab, setTab] = useState("assessment");
  const items = [
    { value: "assessment", label: "Assessment" },
    { value: "data", label: "Data & privacy" },
    ...(admin ? [{ value: "users", label: "Users" }, { value: "audit", label: "Audit log" }] : []),
    { value: "account", label: "Account" },
  ];
  return (
    <>
      <PageHeader eyebrow="Administration" title="Settings" description="Assessment configuration, data policies, users and audit trail." />
      <div className="mb-5"><Tabs value={tab} onChange={setTab} items={items} /></div>
      {!data ? <Skeleton className="h-64" /> : (
        <div className="space-y-4">
          {tab === "assessment" && <>
            <RubricEditor key={JSON.stringify(data.settings.rubric)} s={data.settings} editable={data.editable} reload={reload} />
            <ThresholdEditor key={JSON.stringify(data.settings.classifications)} s={data.settings} editable={data.editable} reload={reload} />
          </>}
          {tab === "data" && <DataPolicies key={JSON.stringify([data.settings.retention, data.settings.transcriptQuality])} s={data.settings} editable={data.editable} reload={reload} />}
          {tab === "users" && admin && <UsersAdmin />}
          {tab === "audit" && admin && <AuditLog />}
          {tab === "account" && <Account />}
        </div>
      )}
    </>
  );
}
