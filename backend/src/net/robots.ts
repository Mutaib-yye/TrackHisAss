/**
 * robots.txt guard, checked before every automatic request to a courier site.
 * - 404/410: no rules, allowed. 401/403: treated as "keep out". 5xx or unreachable: not allowed for now (retried later).
 * - Rules for our own agent token win over "*". Longest matching path wins; Allow wins a tie. Supports * and $.
 * - Cached 24 hours per host.
 */
import { fetchWithTimeout, type FetchLike } from "./http.js";

const AGENT_TOKEN = "universalparceltracker";
const TTL_MS = 24 * 3600_000;

interface Rule {
  allow: boolean;
  path: string;
}
interface Entry {
  rules: Rule[] | "allow_all" | "deny_all";
  fetchedAt: number;
}

export function parseRobots(txt: string, agentToken = AGENT_TOKEN): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let cur: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && cur) {
      lastWasAgent = false;
      if (key === "disallow" && val === "") continue; // empty Disallow = allow everything
      cur.rules.push({ allow: key === "allow", path: val });
    } else {
      lastWasAgent = false;
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agentToken.includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  return chosen.flatMap((g) => g.rules);
}

function ruleMatches(path: string, pattern: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern).replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp("^" + body + (anchored ? "$" : "")).test(path);
}

export function isAllowed(rules: Rule[], pathWithQuery: string): boolean {
  let best: Rule | null = null;
  for (const r of rules) {
    if (!ruleMatches(pathWithQuery, r.path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

export class RobotsGuard {
  private cache = new Map<string, Entry>();
  constructor(private fetchImpl: FetchLike = fetch, private now = () => Date.now()) {}

  async check(url: string): Promise<{ allowed: boolean; reason: string }> {
    const u = new URL(url);
    let entry = this.cache.get(u.host);
    if (!entry || this.now() - entry.fetchedAt > TTL_MS) {
      entry = await this.load(u);
      // Do not cache temporary failures for long: retry after 10 minutes.
      if (entry.rules === "deny_all" && (entry as Entry & { temporary?: boolean }).temporary) entry.fetchedAt = this.now() - TTL_MS + 600_000;
      this.cache.set(u.host, entry);
    }
    if (entry.rules === "allow_all") return { allowed: true, reason: "no robots.txt" };
    if (entry.rules === "deny_all") return { allowed: false, reason: "robots.txt unavailable or access refused" };
    const ok = isAllowed(entry.rules, u.pathname + u.search);
    return { allowed: ok, reason: ok ? "allowed by robots.txt" : "disallowed by robots.txt" };
  }

  private async load(u: URL): Promise<Entry & { temporary?: boolean }> {
    try {
      const res = await fetchWithTimeout(`${u.protocol}//${u.host}/robots.txt`, {}, 10_000, this.fetchImpl);
      if (res.status === 404 || res.status === 410) return { rules: "allow_all", fetchedAt: this.now() };
      if (res.status === 401 || res.status === 403) return { rules: "deny_all", fetchedAt: this.now() };
      if (!res.ok) return { rules: "deny_all", fetchedAt: this.now(), temporary: true };
      return { rules: parseRobots(await res.text()), fetchedAt: this.now() };
    } catch {
      return { rules: "deny_all", fetchedAt: this.now(), temporary: true };
    }
  }
}
