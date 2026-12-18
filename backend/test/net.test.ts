import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowed, parseRobots, RobotsGuard } from "../src/net/robots.js";
import { fetchWithTimeout, HostLimiter, TimeoutError } from "../src/net/http.js";

test("robots rules: longest match, wildcards, query strings", () => {
  const rules = parseRobots(`User-agent: *\nDisallow: /track/package/\nDisallow: /*?\nAllow: /track/package/public\n\nUser-agent: Googlebot\nDisallow: /`);
  assert.equal(isAllowed(rules, "/track/package/123"), false);
  assert.equal(isAllowed(rules, "/track/package/public"), true);
  assert.equal(isAllowed(rules, "/id-id/tracking?id=1"), false);
  assert.equal(isAllowed(rules, "/about"), true);
});

test("our own agent group wins over *", () => {
  const rules = parseRobots(`User-agent: *\nAllow: /\n\nUser-agent: UniversalParcelTracker\nDisallow: /ws/`);
  assert.equal(isAllowed(rules, "/ws/getTrackingDetails"), false);
});

const resp = (status: number, body = "") => new Response(body, { status });

test("missing robots.txt allows; 5xx and network failure deny", async () => {
  assert.equal((await new RobotsGuard(async () => resp(404)).check("https://a.example/x")).allowed, true);
  assert.equal((await new RobotsGuard(async () => resp(503)).check("https://a.example/x")).allowed, false);
  assert.equal((await new RobotsGuard(async () => { throw new Error("down"); }).check("https://a.example/x")).allowed, false);
  assert.equal((await new RobotsGuard(async () => resp(403)).check("https://a.example/x")).allowed, false);
});

test("robots.txt is cached per host", async () => {
  let calls = 0;
  const g = new RobotsGuard(async () => { calls++; return resp(200, "User-agent: *\nDisallow: /no"); });
  await g.check("https://b.example/yes");
  await g.check("https://b.example/no");
  assert.equal(calls, 1);
});

test("slow requests time out", async () => {
  const slow = (_u: string, init?: RequestInit) =>
    new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted"))));
  await assert.rejects(fetchWithTimeout("https://slow.example/", {}, 50, slow), TimeoutError);
});

test("requests sent with an honest user agent", async () => {
  let ua = "";
  await fetchWithTimeout("https://x.example/", {}, 1000, async (_u, init) => { ua = (init?.headers as any)["User-Agent"]; return resp(200); });
  assert.match(ua, /UniversalParcelTracker/);
});

test("host limiter spaces and serialises calls", async () => {
  const lim = new HostLimiter(40);
  const times: number[] = [];
  await Promise.all([1, 2, 3].map(() => lim.run("h", async () => { times.push(Date.now()); })));
  assert.ok(times[1] - times[0] >= 35 && times[2] - times[1] >= 35, JSON.stringify(times));
});
