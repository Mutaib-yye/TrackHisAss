/**
 * Runs one check for one shipment: pick the method, call the adapter through the guarded HTTP layer, store the result.
 * Any adapter error is caught and stored as a failure, so one courier breaking never affects another.
 */
import type pg from "pg";
import { getCourier } from "../core/registry.js";
import type { AdapterOutcome } from "../core/types.js";
import { RobotsDisallowed, type AdapterContext } from "../couriers/types.js";
import { fail } from "../couriers/util.js";
import { fetchWithTimeout, HostLimiter, TimeoutError, type FetchLike } from "../net/http.js";
import { RobotsGuard } from "../net/robots.js";
import { chooseMethod, DEFAULT_CONFIG } from "./schedule.js";
import { applyOutcome, getConfigs } from "./service.js";

export interface RunnerDeps {
  fetchImpl?: FetchLike;
  limiter?: HostLimiter;
  robots?: RobotsGuard;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export async function runCheck(db: pg.Pool, shipmentId: string, deps: RunnerDeps = {}): Promise<AdapterOutcome | null> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const limiter = deps.limiter ?? new HostLimiter();
  const robots = deps.robots ?? new RobotsGuard(fetchImpl);
  const env = deps.env ?? process.env;
  const log = deps.log ?? (() => {});

  const row = (await db.query(`SELECT * FROM shipments WHERE id=$1 AND deleted_at IS NULL`, [shipmentId])).rows[0];
  if (!row) return null;
  const courier = getCourier(row.courier_id);
  const cfg = (await getConfigs(db)).get(row.courier_id) ?? DEFAULT_CONFIG;
  const choice = chooseMethod(courier, cfg, env);
  if (!choice.adapter) {
    await db.query(`UPDATE shipments SET next_check_at=NULL, last_error_code='manual_only', last_error_message=$2 WHERE id=$1`, [shipmentId, choice.reason]);
    return fail(row.courier_id ?? "none", "manual_only", choice.reason, false);
  }
  const adapter = choice.adapter;
  const ctx: AdapterContext = {
    env,
    shipment: { phoneLast4: row.phone_last4 ?? null },
    http: async (url, init) => {
      const host = new URL(url).host;
      if (courier?.hosts && !courier.hosts.includes(host)) throw new Error(`Adapter tried to reach an unlisted host: ${host}`);
      if (adapter.method === "public_lookup") {
        const r = await robots.check(url);
        if (!r.allowed) throw new RobotsDisallowed(r.reason);
      }
      return limiter.run(host, () => fetchWithTimeout(url, init, deps.timeoutMs ?? 15_000, fetchImpl));
    },
  };

  const started = performance.now();
  let outcome: AdapterOutcome;
  try {
    outcome = await adapter.track(row.tracking_number, ctx);
  } catch (e) {
    if (e instanceof RobotsDisallowed) outcome = fail(adapter.courierId, "robots_disallowed", `Stopped: ${e.message}.`, false);
    else if (e instanceof TimeoutError) outcome = fail(adapter.courierId, "timeout", e.message, true);
    else outcome = fail(adapter.courierId, "network", e instanceof Error ? e.message.slice(0, 200) : "Network error", true);
  }
  const ms = performance.now() - started;
  await applyOutcome(db, shipmentId, outcome, adapter.method, ms);
  log(outcome.ok ? "check ok" : "check failed", { shipmentId, courier: adapter.courierId, ms: Math.round(ms), ...(outcome.ok ? { events: outcome.events.length } : { code: outcome.code }) });
  return outcome;
}
