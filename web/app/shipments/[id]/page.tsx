"use client";
import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { ago, COUNTRY_FLAG, COUNTRY_LABEL, eventTime, SOURCE_LABEL } from "@/lib/format";
import type { CourierInfo, Shipment, TrackingEvent } from "@/lib/types";
import { CopyButton, CourierMark, Notice, Progress, StatusBadge } from "@/components/ui";

export default function ShipmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [s, setS] = useState<Shipment | null>(null);
  const [events, setEvents] = useState<TrackingEvent[]>([]);
  const [couriers, setCouriers] = useState<CourierInfo[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ shipment: Shipment; events: TrackingEvent[] }>(`track/${id}`);
      setS(r.shipment);
      const ev = await api<{ events: TrackingEvent[] }>(`track/${id}/events?limit=500`);
      setEvents(ev.events);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load.");
    }
  }, [id]);

  useEffect(() => {
    load();
    const iv = setInterval(load, 20_000);
    api<{ couriers: CourierInfo[] }>("couriers").then((r) => setCouriers(r.couriers)).catch(() => {});
    return () => clearInterval(iv);
  }, [load]);

  if (err && !s) return <Notice tone="red">{err}</Notice>;
  if (!s) return <div className="text-sm text-zinc-500">Loading…</div>;

  const refresh = async () => {
    const r = await api<{ queued: boolean; reason: string | null }>(`track/${id}/refresh`, { method: "POST" });
    setMsg(r.queued ? "Check queued. New events show up here once the courier answers." : r.reason);
    setTimeout(load, 4000);
  };

  return (
    <div className="space-y-6">
      <Link href="/" className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">← All shipments</Link>

      <div className="card p-6">
        <div className="flex flex-wrap items-start gap-4">
          <CourierMark id={s.courier?.id} name={s.courier?.name} size={48} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-semibold tracking-tight">{s.label || s.trackingNumber}</h1>
              <StatusBadge status={s.status} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-zinc-500">
              <span className="font-mono">{s.trackingNumber}</span>
              <span>·</span>
              <span>{s.courier?.name ?? "Courier not set"}{s.courierSource === "detected" && s.detectionConfidence !== null ? ` (detected, ${Math.round(s.detectionConfidence * 100)}% sure)` : ""}</span>
              {s.country && <><span>·</span><span>{COUNTRY_FLAG[s.country]} {COUNTRY_LABEL[s.country]}</span></>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={s.trackingNumber} label="Copy number" />
            {s.courier?.trackingPage && <a className="btn" href={s.courier.trackingPage} target="_blank" rel="noopener noreferrer">Open courier page ↗</a>}
            <button className="btn" onClick={refresh}>Refresh</button>
          </div>
        </div>
        <div className="mt-6"><Progress status={s.status} /></div>
        <div className="mt-2 flex justify-between text-[11px] text-zinc-400"><span>Label</span><span>Picked up</span><span>In transit</span><span>Out for delivery</span><span>Delivered</span></div>

        <dl className="mt-6 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <Fact label="Last courier event" value={s.lastCourierEventAt ? eventTime(s.lastCourierEventAt, s.lastEvent?.timeZone ?? null) : "None yet"} />
          <Fact label="Last successful check" value={s.lastSuccessfulCheckAt ? `${ago(s.lastSuccessfulCheckAt)} · ${SOURCE_LABEL[s.lastSuccessSource ?? ""] ?? ""}` : "Never"} />
          <Fact label="Last attempt" value={ago(s.lastCheckAttemptAt)} />
          <Fact label="Next automatic check" value={s.automatic && s.nextCheckAt ? ago(s.nextCheckAt) : "Off"} />
          {(s.origin || s.destination) && <Fact label="Route" value={`${s.origin ?? "?"} → ${s.destination ?? "?"}`} />}
          {s.estimatedDelivery && <Fact label="Courier's ETA" value={eventTime(s.estimatedDelivery, s.country === "IN" ? "Asia/Kolkata" : s.country === "ID" ? "Asia/Jakarta" : null)} />}
          {s.originalStatus && <Fact label="Courier's own status" value={s.originalStatus} />}
        </dl>
        <p className="mt-4 text-xs text-zinc-400">This page shows stored data. It is only as new as the last successful check above.</p>
      </div>

      {msg && <Notice tone="blue">{msg}</Notice>}
      {s.stale && <Notice tone="amber">No new courier event for over 3 days. The parcel may be stuck; check with the courier or seller.</Notice>}
      {s.suspicious.length > 0 && <Notice tone="amber"><b>Odd sequence:</b> {s.suspicious.join(" ")} The courier's data may be wrong; the status is not changed for it.</Notice>}
      {s.error && s.error.code !== "manual_only" && (
        <Notice tone="red"><b>Last check failed:</b> {s.error.message} ({s.error.consecutiveFailures} in a row, {ago(s.error.at)}). Earlier data below is kept.</Notice>
      )}

      <PasteBox s={s} onDone={(m) => { setMsg(m); load(); }} />

      <div className="card p-6">
        <h2 className="font-medium">Timeline</h2>
        {events.length === 0 ? (
          <p className="mt-3 text-sm text-zinc-500">No events yet. Nothing is shown until the courier reports something or you paste it.</p>
        ) : (
          <ol className="relative mt-5 space-y-6 border-l border-zinc-200 pl-6 dark:border-zinc-800">
            {events.map((e, i) => (
              <li key={i} className="relative">
                <span className={`absolute -left-[31px] top-1 h-3 w-3 rounded-full ring-4 ring-white dark:ring-zinc-900 ${i === 0 ? "bg-zinc-900 dark:bg-white" : "bg-zinc-300 dark:bg-zinc-700"}`} />
                <div className="flex flex-wrap items-center gap-2">
                  <div className={`text-sm ${i === 0 ? "font-medium" : ""}`}>{e.description}</div>
                  <StatusBadge status={e.status} />
                </div>
                <div className="mt-0.5 text-xs text-zinc-500">
                  {eventTime(e.occurredAt, e.timeZone)}{e.location ? ` · ${e.location}` : ""} · from {SOURCE_LABEL[e.source] ?? e.source}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      <EditBox s={s} couriers={couriers} onSaved={load} onDeleted={() => router.push("/")} />
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 font-medium">{value}</dd>
    </div>
  );
}

function PasteBox({ s, onDone }: { s: Shipment; onDone: (m: string) => void }) {
  const manualOnly = s.error?.code === "manual_only";
  const [open, setOpen] = useState(manualOnly);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="card p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-medium">Paste from the courier page</h2>
          <p className="mt-1 text-sm text-zinc-500">
            {manualOnly ? s.error!.message + " " : ""}Open the courier page, type the number, select the tracking history and paste it here. Lines with a date become events.
          </p>
        </div>
        {!open && <button className="btn" onClick={() => setOpen(true)}>Paste result</button>}
      </div>
      {open && (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton text={s.trackingNumber} label="1. Copy number" />
            {s.courier?.trackingPage && <a className="btn" href={s.courier.trackingPage} target="_blank" rel="noopener noreferrer">2. Open {s.courier.name} ↗</a>}
          </div>
          <textarea className="input mt-3 min-h-32 font-mono text-xs" placeholder={"3. Paste here, for example:\n18 Dec 2026 14:05\nPaket telah diterima oleh RINA"} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="mt-3 flex justify-end">
            <button
              className="btn-primary"
              disabled={!text.trim() || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await api<{ parsedEvents: number; newEvents: number; skippedLines: number }>(`track/${s.trackingId}/paste`, { method: "POST", body: JSON.stringify({ text }) });
                  onDone(r.parsedEvents === 0 ? "No dated lines were found in what you pasted, so nothing was added." : `Read ${r.parsedEvents} events, ${r.newEvents} new.`);
                  if (r.parsedEvents) setText("");
                } catch (e) {
                  onDone(e instanceof Error ? e.message : "Could not read that.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Reading…" : "Add to timeline"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function EditBox({ s, couriers, onSaved, onDeleted }: { s: Shipment; couriers: CourierInfo[]; onSaved: () => void; onDeleted: () => void }) {
  const [label, setLabel] = useState(s.label ?? "");
  const [notes, setNotes] = useState(s.notes ?? "");
  const [courierId, setCourierId] = useState(s.courier?.id ?? "");
  const [phone, setPhone] = useState("");
  const [info, setInfo] = useState<string | null>(null);
  const candidates = s.detectionCandidates.filter((c) => c.courierId !== s.courier?.id);

  return (
    <div className="card space-y-4 p-6">
      <h2 className="font-medium">Details</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm">
          <span className="text-zinc-500">Name</span>
          <input className="input mt-1" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Birthday gift" />
        </label>
        <label className="text-sm">
          <span className="text-zinc-500">Courier</span>
          <select className="input mt-1" value={courierId} onChange={(e) => setCourierId(e.target.value)}>
            {!s.courier && <option value="">Choose a courier</option>}
            {couriers.map((c) => <option key={c.id} value={c.id}>{c.name} ({COUNTRY_LABEL[c.country]})</option>)}
          </select>
          {candidates.length > 0 && (
            <span className="mt-1 block text-xs text-zinc-500">Other possible couriers: {candidates.map((c) => couriers.find((x) => x.id === c.courierId)?.name ?? c.courierId).join(", ")}</span>
          )}
        </label>
      </div>
      {courierId === "idexpress" && (
        <label className="block text-sm">
          <span className="text-zinc-500">Last 4 digits of the recipient's or sender's phone {s.hasPhoneDigits ? "(saved; type new ones to replace)" : ""}</span>
          <input className="input mt-1 w-32" inputMode="numeric" maxLength={4} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} placeholder="1234" />
          <span className="mt-1 block text-xs text-zinc-500">ID Express's own tracker asks for these before it shows a parcel. Only these 4 digits are stored.</span>
        </label>
      )}
      <label className="block text-sm">
        <span className="text-zinc-500">Notes</span>
        <textarea className="input mt-1 min-h-16" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {courierId && courierId !== s.courier?.id && <Notice tone="amber">Changing the courier clears the current timeline (it came from the other courier) and starts again. Raw answers are kept.</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="btn-primary"
          onClick={async () => {
            if (phone && phone.length !== 4) return setInfo("Type exactly 4 digits.");
            try {
              await api(`shipments/${s.trackingId}`, {
                method: "PATCH",
                body: JSON.stringify({
                  label: label || null,
                  notes: notes || null,
                  ...(courierId && courierId !== s.courier?.id ? { courierId } : {}),
                  ...(phone ? { phoneLast4: phone } : {}),
                }),
              });
            } catch (e) {
              return setInfo(e instanceof Error ? e.message : "Could not save.");
            }
            setPhone("");
            setInfo("Saved.");
            onSaved();
          }}
        >
          Save
        </button>
        {info && <span className="text-sm text-zinc-500">{info}</span>}
        <button
          className="btn ml-auto text-rose-600"
          onClick={async () => {
            if (!confirm(`Stop tracking ${s.trackingNumber}?`)) return;
            await api(`shipments/${s.trackingId}`, { method: "DELETE" });
            onDeleted();
          }}
        >
          Delete
        </button>
      </div>
      <p className="text-xs text-zinc-400">Added {new Date(s.createdAt).toLocaleString()}. No map is shown: couriers don't share real coordinates, and a guessed map would be made up.</p>
    </div>
  );
}
