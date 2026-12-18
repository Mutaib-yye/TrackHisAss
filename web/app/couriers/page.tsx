"use client";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { COUNTRY_LABEL } from "@/lib/format";
import type { CourierInfo } from "@/lib/types";
import { CourierMark, Notice } from "@/components/ui";

const CLASS_LABEL: Record<string, string> = {
  NO_API_KEY_REQUIRED: "No key needed",
  OPTIONAL_API: "Optional API key",
  API_REQUIRED: "API key required",
  PARTIALLY_SUPPORTED: "Paste only",
  UNSUPPORTED: "Not trackable by number",
};
const TEST_LABEL: Record<string, string> = {
  implemented: "Built, not tested live",
  mock_tested: "Tested with sample data",
  live_tested: "Tested live",
  requires_credentials: "Needs credentials",
  restricted: "Restricted by courier",
  unavailable: "Unavailable",
};

export default function CouriersPage() {
  const [list, setList] = useState<CourierInfo[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api<{ couriers: CourierInfo[] }>("couriers").then((r) => setList(r.couriers)).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Couriers</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-500">
          What each courier supports today. A courier only gets automatic updates through its official API with your key, or through a public lookup you switched on after reading its terms. Every courier can be tracked by pasting from its own page.
        </p>
      </div>
      {err && <Notice tone="red">{err}</Notice>}
      {(["IN", "ID", "INTL"] as const).map((country) => (
        <section key={country} className="card overflow-hidden">
          <div className="border-b border-zinc-100 px-5 py-3 text-sm font-medium dark:border-zinc-800">{COUNTRY_LABEL[country]}</div>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {list?.filter((c) => c.country === country).map((c) => <Row key={c.id} c={c} onChange={load} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

function Row({ c, onChange }: { c: CourierInfo; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const hasPublic = c.methods.includes("public_lookup");
  return (
    <div className="px-5 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <CourierMark id={c.id} name={c.name} size={32} />
        <div className="min-w-40 flex-1">
          <div className="font-medium">{c.name}</div>
          <div className="text-xs text-zinc-500">{CLASS_LABEL[c.keyClass]} · {TEST_LABEL[c.testState]}</div>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${c.automaticNow ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"}`}>
          {c.automaticNow ? `Automatic (${c.automaticNow === "official_api" ? "API" : "public lookup"})` : "Paste only"}
        </span>
        {c.trackingPage && <a className="btn" href={c.trackingPage} target="_blank" rel="noopener noreferrer">Courier page ↗</a>}
        <button className="btn" onClick={() => setOpen(!open)}>{open ? "Hide" : "Details"}</button>
      </div>
      {open && (
        <div className="mt-3 space-y-3 pl-11 text-sm">
          <p className="text-zinc-600 dark:text-zinc-300">{c.notes}</p>
          {c.automaticReason && <p className="text-zinc-500">{c.automaticReason}</p>}
          {c.credentialsPresent.length > 0 && (
            <p className="text-zinc-500">Credentials: {c.credentialsPresent.map((k) => `${k.name} ${k.set ? "set" : "not set"}`).join(", ")} (set on the server, never here).</p>
          )}
          {hasPublic && (
            <div className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
              <div className="font-medium">Public lookup</div>
              <p className="mt-1 text-zinc-500">
                {c.publicLookupEnabled ? `On. Terms reviewed ${c.termsReviewedAt ? new Date(c.termsReviewedAt).toLocaleDateString() : ""}.` : "Off. Read the courier's terms of use first. Switch it on only if they allow automated tracking lookups."}
              </p>
              {!c.publicLookupEnabled ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <input className="input max-w-md" placeholder="What you checked, e.g. read terms page on 18 Dec, no ban on automated lookups" value={note} onChange={(e) => setNote(e.target.value)} />
                  <button
                    className="btn-primary"
                    disabled={note.trim().length < 10}
                    onClick={async () => {
                      try {
                        await api(`couriers/${c.id}/config`, { method: "PUT", body: JSON.stringify({ termsReviewed: true, termsNote: note, publicLookupEnabled: true }) });
                        setMsg("Switched on.");
                        onChange();
                      } catch (e) {
                        setMsg(e instanceof ApiError && e.status === 403 ? "This needs an admin key in the web app's settings." : e instanceof Error ? e.message : "Failed.");
                      }
                    }}
                  >
                    I reviewed the terms, switch on
                  </button>
                </div>
              ) : (
                <button
                  className="btn mt-2"
                  onClick={async () => {
                    await api(`couriers/${c.id}/config`, { method: "PUT", body: JSON.stringify({ publicLookupEnabled: false }) }).catch((e) => setMsg(e.message));
                    onChange();
                  }}
                >
                  Switch off
                </button>
              )}
              {msg && <p className="mt-2 text-zinc-500">{msg}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
