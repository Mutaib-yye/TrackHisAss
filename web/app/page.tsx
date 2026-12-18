"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { ago, COUNTRY_FLAG, COUNTRY_LABEL, eventTime, STATUS_LABEL, tone } from "@/lib/format";
import type { CourierInfo, Shipment, Stats } from "@/lib/types";
import { CourierMark, Notice, Progress, StatusBadge } from "@/components/ui";

type Group = "all" | "in_transit" | "out_for_delivery" | "delivered" | "exceptions" | "needs_attention";
type CountryF = "" | "IN" | "ID" | "OTHER";

const GROUPS: { id: Group; label: string; stat: keyof Stats }[] = [
  { id: "all", label: "All", stat: "total" },
  { id: "in_transit", label: "In transit", stat: "in_transit" },
  { id: "out_for_delivery", label: "Out for delivery", stat: "out_for_delivery" },
  { id: "delivered", label: "Delivered", stat: "delivered" },
  { id: "exceptions", label: "Exceptions", stat: "exceptions" },
  { id: "needs_attention", label: "Needs attention", stat: "needs_attention" },
];

export default function Dashboard() {
  const [group, setGroup] = useState<Group>("all");
  const [country, setCountry] = useState<CountryF>("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<{ stats: Stats; shipments: Shipment[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [couriers, setCouriers] = useState<CourierInfo[]>([]);
  const [notify, setNotify] = useState<NotificationPermission | "unsupported">("default");
  const seen = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (group !== "all") params.set("group", group);
    if (country) params.set("country", country);
    if (q.trim()) params.set("q", q.trim());
    try {
      const d = await api<{ stats: Stats; shipments: Shipment[] }>(`shipments?${params}`);
      // Browser notification when a parcel's status changes between polls.
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        for (const s of d.shipments) {
          const prev = seen.current.get(s.trackingId);
          if (prev && prev !== s.status) new Notification(`${s.label || s.trackingNumber}: ${STATUS_LABEL[s.status]}`, { body: s.lastEvent?.description ?? "", tag: s.trackingId });
        }
      }
      for (const s of d.shipments) seen.current.set(s.trackingId, s.status);
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load shipments.");
    }
  }, [group, country, q]);

  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    const iv = setInterval(load, 30_000);
    return () => {
      clearTimeout(t);
      clearInterval(iv);
    };
  }, [load, q]);

  useEffect(() => {
    api<{ couriers: CourierInfo[] }>("couriers").then((r) => setCouriers(r.couriers)).catch(() => {});
    setNotify(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  }, []);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Shipments</h1>
          <p className="mt-1 text-sm text-zinc-500">India and Indonesia parcels, straight from the couriers or from what you paste. Nothing here is made up.</p>
        </div>
        {notify === "default" && (
          <button className="btn" onClick={async () => setNotify(await Notification.requestPermission())}>Turn on notifications</button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {GROUPS.map((g) => (
          <button
            key={g.id}
            onClick={() => setGroup(g.id)}
            className={`card p-4 text-left transition hover:-translate-y-0.5 ${group === g.id ? "ring-2 ring-zinc-900 dark:ring-white" : ""}`}
          >
            <div className="text-xs font-medium text-zinc-500">{g.label === "All" ? "Total" : g.label}</div>
            <div className={`mt-1 text-2xl font-semibold tabular-nums ${g.id === "needs_attention" && (data?.stats.needs_attention ?? 0) > 0 ? "text-amber-600" : ""}`}>
              {data ? data.stats[g.stat] : "–"}
            </div>
          </button>
        ))}
      </div>

      <AddShipments couriers={couriers} onAdded={load} />

      <div className="flex flex-wrap items-center gap-2">
        {(["", "IN", "ID", "OTHER"] as CountryF[]).map((c) => (
          <button
            key={c || "all"}
            onClick={() => setCountry(c)}
            className={`chip ${country === c ? "border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-900" : "border-zinc-200 text-zinc-600 hover:bg-white dark:border-zinc-700 dark:text-zinc-300"}`}
          >
            {c === "" ? "All countries" : c === "IN" ? "🇮🇳 India" : c === "ID" ? "🇮🇩 Indonesia" : "Other"}
          </button>
        ))}
        <input className="input ml-auto max-w-xs" placeholder="Search number, name or note" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {error && <Notice tone="red">{error}</Notice>}
      {data && data.shipments.length === 0 && (
        <div className="card grid place-items-center px-6 py-16 text-center">
          <div className="text-lg font-medium">No shipments here yet</div>
          <p className="mt-1 max-w-sm text-sm text-zinc-500">Paste tracking numbers above. The courier is detected from the number, and you can change it.</p>
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {data?.shipments.map((s) => <ShipmentCard key={s.trackingId} s={s} />)}
      </div>
    </div>
  );
}

function ShipmentCard({ s }: { s: Shipment }) {
  const t = tone(s.status);
  const attention = s.stale || s.suspicious.length > 0 || (s.error && s.error.code !== "manual_only") || !s.courier;
  return (
    <Link href={`/shipments/${s.trackingId}`} className={`card group block p-5 transition hover:-translate-y-0.5 hover:shadow-md ${t === "red" ? "border-rose-200 dark:border-rose-500/30" : t === "amber" ? "border-amber-200 dark:border-amber-500/30" : ""}`}>
      <div className="flex items-start gap-3">
        <CourierMark id={s.courier?.id} name={s.courier?.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="truncate font-medium">{s.label || s.trackingNumber}</div>
            <StatusBadge status={s.status} />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-zinc-500">
            <span className="font-mono">{s.trackingNumber}</span>
            <span>·</span>
            <span>{s.courier ? s.courier.name : "Courier not set"}</span>
            {s.country && <><span>·</span><span>{COUNTRY_FLAG[s.country]} {COUNTRY_LABEL[s.country]}</span></>}
          </div>
        </div>
      </div>
      <div className="mt-4"><Progress status={s.status} /></div>
      <div className="mt-3 min-h-10 text-sm">
        {s.lastEvent ? (
          <>
            <div className="line-clamp-1 text-zinc-800 dark:text-zinc-200">{s.lastEvent.description}</div>
            <div className="text-xs text-zinc-500">
              {eventTime(s.lastEvent.occurredAt, s.lastEvent.timeZone)}{s.lastEvent.location ? ` · ${s.lastEvent.location}` : ""}
            </div>
          </>
        ) : (
          <div className="text-zinc-500">{s.error?.code === "manual_only" ? "No automatic updates for this courier. Open it to paste the latest from the courier page." : "Waiting for the first courier reading."}</div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-zinc-100 pt-3 text-xs text-zinc-500 dark:border-zinc-800">
        {(s.origin || s.destination) && <span>{s.origin ?? "?"} → {s.destination ?? "?"}</span>}
        {s.estimatedDelivery && <span>ETA {eventTime(s.estimatedDelivery, s.country === "IN" ? "Asia/Kolkata" : s.country === "ID" ? "Asia/Jakarta" : null)}</span>}
        <span>Checked {ago(s.lastSuccessfulCheckAt)}</span>
        {attention && <span className="font-medium text-amber-600">Needs attention</span>}
      </div>
    </Link>
  );
}

function AddShipments({ couriers, onAdded }: { couriers: CourierInfo[]; onAdded: () => void }) {
  const [text, setText] = useState("");
  const [countryHint, setCountryHint] = useState("");
  const [courierId, setCourierId] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const count = useMemo(() => text.split(/[\s,;]+/).filter(Boolean).length, [text]);

  const grouped = useMemo(() => {
    const g: Record<string, CourierInfo[]> = { IN: [], ID: [], INTL: [] };
    for (const c of couriers) g[c.country]?.push(c);
    return g;
  }, [couriers]);

  async function submit() {
    setBusy(true);
    setErr(null);
    setResult(null);
    try {
      const r = await api<{ results: { trackingNumber: string; duplicate?: boolean; ambiguous?: boolean; error?: { message: string } }[] }>("track", {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ trackingNumbers: text.split(/[\s,;]+/).filter(Boolean), ...(countryHint ? { countryHint } : {}), ...(courierId ? { courierId } : {}) }),
      });
      const added = r.results.filter((x) => !x.error && !x.duplicate).length;
      const dup = r.results.filter((x) => x.duplicate).length;
      const amb = r.results.filter((x) => x.ambiguous).map((x) => x.trackingNumber);
      const bad = r.results.filter((x) => x.error);
      const parts = [`${added} added`];
      if (dup) parts.push(`${dup} already tracked`);
      if (amb.length) parts.push(`courier unsure for ${amb.join(", ")}, so please check it`);
      if (bad.length) parts.push(`${bad.length} not accepted: ${bad.map((b) => `${b.trackingNumber} (${b.error!.message})`).join("; ")}`);
      setResult(parts.join(" · "));
      if (added || dup) setText("");
      onAdded();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not add.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-5">
      <div className="text-sm font-medium">Add tracking numbers</div>
      <textarea
        className="input mt-3 min-h-20 font-mono"
        placeholder={"Paste one or many, separated by spaces, commas or new lines\nSPXID012345678901\nFMPP1234567890"}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={countryHint} onChange={(e) => setCountryHint(e.target.value)} aria-label="Country">
          <option value="">Country: detect</option>
          <option value="IN">India</option>
          <option value="ID">Indonesia</option>
          <option value="INTL">International</option>
        </select>
        <select className="input w-auto" value={courierId} onChange={(e) => setCourierId(e.target.value)} aria-label="Courier">
          <option value="">Courier: detect</option>
          {(["IN", "ID", "INTL"] as const).map((c) => (
            <optgroup key={c} label={COUNTRY_LABEL[c]}>
              {grouped[c].map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </optgroup>
          ))}
        </select>
        <button className="btn-primary ml-auto" disabled={!count || count > 50 || busy} onClick={submit}>
          {busy ? "Adding…" : count > 1 ? `Track ${count} parcels` : "Track parcel"}
        </button>
      </div>
      {result && <div className="mt-3 text-sm text-zinc-600 dark:text-zinc-300">{result}</div>}
      {err && <div className="mt-3"><Notice tone="red">{err}</Notice></div>}
    </div>
  );
}
