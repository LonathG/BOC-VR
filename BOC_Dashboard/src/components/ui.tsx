"use client";

import clsx from "clsx";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { STATUS_META, TONE_BAR, TONE_BG, TONE_TEXT, scoreTone, fmtScore, type Tone } from "@/lib/format";
import type { SessionStatus } from "@/lib/types";

export function Card({ className, children, ...rest }: ComponentProps<"section">) {
  return (
    <section className={clsx("rounded-[10px] border border-line bg-surface shadow-[var(--shadow-card)]", className)} {...rest}>
      {children}
    </section>
  );
}

export function CardHeader({ title, subtitle, action, className }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={clsx("flex items-start justify-between gap-4 px-5 pt-4 pb-3", className)}>
      <div className="min-w-0">
        <h2 className="text-[13.5px] font-semibold tracking-[-0.005em] text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-[12.5px] text-muted">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1.5 text-[11.5px] font-medium uppercase tracking-[0.08em] text-gold-strong">{eyebrow}</div>}
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-[13.5px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger";
const BTN: Record<BtnVariant, string> = {
  primary: "bg-ink text-white hover:bg-[#2c2a26] border border-ink",
  secondary: "bg-surface text-ink border border-line-strong hover:bg-subtle",
  ghost: "text-ink-2 hover:bg-subtle border border-transparent",
  danger: "bg-surface text-bad border border-line-strong hover:bg-bad-soft",
};

export function Button({ variant = "secondary", size = "md", className, children, ...rest }: ComponentProps<"button"> & { variant?: BtnVariant; size?: "sm" | "md" }) {
  return (
    <button
      className={clsx(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold",
        size === "sm" ? "h-8 px-3 text-[12.5px]" : "h-9 px-3.5 text-[13px]",
        BTN[variant], className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function ButtonLink({ href, variant = "secondary", size = "md", className, children }: { href: string; variant?: BtnVariant; size?: "sm" | "md"; className?: string; children: ReactNode }) {
  return (
    <Link href={href} className={clsx(
      "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] font-medium transition-colors duration-150",
      size === "sm" ? "h-8 px-3 text-[12.5px]" : "h-9 px-3.5 text-[13px]", BTN[variant], className)}>
      {children}
    </Link>
  );
}

export function Badge({ tone = "neutral", children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={clsx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2 py-[2px] text-[11.5px] font-medium", TONE_BG[tone], TONE_TEXT[tone], className)}>
      {dot && <span className={clsx("h-1.5 w-1.5 rounded-full", TONE_BAR[tone])} />}
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: SessionStatus }) {
  const m = STATUS_META[status];
  return (
    <Badge tone={m.tone}>
      <span className={clsx("h-1.5 w-1.5 rounded-full", TONE_BAR[m.tone], m.live && "pulse-dot")} />
      {m.label}
    </Badge>
  );
}

export function ScoreBadge({ score, classification }: { score: number | null | undefined; classification?: string | null }) {
  if (score == null) return <span className="text-faint">—</span>;
  const tone = scoreTone(score);
  return (
    <span className="inline-flex items-center gap-2">
      <span className={clsx("num font-semibold", TONE_TEXT[tone])}>{fmtScore(score)}</span>
      {classification && <span className="text-[12px] text-muted">{classification}</span>}
    </span>
  );
}

/** Slim horizontal score indicator. */
export function ScoreBar({ value, tone, height = 6, track = "bg-[#efebe3]" }: { value: number | null | undefined; tone?: Tone; height?: number; track?: string }) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  const t = tone ?? scoreTone(value);
  return (
    <div className={clsx("w-full overflow-hidden rounded-full", track)} style={{ height }}>
      <div className={clsx("h-full rounded-full transition-[width] duration-700 ease-out", TONE_BAR[t])} style={{ width: `${value == null ? 0 : v}%` }} />
    </div>
  );
}

export function Stat({ label, value, sub, delta, deltaSuffix = "" }: { label: string; value: ReactNode; sub?: ReactNode; delta?: number | null; deltaSuffix?: string }) {
  return (
    <Card className="px-5 py-4">
      <div className="text-[12.5px] text-muted">{label}</div>
      <div className="mt-2 flex items-baseline gap-2">
        <div className="num text-[28px] font-semibold leading-none tracking-[-0.02em] text-ink">{value}</div>
        {delta != null && delta !== 0 && (
          <span className={clsx("num text-[12px] font-medium", delta > 0 ? "text-good" : "text-bad")}>
            {delta > 0 ? "▲" : "▼"} {Math.abs(Math.round(delta * 10) / 10)}{deltaSuffix}
          </span>
        )}
      </div>
      {sub && <div className="mt-2 text-[12px] text-muted">{sub}</div>}
    </Card>
  );
}

export function EmptyState({ icon, title, description, action, className }: { icon?: ReactNode; title: string; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={clsx("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      {icon && <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-[9px] border border-line bg-subtle text-muted">{icon}</div>}
      <div className="text-[13.5px] font-medium text-ink">{title}</div>
      {description && <p className="mt-1 max-w-sm text-[12.5px] text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded-[6px] bg-[#efebe3]", className)} />;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <div className="rounded-[8px] border border-bad/25 bg-bad-soft px-3.5 py-2.5 text-[12.5px] text-bad">{children}</div>;
}

export function Field({ label, hint, optional, children, error }: { label: string; hint?: string; optional?: boolean; children: ReactNode; error?: string | null }) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-baseline justify-between text-[12.5px] font-medium text-ink-2">
        <span>{label}</span>
        {optional && <span className="text-[11.5px] font-normal text-faint">Optional</span>}
      </span>
      {children}
      {hint && !error && <span className="mt-1 block text-[11.5px] text-muted">{hint}</span>}
      {error && <span className="mt-1 block text-[11.5px] text-bad">{error}</span>}
    </label>
  );
}

const inputCls = "h-9 rounded-[7px] border border-line-strong bg-surface px-3 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-gold focus:ring-2 focus:ring-gold/15 disabled:bg-subtle";

// Full width unless the caller sets its own width.
const widthOf = (cls?: string) => (cls && /(^|\s)w-/.test(cls) ? "" : "w-full");

export function Input(props: ComponentProps<"input">) {
  return <input {...props} className={clsx(inputCls, widthOf(props.className), props.className)} />;
}

export function Select({ children, ...props }: ComponentProps<"select">) {
  return (
    <select {...props} className={clsx(inputCls, widthOf(props.className), "appearance-none bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2212%22 height=%2212%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%237b766c%22 stroke-width=%222%22><path d=%22m6 9 6 6 6-6%22/></svg>')] bg-[length:12px] bg-[right_10px_center] bg-no-repeat pr-8", props.className)}>
      {children}
    </select>
  );
}

export function Textarea(props: ComponentProps<"textarea">) {
  return <textarea {...props} className={clsx(inputCls, "w-full h-auto min-h-[84px] py-2 leading-relaxed", props.className)} />;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[] }) {
  return (
    <div className="flex gap-1 border-b border-line">
      {items.map(it => (
        <button key={it.value} onClick={() => onChange(it.value)}
          className={clsx("-mb-px border-b-2 px-3 pb-2.5 pt-1 text-[13px] font-medium transition-colors",
            value === it.value ? "border-gold text-ink" : "border-transparent text-muted hover:text-ink-2")}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase()).join("");
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full border border-gold-line bg-gold-soft font-semibold text-gold-strong"
      style={{ width: size, height: size, fontSize: size * 0.36 }}>
      {ini}
    </span>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return <th className={clsx("h-9 border-b border-line bg-subtle px-4 text-left text-[11.5px] font-medium uppercase tracking-[0.04em] text-muted first:pl-5 last:pr-5", className)}>{children}</th>;
}
export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={clsx("h-12 border-b border-line px-4 text-[13px] first:pl-5 last:pr-5", className)}>{children}</td>;
}
