import type { AdapterOutcome, IntegrationMethod } from "../core/types.js";

/** What the runner hands an adapter. `http` is already wrapped with timeouts, per-host limits and, for public lookups, robots checks. */
export interface AdapterContext {
  http: (url: string, init?: RequestInit) => Promise<Response>;
  env: Record<string, string | undefined>;
  /** Extra details a courier's own page asks the visitor for, supplied by the owner (e.g. ID Express: last 4 phone digits). */
  shipment?: { phoneLast4?: string | null };
}

export interface CourierAdapter {
  courierId: string;
  method: Exclude<IntegrationMethod, "manual">;
  /** Env var names this adapter needs. If any is missing the adapter is not used. */
  credentialEnv?: string[];
  track(trackingNumber: string, ctx: AdapterContext): Promise<AdapterOutcome>;
}

/** Thrown by ctx.http when robots.txt says no. The runner turns it into a robots_disallowed failure. */
export class RobotsDisallowed extends Error {}
