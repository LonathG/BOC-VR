"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, BookOpen, LayoutGrid, LogOut, PlusCircle, Settings, Users, ListChecks } from "lucide-react";
import { api } from "@/lib/api";
import { useUser } from "@/lib/auth";
import { useLive } from "@/lib/live";
import { cap } from "@/lib/format";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutGrid, exact: true },
  { href: "/sessions/new", label: "New Training Session", icon: PlusCircle, exact: true },
  { href: "/sessions", label: "Training Sessions", icon: ListChecks },
  { href: "/employees", label: "Employee Records", icon: Users },
  { href: "/analytics", label: "Performance Analytics", icon: BarChart3 },
  { href: "/scenarios", label: "Training Scenarios", icon: BookOpen },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar() {
  const path = usePathname();
  const router = useRouter();
  const user = useUser();
  const { state, devices, sessions } = useLive();
  const online = devices.filter(d => d.online);
  const liveCount = Object.values(sessions).filter(s => ["waiting_vr", "vr_connected", "in_progress", "evaluating"].includes(s.status)).length;

  const active = (href: string, exact?: boolean) =>
    exact ? path === href : path === href || (path.startsWith(href + "/") && !(href === "/sessions" && path === "/sessions/new"));

  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  return (
    <aside className="no-print sticky top-0 flex h-screen w-[248px] shrink-0 flex-col bg-sidebar text-sidebar-text">
      <div className="px-5 pb-6 pt-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[7px] border border-[#5a4a26] bg-[#2a2418] text-[11px] font-semibold tracking-[0.06em] text-[#d8b964]">
            VR
          </div>
          <div className="leading-tight">
            <div className="text-[13.5px] font-semibold text-white">BOC VR Training</div>
            <div className="text-[11.5px] text-[#8f8878]">Assessment Platform</div>
          </div>
        </div>
      </div>

      <nav className="flex-1 space-y-0.5 px-3">
        {NAV.map(({ href, label, icon: Icon, exact }) => {
          const on = active(href, exact);
          return (
            <Link key={href} href={href}
              className={clsx("group relative flex h-9 items-center gap-2.5 rounded-[7px] px-3 text-[13px] transition-colors",
                on ? "bg-sidebar-2 text-white" : "text-sidebar-text hover:bg-sidebar-2/60 hover:text-white")}>
              {on && <span className="absolute left-0 top-2 bottom-2 w-[2px] rounded-full bg-[#c9a24b]" />}
              <Icon size={15} strokeWidth={1.75} className={on ? "text-[#d8b964]" : "text-[#8f8878] group-hover:text-sidebar-text"} />
              <span className="truncate">{label}</span>
              {href === "/sessions" && liveCount > 0 && (
                <span className="ml-auto rounded-[4px] bg-[#3a3122] px-1.5 text-[10.5px] font-medium text-[#d8b964]">{liveCount} live</span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="space-y-3 border-t border-sidebar-line px-5 py-4 text-[11.5px]">
        <div className="flex items-center justify-between">
          <span className="text-[#8f8878]">Live updates</span>
          <span className="flex items-center gap-1.5">
            <span className={clsx("h-1.5 w-1.5 rounded-full", state === "live" ? "bg-[#5fb47f]" : state === "connecting" ? "bg-[#d8b964] pulse-dot" : "bg-[#d0655c]")} />
            {state === "live" ? "Connected" : state === "connecting" ? "Connecting" : "Reconnecting"}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[#8f8878]">VR headset</span>
          <span className="flex items-center gap-1.5">
            <span className={clsx("h-1.5 w-1.5 rounded-full", online.length ? "bg-[#5fb47f]" : "bg-[#5d584f]")} />
            {online.length ? `${online.length} online` : "Not detected"}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-3 border-t border-sidebar-line px-5 py-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-sidebar-2 text-[12px] font-semibold text-[#d8b964]">
          {user.name.split(/\s+/).slice(0, 2).map(p => p[0]).join("").toUpperCase()}
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[12.5px] font-medium text-white">{user.name}</div>
          <div className="text-[11.5px] text-[#8f8878]">{cap(user.role)}</div>
        </div>
        <button onClick={logout} title="Sign out" className="rounded-[6px] p-1.5 text-[#8f8878] hover:bg-sidebar-2 hover:text-white">
          <LogOut size={15} strokeWidth={1.75} />
        </button>
      </div>
    </aside>
  );
}
