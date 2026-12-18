/**
 * Outbound HTTP for adapters. Identifies itself honestly, never pretends to be a browser, enforces timeouts and a
 * minimum gap between requests to the same host, and runs one request per host at a time.
 */
export const USER_AGENT = process.env.UPT_USER_AGENT || "UniversalParcelTracker/0.1 (self-hosted personal tracker)";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class TimeoutError extends Error {
  constructor(public url: string, public ms: number) {
    super(`Request to ${new URL(url).host} took longer than ${ms} ms`);
  }
}

export async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 15_000, fetchImpl: FetchLike = fetch): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetchImpl(url, {
      ...init,
      headers: { "User-Agent": USER_AGENT, ...(init.headers as Record<string, string> | undefined) },
      signal: ctrl.signal,
      redirect: "follow",
    });
  } catch (e) {
    if (ctrl.signal.aborted) throw new TimeoutError(url, ms);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Serialises calls per host with a minimum gap between them. In-process; the worker is a single process. */
export class HostLimiter {
  private chains = new Map<string, Promise<unknown>>();
  private last = new Map<string, number>();
  constructor(private minGapMs = Number(process.env.UPT_HOST_MIN_GAP_MS || 5000), private now = () => Date.now()) {}

  run<T>(host: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(host) || Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const wait = (this.last.get(host) || 0) + this.minGapMs - this.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        try {
          return await fn();
        } finally {
          this.last.set(host, this.now());
        }
      });
    this.chains.set(host, next);
    return next;
  }
}
