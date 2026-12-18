/**
 * When to look again, and which automatic method (if any) a courier has right now. Pure functions, easy to test.
 */
import { isTerminal } from "../core/status.js";
import type { CourierDef } from "../core/registry.js";
import type { Status } from "../core/types.js";
import { adaptersFor } from "../couriers/index.js";
import type { CourierAdapter } from "../couriers/types.js";

const envMin = (name: string, dflt: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : dflt;
};

export const intervals = () => ({
  activeMin: envMin("UPT_INTERVAL_ACTIVE_MIN", 30),
  outForDeliveryMin: envMin("UPT_INTERVAL_OFD_MIN", 15),
  exceptionMin: envMin("UPT_INTERVAL_EXCEPTION_MIN", 60),
  unknownMin: envMin("UPT_INTERVAL_UNKNOWN_MIN", 60),
  backoffBaseMin: envMin("UPT_BACKOFF_BASE_MIN", 30),
  backoffMaxMin: envMin("UPT_BACKOFF_MAX_MIN", 720),
  staleHours: envMin("UPT_STALE_HOURS", 72),
});

export interface CourierConfig {
  public_lookup_enabled: boolean;
  terms_reviewed_at: string | Date | null;
  official_api_enabled: boolean;
  max_concurrency: number;
  exception_interval_min: number | null;
}

export const DEFAULT_CONFIG: CourierConfig = {
  public_lookup_enabled: false,
  terms_reviewed_at: null,
  official_api_enabled: true,
  max_concurrency: 1,
  exception_interval_min: null,
};

export type MethodChoice = { adapter: CourierAdapter } | { adapter: null; reason: string };

/**
 * Official API first when its credentials are set and it is enabled; otherwise a public lookup, but only when the owner
 * switched it on AND recorded a terms review. Otherwise nothing automatic: the courier is manual-only.
 */
export function chooseMethod(courier: CourierDef | undefined, cfg: CourierConfig, env: Record<string, string | undefined>): MethodChoice {
  if (!courier) return { adapter: null, reason: "No courier chosen for this number yet." };
  const adapters = adaptersFor(courier.id);
  const official = adapters.find((a) => a.method === "official_api");
  if (official && cfg.official_api_enabled && (official.credentialEnv || []).every((k) => env[k])) return { adapter: official };
  const pub = adapters.find((a) => a.method === "public_lookup");
  if (pub && cfg.public_lookup_enabled && cfg.terms_reviewed_at) return { adapter: pub };
  if (pub) return { adapter: null, reason: `${courier.name} lookup is off until its terms are reviewed and it is switched on.` };
  if (official) return { adapter: null, reason: `${courier.name} needs ${official.credentialEnv?.join(", ")} for automatic updates.` };
  return { adapter: null, reason: `${courier.name} has no automatic method. Open the courier page and paste the result.` };
}

/** Next check after a successful read. null = stop (finished shipments). */
export function nextCheckAfterSuccess(status: Status, now: Date, cfg: CourierConfig, courier?: CourierDef): Date | null {
  if (isTerminal(status)) return null;
  const iv = intervals();
  let min = iv.activeMin;
  if (status === "OUT_FOR_DELIVERY") min = iv.outForDeliveryMin;
  else if (["EXCEPTION", "DELIVERY_ATTEMPTED", "DELIVERY_FAILED", "CUSTOMS_HOLD"].includes(status))
    min = cfg.exception_interval_min ?? courier?.exceptionIntervalMin ?? iv.exceptionMin;
  else if (status === "UNKNOWN") min = iv.unknownMin;
  return new Date(now.getTime() + min * 60_000);
}

/** Exponential backoff after a failure: base × 2^(n-1), capped. null = do not retry automatically. */
export function nextCheckAfterFailure(failures: number, retryable: boolean, now: Date): Date | null {
  if (!retryable) return null;
  const iv = intervals();
  const min = Math.min(iv.backoffBaseMin * 2 ** Math.max(0, failures - 1), iv.backoffMaxMin);
  return new Date(now.getTime() + min * 60_000);
}

export function isStale(status: Status, lastEventAt: Date | null, createdAt: Date, now: Date): boolean {
  if (isTerminal(status)) return false;
  const ref = lastEventAt ?? createdAt;
  return now.getTime() - ref.getTime() > intervals().staleHours * 3600_000;
}
