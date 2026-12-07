"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { Device, SessionSummary, Turn } from "./types";

export type LiveEvent =
  | { type: "snapshot"; activeSessions: SessionSummary[]; devices: Device[] }
  | { type: "session.updated"; session: SessionSummary }
  | { type: "session.transcript"; sessionId: string; transcript: Turn[] }
  | { type: "assessment.completed"; sessionId: string; session: SessionSummary }
  | { type: "assessment.failed"; sessionId: string; session: SessionSummary }
  | { type: "vr.devices"; devices: Device[] }
  | { type: "pong" };

type ConnState = "connecting" | "live" | "offline";

interface LiveCtx {
  state: ConnState;
  sessions: Record<string, SessionSummary>;
  devices: Device[];
  transcripts: Record<string, Turn[]>;
  /** Increments on every session/assessment change: pass to useApi as refreshKey. */
  version: number;
  subscribe: (fn: (e: LiveEvent) => void) => () => void;
}

const Ctx = createContext<LiveCtx | null>(null);

function liveUrl(ticket: string) {
  const explicit = process.env.NEXT_PUBLIC_LIVE_URL;
  if (explicit) return `${explicit}?ticket=${encodeURIComponent(ticket)}`;
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  const port = process.env.NEXT_PUBLIC_BACKEND_PORT || "3000";
  return `${proto}://${window.location.hostname}:${port}/api/live?ticket=${encodeURIComponent(ticket)}`;
}

export function LiveProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ConnState>("connecting");
  const [sessions, setSessions] = useState<Record<string, SessionSummary>>({});
  const [devices, setDevices] = useState<Device[]>([]);
  const [transcripts, setTranscripts] = useState<Record<string, Turn[]>>({});
  const [version, setVersion] = useState(0);
  const listeners = useRef(new Set<(e: LiveEvent) => void>());
  const wsRef = useRef<WebSocket | null>(null);
  const retry = useRef(0);
  const stopped = useRef(false);

  const handle = useCallback((e: LiveEvent) => {
    switch (e.type) {
      case "snapshot":
        setSessions(Object.fromEntries(e.activeSessions.map(s => [s.id, s])));
        setDevices(e.devices);
        setVersion(v => v + 1);
        break;
      case "session.updated":
      case "assessment.completed":
      case "assessment.failed":
        setSessions(prev => ({ ...prev, [e.session.id]: e.session }));
        setVersion(v => v + 1);
        break;
      case "session.transcript":
        setTranscripts(prev => ({ ...prev, [e.sessionId]: e.transcript }));
        break;
      case "vr.devices":
        setDevices(e.devices);
        break;
    }
    listeners.current.forEach(fn => fn(e));
  }, []);

  useEffect(() => {
    stopped.current = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;

    async function connect() {
      if (stopped.current) return;
      setState("connecting");
      try {
        const { ticket } = await api<{ ticket: string }>("/api/auth/ws-ticket", { method: "POST" });
        const ws = new WebSocket(liveUrl(ticket));
        wsRef.current = ws;
        ws.onopen = () => {
          retry.current = 0;
          setState("live");
          ping = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ type: "ping", t: Date.now() })), 20000);
        };
        ws.onmessage = ev => {
          try { handle(JSON.parse(ev.data)); } catch { /* ignore */ }
        };
        ws.onclose = () => {
          clearInterval(ping);
          if (wsRef.current === ws) wsRef.current = null;
          schedule();
        };
        ws.onerror = () => ws.close();
      } catch {
        schedule();
      }
    }
    function schedule() {
      if (stopped.current) return;
      setState("offline");
      const delay = [1000, 2000, 4000, 8000, 15000][Math.min(retry.current++, 4)];
      timer = setTimeout(connect, delay);
    }
    connect();
    const onVisible = () => {
      if (document.visibilityState === "visible" && !wsRef.current) { clearTimeout(timer); retry.current = 0; connect(); }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped.current = true;
      clearTimeout(timer);
      clearInterval(ping);
      document.removeEventListener("visibilitychange", onVisible);
      wsRef.current?.close();
    };
  }, [handle]);

  const subscribe = useCallback((fn: (e: LiveEvent) => void) => {
    listeners.current.add(fn);
    return () => { listeners.current.delete(fn); };
  }, []);

  const value = useMemo(() => ({ state, sessions, devices, transcripts, version, subscribe }), [state, sessions, devices, transcripts, version, subscribe]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLive() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useLive outside LiveProvider");
  return c;
}

export function useLiveEvent(fn: (e: LiveEvent) => void) {
  const { subscribe } = useLive();
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; });
  useEffect(() => subscribe(e => ref.current(e)), [subscribe]);
}

/** Ticks every second (for elapsed-time displays). */
export function useNow(active = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}
