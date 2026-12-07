"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Users } from "lucide-react";
import { useApi } from "@/lib/api";
import { useLive } from "@/lib/live";
import { fmtDate, fmtScore, scoreTone, TONE_TEXT } from "@/lib/format";
import { Avatar, Card, EmptyState, ErrorNote, Input, PageHeader, Select, Skeleton, Td, Th, ButtonLink } from "@/components/ui";

interface Row { id: string; fullName: string; employeeCode: string | null; branch: string | null; designation: string | null; sessionCount: number; assessedCount: number; averageScore: number | null; latestScore: number | null; lastSessionAt: string | null }

export default function EmployeesPage() {
  const router = useRouter();
  const { version } = useLive();
  const [q, setQ] = useState("");
  const [branch, setBranch] = useState("");
  const { data, error, loading } = useApi<{ employees: Row[]; branches: string[] }>(`/api/employees?q=${encodeURIComponent(q)}&branch=${encodeURIComponent(branch)}`, version);

  return (
    <>
      <PageHeader eyebrow="People" title="Employee records" description="Training history and performance for every registered employee." />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
          <div className="relative min-w-[260px] flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name or employee ID" className="pl-8" />
          </div>
          <Select value={branch} onChange={e => setBranch(e.target.value)} className="w-[200px]">
            <option value="">All branches</option>
            {data?.branches.map(b => <option key={b} value={b}>{b}</option>)}
          </Select>
        </div>
        {error && <div className="p-5"><ErrorNote>{error}</ErrorNote></div>}
        {loading && !data ? <div className="space-y-2 p-5">{[0, 1, 2].map(i => <Skeleton key={i} className="h-11" />)}</div> :
          data && data.employees.length === 0 ? (
            q || branch ? <EmptyState icon={<Search size={18} />} title="No employees match" description="Check the spelling or clear the branch filter." /> :
              <EmptyState icon={<Users size={18} />} title="No employee records yet" description="Employees are registered when a trainer starts their first training session." action={<ButtonLink href="/sessions/new" variant="primary" size="sm">Register a trainee</ButtonLink>} />
          ) : data && (
            <table className="w-full">
              <thead><tr><Th>Employee</Th><Th>Branch</Th><Th>Designation</Th><Th className="text-right">Sessions</Th><Th className="text-right">Average</Th><Th className="text-right">Latest</Th><Th className="text-right">Last session</Th></tr></thead>
              <tbody>
                {data.employees.map(e => (
                  <tr key={e.id} onClick={() => router.push(`/employees/${e.id}`)} className="cursor-pointer transition-colors hover:bg-subtle">
                    <Td>
                      <span className="flex items-center gap-2.5">
                        <Avatar name={e.fullName} size={28} />
                        <span><span className="block font-medium">{e.fullName}</span><span className="block text-[11.5px] text-muted">{e.employeeCode || "No employee ID"}</span></span>
                      </span>
                    </Td>
                    <Td className="text-ink-2">{e.branch || "—"}</Td>
                    <Td className="text-ink-2">{e.designation || "—"}</Td>
                    <Td className="num text-right">{e.sessionCount}</Td>
                    <Td className={`num text-right font-semibold ${TONE_TEXT[scoreTone(e.averageScore)]}`}>{fmtScore(e.averageScore)}</Td>
                    <Td className={`num text-right ${TONE_TEXT[scoreTone(e.latestScore)]}`}>{fmtScore(e.latestScore)}</Td>
                    <Td className="text-right text-muted">{fmtDate(e.lastSessionAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </Card>
    </>
  );
}
