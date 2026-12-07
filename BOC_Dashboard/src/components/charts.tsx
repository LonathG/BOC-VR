"use client";

import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";
import { fmtDate } from "@/lib/format";

const axis = { stroke: "#a39e93", fontSize: 11.5, tickLine: false, axisLine: false } as const;
const shortDate = (d: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(d));

function TooltipBox({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string; payload: Record<string, unknown> }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-[8px] border border-line bg-surface px-3 py-2 text-[12px] shadow-[var(--shadow-pop)]">
      <div className="mb-1 text-muted">{label ? fmtDate(label) : ""}</div>
      {payload.map(p => (
        <div key={p.name} className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
          <span className="text-ink-2">{p.name}</span>
          <span className="num ml-auto pl-3 font-semibold text-ink">{p.value}</span>
        </div>
      ))}
      {typeof payload[0]?.payload?.sessions === "number" && <div className="mt-1 text-muted">{String(payload[0].payload.sessions)} session(s)</div>}
    </div>
  );
}

export function TrendChart({ data, height = 240, threshold }: { data: { date: string; average: number | null; sessions?: number }[]; height?: number; threshold?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
        <defs>
          <linearGradient id="goldFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a6822e" stopOpacity={0.16} />
            <stop offset="100%" stopColor="#a6822e" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="#efebe3" vertical={false} />
        <XAxis dataKey="date" tickFormatter={shortDate} {...axis} minTickGap={24} />
        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...axis} width={44} />
        {threshold != null && <ReferenceLine y={threshold} stroke="#d8d0c0" strokeDasharray="4 4" />}
        <Tooltip content={<TooltipBox />} cursor={{ stroke: "#d8d0c0" }} />
        <Area type="monotone" dataKey="average" name="Average score" stroke="#a6822e" strokeWidth={2} fill="url(#goldFill)"
          dot={{ r: 3, fill: "#fff", stroke: "#a6822e", strokeWidth: 1.5 }} activeDot={{ r: 4.5 }} isAnimationActive={false} connectNulls />
      </AreaChart>
    </ResponsiveContainer>
  );
}

const SERIES = ["#a6822e", "#3d5f8a", "#2e7a4e", "#8a4f7d", "#bb5a1e"];

export function CompareChart({ series, height = 280 }: { series: { name: string; points: { date: string; score: number }[] }[]; height?: number }) {
  // Merge onto a shared date axis.
  const dates = [...new Set(series.flatMap(s => s.points.map(p => p.date.slice(0, 10))))].sort();
  const rows = dates.map(d => {
    const row: Record<string, string | number | null> = { date: d };
    series.forEach(s => {
      const hits = s.points.filter(p => p.date.slice(0, 10) === d);
      row[s.name] = hits.length ? Math.round(hits.reduce((a, b) => a + b.score, 0) / hits.length * 10) / 10 : null;
    });
    return row;
  });
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={rows} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
        <CartesianGrid stroke="#efebe3" vertical={false} />
        <XAxis dataKey="date" tickFormatter={shortDate} {...axis} minTickGap={24} />
        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...axis} width={44} />
        <Tooltip content={<TooltipBox />} cursor={{ stroke: "#d8d0c0" }} />
        <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 12, color: "#46433d", paddingTop: 8 }} />
        {series.map((s, i) => (
          <Line key={s.name} type="monotone" dataKey={s.name} stroke={SERIES[i % SERIES.length]} strokeWidth={2}
            dot={{ r: 3, fill: "#fff", strokeWidth: 1.5 }} connectNulls isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
