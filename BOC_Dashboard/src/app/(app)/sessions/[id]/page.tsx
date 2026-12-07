"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { ChevronLeft, FileDown, Loader2, MessageSquareText, User } from "lucide-react";
import { useApi } from "@/lib/api";
import { useLive } from "@/lib/live";
import type { SessionDetail } from "@/lib/types";
import { LANGUAGE_NAMES, fmtDateTime, fmtDuration, cap } from "@/lib/format";
import { ButtonLink, Card, CardHeader, ErrorNote, Skeleton, StatusBadge, Tabs } from "@/components/ui";
import { LiveSessionPanel, SessionActions } from "@/components/LiveSessionPanel";
import { Transcript } from "@/components/Transcript";
import { AssessmentView } from "@/components/AssessmentView";

function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const { version, sessions, transcripts } = useLive();
  const { data, error, reload } = useApi<SessionDetail>(`/api/sessions/${id}`, version);
  const [tab, setTab] = useState<"assessment" | "conversation">(params.get("tab") === "conversation" ? "conversation" : "assessment");
  const [focusTurn, setFocusTurn] = useState<number | null>(null);

  // Live state wins over the last fetch for status; transcript streams in over the socket.
  const s = data ? { ...data.session, ...(sessions[id] || {}) } : null;
  const turns = transcripts[id] && transcripts[id].length >= (data?.transcript.length || 0) ? transcripts[id] : data?.transcript || [];
  const completed = s?.status === "completed" && data?.assessment?.status === "completed";

  const titleName = data?.session.employee.fullName;
  useEffect(() => {
    if (titleName) document.title = `${titleName} · Session · BOC VR Training`;
  }, [titleName]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data || !s) return <div className="space-y-4"><Skeleton className="h-16" /><Skeleton className="h-40" /><Skeleton className="h-96" /></div>;

  const goTurn = (n: number) => { setTab("conversation"); setFocusTurn(n); };
  const live = ["waiting_vr", "vr_connected", "in_progress"].includes(s.status);

  return (
    <>
      <Link href="/sessions" className="mb-4 inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-ink"><ChevronLeft size={14} /> Training sessions</Link>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-1.5 flex items-center gap-2.5">
            <h1 className="text-[24px] font-semibold tracking-[-0.02em]">{s.employee.fullName}</h1>
            <StatusBadge status={s.status} />
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-muted">
            <span>{s.scenarioTitle}</span>
            <span>{LANGUAGE_NAMES[s.language]}</span>
            {s.employee.employeeCode && <span>ID {s.employee.employeeCode}</span>}
            {s.employee.branch && <span>{s.employee.branch}</span>}
            {s.employee.designation && <span>{s.employee.designation}</span>}
            <span>{fmtDateTime(s.createdAt)}</span>
            {s.durationSec != null && <span>Duration {fmtDuration(s.durationSec)}</span>}
            {s.createdBy && <span>Trainer {s.createdBy.name}</span>}
          </div>
        </div>
        <div className="flex gap-2">
          <ButtonLink href={`/employees/${s.employee.id}`} size="sm"><User size={14} /> Employee record</ButtonLink>
          {completed && <ButtonLink href={`/report/${s.id}`} size="sm" variant="primary"><FileDown size={14} /> Export PDF</ButtonLink>}
        </div>
      </header>

      {(live || s.status === "connection_lost") && <div className="mb-5"><LiveSessionPanel s={s} showLink={false} /></div>}

      {s.status === "evaluating" && (
        <Card className="fade-in mb-5 flex items-center gap-4 px-5 py-5">
          <Loader2 size={20} className="animate-spin text-gold" />
          <div>
            <div className="text-[14px] font-semibold">Evaluating performance</div>
            <div className="text-[12.5px] text-muted">The conversation is being assessed against the scenario rubric. Results will appear here automatically, usually within a minute.</div>
          </div>
        </Card>
      )}

      {s.status === "evaluation_failed" && (
        <Card className="mb-5 flex flex-wrap items-center justify-between gap-4 border-bad/30 px-5 py-4">
          <div>
            <div className="text-[14px] font-semibold text-bad">Evaluation failed</div>
            <div className="text-[12.5px] text-muted">{s.lastError || "The assessment could not be generated."} The conversation is saved.</div>
          </div>
          <SessionActions s={s} />
        </Card>
      )}

      {s.status === "cancelled" && <div className="mb-5"><ErrorNote>This session was cancelled{s.statusDetail ? ` (${s.statusDetail})` : ""}. It was not assessed.</ErrorNote></div>}

      {completed ? (
        <>
          <div className="mb-5">
            <Tabs value={tab} onChange={setTab} items={[
              { value: "assessment", label: "Assessment" },
              { value: "conversation", label: <span className="inline-flex items-center gap-1.5"><MessageSquareText size={14} /> Conversation review <span className="num text-faint">{turns.length}</span></span> },
            ]} />
          </div>
          {tab === "assessment" ? (
            <AssessmentView detail={data} onTurn={goTurn} onChanged={reload} />
          ) : (
            <Card className="overflow-hidden">
              <CardHeader title="Conversation review" subtitle={`Full conversation with feedback attached to specific turns. ${data.transcriptSource === "unity" ? "Transcript from the headset backup (no timestamps)." : "Times are relative to the start of the conversation."}`} />
              <div className="border-t border-line">
                {data.transcriptPurgedAt ? <div className="px-5 py-10 text-center text-[13px] text-muted">The transcript was deleted on {fmtDateTime(data.transcriptPurgedAt)} under the retention policy. Scores and feedback are kept.</div> :
                  <Transcript turns={turns} assessment={data.assessment} traineeName={s.employee.fullName} language={s.language} focusTurn={focusTurn} />}
              </div>
            </Card>
          )}
        </>
      ) : (
        <Card className="overflow-hidden">
          <CardHeader title={live ? "Live conversation" : "Conversation"} subtitle={live ? "Updates as the trainee and the AI customer speak." : `${turns.length} turns captured${s.completionSource ? ` · ended by ${cap(s.completionSource)}` : ""}`} />
          <div className="border-t border-line">
            <Transcript turns={turns} traineeName={s.employee.fullName} language={s.language} live={s.status === "in_progress"} />
          </div>
        </Card>
      )}
    </>
  );
}

export default function Page() {
  return <Suspense><SessionPage /></Suspense>;
}
