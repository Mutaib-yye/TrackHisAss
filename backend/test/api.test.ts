/**
 * End-to-end through the API and the worker against a real Postgres (TEST_DATABASE_URL, default local upt_test).
 * Courier sites are never contacted: every courier answer here is a mock, so this proves the engine, not any courier.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { migrate } from "../src/db/migrate.js";
import { createApiKey } from "../src/api/keys.js";
import { buildApp } from "../src/api/app.js";
import { applyEnvPublicLookups, syncCouriers } from "../src/tracking/service.js";
import { tick } from "../src/worker/worker.js";
import { HostLimiter } from "../src/net/http.js";
import { RobotsGuard } from "../src/net/robots.js";

const url = process.env.TEST_DATABASE_URL || "postgres://upt:upt@localhost:5432/upt_test";
const db = new pg.Pool({ connectionString: url });
let app: Awaited<ReturnType<typeof buildApp>>;
let key = "";
let adminKey = "";

before(async () => {
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
  await syncCouriers(db);
  key = (await createApiKey(db, { userName: "Tester", email: "t@example.test", keyName: "t" })).key;
  adminKey = (await createApiKey(db, { userName: "Tester", email: "t@example.test", keyName: "admin", scopes: ["track", "admin"] })).key;
  app = await buildApp(db);
});
after(async () => {
  await app.close();
  await db.end();
});

const call = (method: string, path: string, body?: unknown, k = key, headers: Record<string, string> = {}) =>
  app.inject({ method: method as any, url: path, payload: body as any, headers: { "x-api-key": k, ...headers } });

test("health needs no key; everything else does", async () => {
  assert.equal((await app.inject({ url: "/api/v1/health" })).statusCode, 200);
  const r = await app.inject({ url: "/api/v1/shipments" });
  assert.equal(r.statusCode, 401);
  assert.equal(r.json().error.code, "unauthorized");
  assert.equal((await call("GET", "/api/v1/shipments", undefined, "upt_wrongwrongwrongwrongwrong")).statusCode, 401);
});

test("add several numbers at once; manual-only couriers get no background job", async () => {
  const r = await call("POST", "/api/v1/track", { trackingNumbers: ["SPXID012345678901", "jp1234567890, EE123456789IN"] });
  assert.equal(r.statusCode, 201);
  const res = r.json().results;
  assert.equal(res.length, 3);
  assert.deepEqual(res.map((x: any) => x.shipment.courier.id), ["spx", "jnt", "india-post"]);
  for (const x of res) {
    assert.equal(x.shipment.status, "UNKNOWN");
    assert.equal(x.shipment.automatic, false);
    assert.equal(x.shipment.error.code, "manual_only");
    assert.equal(x.shipment.lastSuccessfulCheckAt, null); // nothing has been read yet, and nothing pretends otherwise
  }
  const jobs = await db.query("SELECT count(*)::int n FROM tracking_jobs");
  assert.equal(jobs.rows[0].n, 0);
});

test("duplicates are detected, and an Idempotency-Key replays the first answer", async () => {
  const again = await call("POST", "/api/v1/track", { trackingNumber: "JP1234567890" });
  assert.equal(again.json().results[0].duplicate, true);
  const h = { "idempotency-key": "abc-1" };
  const a = await call("POST", "/api/v1/track", { trackingNumber: "IDS1234567890" }, key, h);
  const b = await call("POST", "/api/v1/track", { trackingNumber: "IDS1234567890" }, key, h);
  assert.equal(b.headers["idempotent-replay"], "true");
  assert.deepEqual(a.json(), b.json());
});

test("invalid input gives a consistent error", async () => {
  const r = await call("POST", "/api/v1/track", { trackingNumber: "!!" });
  assert.equal(r.statusCode, 400);
  assert.equal(r.json().results[0].error.code, "invalid_tracking_number");
  const r2 = await call("POST", "/api/v1/track", {});
  assert.equal(r2.json().error.code, "invalid_request");
  assert.equal((await call("GET", "/api/v1/track/not-a-uuid")).statusCode, 400);
});

test("paste fallback builds the timeline and status", async () => {
  const list = (await call("GET", "/api/v1/shipments?q=JP123")).json();
  const id = list.shipments[0].trackingId;
  const r = await call("POST", `/api/v1/track/${id}/paste`, {
    text: "17-12-2026 20:10\nPaket sedang diantar oleh kurir BANDA ACEH\n18 Des 2026 14:05\nPaket telah diterima oleh RINA",
  });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().newEvents, 2);
  assert.equal(r.json().shipment.status, "DELIVERED");
  assert.equal(r.json().shipment.lastSuccessSource, "manual");
  const again = await call("POST", `/api/v1/track/${id}/paste`, { text: "18 Des 2026 14:05\nPaket telah diterima oleh RINA" });
  assert.equal(again.json().newEvents, 0);
  const ev = (await call("GET", `/api/v1/track/${id}/events`)).json().events;
  assert.equal(ev.length, 2);
  assert.equal(ev[0].originalStatus, "Paket telah diterima oleh RINA");
  assert.equal(ev[0].timeZone, "Asia/Jakarta");
});

test("filters, search, stats", async () => {
  const d = (await call("GET", "/api/v1/shipments?group=delivered")).json();
  assert.equal(d.shipments.length, 1);
  assert.equal(d.stats.delivered, 1);
  assert.equal((await call("GET", "/api/v1/shipments?country=IN")).json().shipments.length, 1);
});

test("changing the courier is remembered for the next number of the same shape", async () => {
  const r = await call("POST", "/api/v1/track", { trackingNumber: "123456789012" });
  const s = r.json().results[0].shipment;
  assert.equal(r.json().results[0].ambiguous, true);
  const p = await call("PATCH", `/api/v1/shipments/${s.trackingId}`, { courierId: "tiki", label: "Mom's gift" });
  assert.equal(p.json().shipment.courier.id, "tiki");
  assert.equal(p.json().shipment.label, "Mom's gift");
  const det = (await call("GET", "/api/v1/detect?number=987654321098")).json();
  assert.equal(det.best.courierId, "tiki");
});

test("refresh on a manual-only courier explains why instead of pretending", async () => {
  const s = (await call("GET", "/api/v1/shipments?q=SPXID")).json().shipments[0];
  const r = await call("POST", `/api/v1/track/${s.trackingId}/refresh`);
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().queued, false);
  assert.match(r.json().reason, /paste|terms|automatic/i);
});

test("a public lookup cannot be switched on without a terms review, and only by an admin", async () => {
  assert.equal((await call("PUT", "/api/v1/couriers/ekart/config", { publicLookupEnabled: true })).statusCode, 403);
  const r = await call("PUT", "/api/v1/couriers/ekart/config", { publicLookupEnabled: true }, adminKey);
  assert.equal(r.json().error.code, "terms_not_reviewed");
});

test("worker: Ekart check through robots guard and mock response; failures stay isolated", async () => {
  const ok = await call("PUT", "/api/v1/couriers/ekart/config", { publicLookupEnabled: true, termsReviewed: true, termsNote: "test only" }, adminKey);
  assert.equal(ok.statusCode, 200);
  const add = await call("POST", "/api/v1/track", { trackingNumbers: ["FMPP1234567890", "FMPP9999999999"] });
  const [good, bad] = add.json().results.map((x: any) => x.shipment);
  assert.equal(good.automatic, true);

  const fetchImpl = async (u: string, init?: RequestInit) => {
    if (u.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow: /admin", { status: 200 });
    if (u.includes("/shipmenttrack/")) return new Response('<meta name="csrf-token" content="t">', { status: 200 });
    const body = JSON.parse(String(init?.body));
    if (body.tracking_ids === "FMPP9999999999") return new Response("oops", { status: 502 });
    return new Response(
      JSON.stringify({ [body.tracking_ids]: { shipmentTrackingDetails: [
        { statusDetails: "Shipment picked up", date: Date.parse("2026-12-17T02:30:00Z"), city: "Mumbai" },
        { statusDetails: "Out for delivery", date: Date.parse("2026-12-18T03:45:00Z"), city: "Bengaluru" },
      ] } }),
      { status: 200 },
    );
  };
  const deps = { fetchImpl, limiter: new HostLimiter(0), robots: new RobotsGuard(fetchImpl), env: {} };
  await tick(db, deps, new Map(), 4);
  // Ekart allows one check at a time, so the second job was put back for a few seconds; bring it forward.
  const waiting = await db.query("UPDATE tracking_jobs SET run_at=now() WHERE state='queued' RETURNING id");
  assert.equal(waiting.rowCount, 1);
  await tick(db, deps, new Map(), 4);

  const g = (await call("GET", `/api/v1/track/${good.trackingId}`)).json();
  assert.equal(g.shipment.status, "OUT_FOR_DELIVERY");
  assert.equal(g.events.length, 2);
  assert.equal(g.shipment.lastSuccessSource, "public_lookup");
  const nextMin = (Date.parse(g.shipment.nextCheckAt) - Date.parse(g.shipment.lastSuccessfulCheckAt)) / 60000;
  assert.ok(Math.abs(nextMin - 15) < 0.1, String(nextMin));

  const b = (await call("GET", `/api/v1/track/${bad.trackingId}`)).json();
  assert.equal(b.shipment.status, "UNKNOWN");
  assert.equal(b.shipment.error.code, "network");
  assert.equal(b.shipment.lastSuccessfulCheckAt, null);
  assert.ok(b.shipment.nextCheckAt); // retried later with backoff
  const snaps = await db.query("SELECT ok FROM tracking_snapshots WHERE shipment_id=$1", [bad.trackingId]);
  assert.equal(snaps.rows[0].ok, false);
});

test("worker: robots.txt refusal stops automatic checks", async () => {
  await db.query("UPDATE shipments SET next_check_at=now() - interval '1 minute' WHERE tracking_number='FMPP1234567890'");
  const fetchImpl = async (u: string) =>
    u.endsWith("/robots.txt") ? new Response("User-agent: *\nDisallow: /ekartlogistics-web/", { status: 200 }) : new Response("should not be called", { status: 500 });
  await tick(db, { fetchImpl, limiter: new HostLimiter(0), robots: new RobotsGuard(fetchImpl), env: {} }, new Map(), 4);
  const s = (await db.query("SELECT last_error_code, next_check_at, status FROM shipments WHERE tracking_number='FMPP1234567890'")).rows[0];
  assert.equal(s.last_error_code, "robots_disallowed");
  assert.equal(s.next_check_at, null);
  assert.equal(s.status, "OUT_FOR_DELIVERY"); // earlier real data is kept, not wiped
});

test("ID Express: waits for phone digits, then checks again once they are added (mock responses)", async () => {
  await call("PUT", "/api/v1/couriers/idexpress/config", { publicLookupEnabled: true, termsReviewed: true, termsNote: "test only" }, adminKey);
  const add = await call("POST", "/api/v1/track", { trackingNumbers: ["IDS990000000002"], courierId: "idexpress" });
  const s0 = add.json().results[0].shipment;
  assert.equal(s0.hasPhoneDigits, false);
  const hist = { code: 0, data: [{ waybillNo: "IDS990000000002", scanLineVOS: [{ recordTime: "2026-12-18 02:00:00", operationType: "10", operationBranchName: "BANDA ACEH" }] }] };
  const fetchImpl = async (u: string) => {
    if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
    if (u.includes("/validate/")) return new Response(JSON.stringify({ code: 0, data: { valid: [{ requestNumber: "IDS990000000002" }], invalid: [] } }), { status: 200 });
    if (u.includes("/attest/web/IDS990000000002,4321")) return new Response(JSON.stringify(hist), { status: 200 });
    return new Response(JSON.stringify({ message: "pastikan input sudah sesuai" }), { status: 400 });
  };
  const deps = { fetchImpl, limiter: new HostLimiter(0), robots: new RobotsGuard(fetchImpl), env: {} };
  await tick(db, deps, new Map(), 4);
  let s = (await call("GET", `/api/v1/track/${s0.trackingId}?a=1`)).json().shipment;
  assert.equal(s.error.code, "needs_input");
  assert.equal(s.automatic, false);
  assert.equal((await call("PATCH", `/api/v1/shipments/${s0.trackingId}`, { phoneLast4: "12a4" })).statusCode, 400);
  const p = await call("PATCH", `/api/v1/shipments/${s0.trackingId}`, { phoneLast4: "4321" });
  assert.equal(p.json().shipment.hasPhoneDigits, true);
  assert.ok(!JSON.stringify(p.json()).includes("4321"), "digits are never sent back");
  assert.equal(p.json().shipment.automatic, true);
  await tick(db, deps, new Map(), 4);
  s = (await call("GET", `/api/v1/track/${s0.trackingId}?a=2`)).json().shipment;
  assert.equal(s.status, "DELIVERED");
  assert.equal(s.automatic, false);
});

test("UPT_PUBLIC_LOOKUPS in .env switches lookups on with a recorded note, and refuses without one", async () => {
  await assert.rejects(() => applyEnvPublicLookups(db, { UPT_PUBLIC_LOOKUPS: "ekart" }), /TERMS_NOTE/);
  await call("PUT", "/api/v1/couriers/ekart/config", { termsReviewed: false }, adminKey);
  const r = await applyEnvPublicLookups(db, { UPT_PUBLIC_LOOKUPS: "ekart, bluedart, nope", UPT_PUBLIC_LOOKUPS_TERMS_NOTE: "Owner read Ekart terms on 2026-12-18" });
  assert.deepEqual(r.applied, ["ekart"]);
  assert.deepEqual(r.skipped, ["bluedart", "nope"]);
  const cfg = (await db.query("SELECT public_lookup_enabled, terms_reviewed_at, terms_note FROM integration_configs WHERE courier_id='ekart'")).rows[0];
  assert.equal(cfg.public_lookup_enabled, true);
  assert.ok(cfg.terms_reviewed_at);
  assert.equal(cfg.terms_note, "Owner read Ekart terms on 2026-12-18");
});

test("rate limit per key", async () => {
  await db.query("UPDATE api_keys SET rate_limit_per_min=3 WHERE key_hash IS NOT NULL");
  const { key: k2 } = await createApiKey(db, { userName: "Other", keyName: "rl" });
  await db.query("UPDATE api_keys SET rate_limit_per_min=3 WHERE prefix=$1", [k2.slice(0, 10)]);
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await call("GET", "/api/v1/couriers", undefined, k2)).statusCode);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
});

test("other users cannot see my shipments; delete removes from list", async () => {
  const { key: k3 } = await createApiKey(db, { userName: "Stranger", keyName: "x" });
  const mine = (await call("GET", "/api/v1/shipments")).json().shipments[0];
  assert.equal((await call("GET", `/api/v1/track/${mine.trackingId}`, undefined, k3)).statusCode, 404);
  assert.equal((await call("DELETE", `/api/v1/shipments/${mine.trackingId}`)).statusCode, 204);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await call("GET", `/api/v1/track/${mine.trackingId}?x=1`)).statusCode, 404);
});

test("metrics and couriers list", async () => {
  const c = (await call("GET", "/api/v1/couriers", undefined, adminKey)).json();
  assert.ok(c.couriers.find((x: any) => x.id === "bluedart" && x.automaticNow === null));
  assert.equal(c.statuses.length, 18);
  const m = (await call("GET", "/api/v1/metrics", undefined, adminKey)).json();
  assert.ok(m.latencyMs);
});
