"use client";
import { progressStep, STATUS_LABEL, tone, TONE_BAR, TONE_CLASS } from "@/lib/format";
import type { Status } from "@/lib/types";
import { useState } from "react";

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${TONE_CLASS[tone(status)]}`}>
    <span className={`h-1.5 w-1.5 rounded-full ${TONE_BAR[tone(status)]}`} />{STATUS_LABEL[status]}
  </span>;
}

export function Progress({ status }: { status: Status }) {
  const step = progressStep(status);
  const t = tone(status);
  return (
    <div className="flex gap-1" aria-label={`Progress: step ${step} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <div key={i} className={`h-1.5 flex-1 rounded-full ${i <= step ? TONE_BAR[t] : "bg-zinc-200 dark:bg-zinc-800"}`} />
      ))}
    </div>
  );
}

const MONO_COLORS = ["bg-sky-600", "bg-violet-600", "bg-emerald-600", "bg-amber-600", "bg-rose-600", "bg-indigo-600", "bg-teal-600", "bg-fuchsia-600"];
/** Neutral monogram, not the courier's trademark logo. */
export function CourierMark({ id, name, size = 36 }: { id?: string | null; name?: string | null; size?: number }) {
  const label = (name || "?").replace(/[^A-Za-z0-9& ]/g, "").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
  const color = id ? MONO_COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % MONO_COLORS.length] : "bg-zinc-400";
  return <span style={{ width: size, height: size }} className={`grid shrink-0 place-items-center rounded-xl text-xs font-semibold text-white ${color}`}>{label}</span>;
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn"
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

export function Notice({ tone: t = "zinc", children }: { tone?: "amber" | "red" | "zinc" | "blue"; children: React.ReactNode }) {
  const c = {
    amber: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200",
    red: "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200",
    blue: "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200",
    zinc: "border-zinc-200 bg-zinc-50 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
  }[t];
  return <div className={`rounded-xl border px-4 py-3 text-sm ${c}`}>{children}</div>;
}
