/**
 * In-memory request limits per API key: a per-minute token bucket and a daily quota. In-memory is enough for one API
 * process; a multi-instance deployment would move these counters to Redis (documented, not built).
 */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  private daily = new Map<string, { day: string; n: number }>();
  constructor(private now = () => Date.now()) {}

  check(keyId: string, perMin: number, perDay: number): { ok: true } | { ok: false; code: "rate_limited" | "quota_exceeded"; retryAfterSec: number } {
    const t = this.now();
    const day = new Date(t).toISOString().slice(0, 10);
    const d = this.daily.get(keyId);
    if (d && d.day === day && d.n >= perDay) {
      const midnight = Date.parse(day + "T00:00:00Z") + 86_400_000;
      return { ok: false, code: "quota_exceeded", retryAfterSec: Math.ceil((midnight - t) / 1000) };
    }
    const b = this.buckets.get(keyId) ?? { tokens: perMin, at: t };
    b.tokens = Math.min(perMin, b.tokens + ((t - b.at) / 60_000) * perMin);
    b.at = t;
    if (b.tokens < 1) {
      this.buckets.set(keyId, b);
      return { ok: false, code: "rate_limited", retryAfterSec: Math.ceil(((1 - b.tokens) / perMin) * 60) };
    }
    b.tokens -= 1;
    this.buckets.set(keyId, b);
    this.daily.set(keyId, d && d.day === day ? { day, n: d.n + 1 } : { day, n: 1 });
    return { ok: true };
  }
}

/** Remembers responses to POSTs sent with an Idempotency-Key header for 10 minutes, so a double submit creates nothing twice. */
export class IdempotencyCache {
  private m = new Map<string, { at: number; status: number; body: unknown }>();
  constructor(private ttlMs = 600_000, private now = () => Date.now()) {}
  get(k: string) {
    const v = this.m.get(k);
    if (!v) return null;
    if (this.now() - v.at > this.ttlMs) {
      this.m.delete(k);
      return null;
    }
    return v;
  }
  set(k: string, status: number, body: unknown) {
    if (this.m.size > 5000) for (const [key, v] of this.m) if (this.now() - v.at > this.ttlMs) this.m.delete(key);
    this.m.set(k, { at: this.now(), status, body });
  }
}

/** Latency samples per route for /metrics (p50/p95/p99 over the last 1000 requests per route). */
export class LatencyStats {
  private samples = new Map<string, number[]>();
  record(route: string, ms: number) {
    const a = this.samples.get(route) ?? [];
    a.push(ms);
    if (a.length > 1000) a.shift();
    this.samples.set(route, a);
  }
  summary() {
    const out: Record<string, { count: number; p50: number; p95: number; p99: number }> = {};
    for (const [route, a] of this.samples) {
      const s = [...a].sort((x, y) => x - y);
      const q = (p: number) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] * 10) / 10;
      out[route] = { count: s.length, p50: q(0.5), p95: q(0.95), p99: q(0.99) };
    }
    return out;
  }
}
