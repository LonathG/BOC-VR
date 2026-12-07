"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { UserContext } from "@/lib/auth";
import { LiveProvider } from "@/lib/live";
import type { User } from "@/lib/types";
import { Sidebar } from "@/components/Sidebar";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { user } = await api<{ user: User }>("/api/auth/me");
        if (!cancelled) setUser(user);
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 401) {
          const s = await api<{ needsSetup: boolean }>("/api/auth/setup-status").catch(() => ({ needsSetup: false }));
          router.replace(s.needsSetup ? "/setup" : "/login?next=" + encodeURIComponent(path));
        } else setError((e as Error).message);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center p-8">
        <div className="max-w-md rounded-[10px] border border-line bg-surface p-6 text-center">
          <div className="text-[14px] font-semibold">Backend unavailable</div>
          <p className="mt-1.5 text-[13px] text-muted">{error}</p>
          <p className="mt-3 text-[12px] text-faint">Start it with <code className="rounded bg-subtle px-1">node server.js</code> in BOC_Backend, then reload.</p>
        </div>
      </div>
    );
  }
  if (!user) return <div className="min-h-screen bg-canvas" />;

  return (
    <UserContext.Provider value={user}>
      <LiveProvider>
        <div className="flex min-h-screen">
          <Sidebar />
          <main className="min-w-0 flex-1">
            <div className="mx-auto max-w-[1280px] px-10 pb-16 pt-9">{children}</div>
          </main>
        </div>
      </LiveProvider>
    </UserContext.Provider>
  );
}
