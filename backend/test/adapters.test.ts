import { test } from "node:test";
import assert from "node:assert/strict";
import { ekartAdapter } from "../src/couriers/india/ekart.js";
import { idexpressAdapter } from "../src/couriers/indonesia/idexpress.js";
import { delhiveryAdapter, parseDelhivery } from "../src/couriers/india/delhivery.js";
import { dhlAdapter, parseDhl } from "../src/couriers/intl/dhl.js";
import type { AdapterContext } from "../src/couriers/types.js";

const ctx = (status: number, body: string, env: Record<string, string> = {}): AdapterContext => ({
  env,
  http: async () => new Response(body, { status }),
});

const PAGE_HTML = '<html><head><meta name="csrf-token" content="tok123"></head><body></body></html>';
function ekartCtx(apiStatus: number, apiBody: string, pageHtml = PAGE_HTML): { ctx: AdapterContext; calls: { url: string; init?: RequestInit }[] } {
  const calls: { url: string; init?: RequestInit }[] = [];
  return {
    calls,
    ctx: {
      env: {},
      http: async (url, init) => {
        calls.push({ url, init });
        if (url.includes("/shipmenttrack/")) return new Response(pageHtml, { status: 200, headers: [["set-cookie", "sid=abc; Path=/; HttpOnly"], ["set-cookie", "x=1; Path=/"]] });
        return new Response(apiStatus === 205 ? null : apiBody, { status: apiStatus });
      },
    },
  };
}

test("Ekart: page session then JSON feed; epoch scans become events newest first (mock response)", async () => {
  const body = JSON.stringify({
    FMPP1234567890: {
      shipmentTrackingDetails: [
        { statusDetails: "Shipment Created", date: Date.parse("2026-12-16T05:00:00Z"), city: "Mumbai" },
        { statusDetails: "Out For Delivery", date: Date.parse("2026-12-18T03:45:00Z"), city: "Bengaluru" },
        { statusDetails: "no time here", date: "yesterday", city: "X" },
      ],
      expectedDeliveryDate: Date.parse("2026-12-18T12:00:00Z"),
    },
  });
  const { ctx, calls } = ekartCtx(200, body);
  const r = await ekartAdapter.track("FMPP1234567890", ctx);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.events.length, 2, "a scan without a readable time is not turned into an event");
    assert.equal(r.events[0].status, "OUT_FOR_DELIVERY");
    assert.equal(r.events[0].occurredAt, "2026-12-18T03:45:00.000Z");
    assert.equal(r.events[0].location, "Bengaluru");
    assert.equal(r.estimatedDelivery, "2026-12-18T12:00:00.000Z");
  }
  assert.equal(calls.length, 2);
  const h = calls[1].init!.headers as Record<string, string>;
  assert.equal(h["csrf-token"], "tok123");
  assert.equal(h.Cookie, "sid=abc; x=1");
  assert.deepEqual(JSON.parse(String(calls[1].init!.body)), { tracking_ids: "FMPP1234567890" });
});

test("Ekart: unknown shapes, other numbers, missing token, CAPTCHA pages and limits are reported, never guessed", async () => {
  const u = await ekartAdapter.track("FMPP1", ekartCtx(200, JSON.stringify({ FMPP1: { foo: 1 } })).ctx);
  assert.equal(!u.ok && u.code, "unrecognized_response");
  const other = await ekartAdapter.track("FMPP1", ekartCtx(200, JSON.stringify({ FMPP2: { shipmentTrackingDetails: [] } })).ctx);
  assert.equal(!other.ok && other.code, "unrecognized_response");
  const noTok = await ekartAdapter.track("FMPP1", ekartCtx(200, "{}", "<html></html>").ctx);
  assert.equal(!noTok.ok && noTok.code, "unrecognized_response");
  const cap = await ekartAdapter.track("FMPP1", ekartCtx(200, "{}", "<html>please complete the captcha</html>").ctx);
  assert.equal(!cap.ok && cap.code, "captcha_required");
  const n = await ekartAdapter.track("FMPP1", ekartCtx(200, "{}").ctx);
  assert.equal(!n.ok && n.code, "not_found");
  const l = await ekartAdapter.track("FMPP1", ekartCtx(429, "").ctx);
  assert.equal(!l.ok && l.code, "rate_limited");
  const b = await ekartAdapter.track("FMPP1", ekartCtx(403, "").ctx);
  assert.equal(!b.ok && b.code, "blocked");
  const fresh = await ekartAdapter.track("FMPP1", ekartCtx(205, "").ctx);
  assert.equal(!fresh.ok && fresh.code, "unrecognized_response");
});

const IDX = "IDS990000000002";
function idxCtx(routes: Record<string, [number, unknown]>, phoneLast4: string | null = null) {
  const calls: string[] = [];
  const ctx: AdapterContext = {
    env: {},
    shipment: { phoneLast4 },
    http: async (url, init) => {
      calls.push(url);
      assert.equal((init?.headers as Record<string, string>)["X-Platform-Type"], "Website");
      const key = Object.keys(routes).find((k) => url.includes(k));
      if (!key) throw new Error("unexpected url " + url);
      const [status, body] = routes[key];
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    },
  };
  return { ctx, calls };
}
const valid = { code: 0, data: { valid: [{ requestNumber: IDX, errorMessage: "" }], invalid: [{ requestNumber: "", errorMessage: "" }] } };
const invalid = { code: 0, data: { valid: [{ requestNumber: "" }], invalid: [{ requestNumber: IDX }] } };
const refused = { message: "Terdapat kesalahan pada sistem, pastikan input sudah sesuai" };
const history = {
  code: 0,
  data: [
    {
      waybillNo: IDX,
      scanLineVOS: [
        { waybillNo: IDX, recordTime: "2026-12-18 02:00:00", operationType: "09", operationBranchName: "BANDA ACEH DC", courierName: "Budi" },
        { waybillNo: IDX, recordTime: "2026-12-17 10:00:00", operationType: "05", operationBranchName: "MEDAN HUB" },
        { waybillNo: IDX, recordTime: "2026-12-17 09:00:00", operationType: "99", operationBranchName: "?" },
        { waybillNo: IDX, recordTime: "2026-12-16 08:00:00", operationType: "00" },
      ],
    },
  ],
};

test("ID Express: with phone digits, scans become events read as UTC; unlabelled codes and names are left out (mock response)", async () => {
  const { ctx, calls } = idxCtx({ [`/attest/web/${IDX},1234`]: [200, history] }, "1234");
  const r = await idexpressAdapter.track(IDX.toLowerCase(), ctx);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.events.length, 3);
    assert.equal(r.events[0].status, "OUT_FOR_DELIVERY");
    assert.equal(r.events[0].occurredAt, "2026-12-18T02:00:00.000Z");
    assert.equal(r.events[0].timeZone, "Asia/Jakarta");
    assert.ok(!r.events[0].description.includes("Budi"));
    assert.equal(r.events[1].description, "Sampai di MEDAN HUB");
  }
  assert.equal(calls.length, 1);
});

test("ID Express: without digits it only checks the waybill and asks for them; wrong digits and unknown waybills are told apart", async () => {
  const need = await idexpressAdapter.track(IDX, idxCtx({ "/validate/": [200, valid] }).ctx);
  assert.equal(!need.ok && need.code, "needs_input");
  assert.equal(!need.ok && need.retryable, false);
  const wrong = await idexpressAdapter.track(IDX, idxCtx({ "/attest/web/": [400, refused], "/validate/": [200, valid] }, "0000").ctx);
  assert.equal(!wrong.ok && wrong.code, "needs_input");
  assert.match(!wrong.ok ? wrong.message : "", /did not accept/);
  const unknown = await idexpressAdapter.track(IDX, idxCtx({ "/attest/web/": [400, refused], "/validate/": [200, invalid] }, "1234").ctx);
  assert.equal(!unknown.ok && unknown.code, "not_found");
  const page = await idexpressAdapter.track(IDX, idxCtx({ "/validate/": [200, "<html>Just a moment... cf-challenge</html>"] }).ctx);
  assert.equal(!page.ok && page.code, "captcha_required");
  const odd = await idexpressAdapter.track(IDX, idxCtx({ "/attest/web/": [200, { code: 0, data: [{ waybillNo: "IDS000000000001", scanLineVOS: [] }] }] }, "1234").ctx);
  assert.equal(!odd.ok && odd.code, "unrecognized_response");
  const bad = await idexpressAdapter.track("12345", idxCtx({}).ctx);
  assert.equal(!bad.ok && bad.code, "not_found");
});

test("Delhivery: needs its token; parses scans in IST (mock response)", async () => {
  const miss = await delhiveryAdapter.track("1234567890123", ctx(200, "{}"));
  assert.equal(!miss.ok && miss.code, "credentials_missing");
  const json = {
    ShipmentData: [
      {
        Shipment: {
          AWB: "1234567890123",
          Status: { Status: "Delivered" },
          Origin: "Mumbai",
          Destination: "Delhi",
          Scans: [
            { ScanDetail: { ScanDateTime: "2026-12-16T10:00:00", Scan: "Manifested", Instructions: "Shipment details received", ScannedLocation: "Mumbai" } },
            { ScanDetail: { ScanDateTime: "2026-12-18T15:30:00.5", Scan: "Delivered", Instructions: "Delivered to consignee", ScannedLocation: "Delhi" } },
          ],
        },
      },
    ],
  };
  const p = parseDelhivery(json, "1234567890123")!;
  assert.equal(p.events.length, 2);
  assert.equal(p.events[1].status, "DELIVERED");
  assert.equal(p.events[1].occurredAt, "2026-12-18T10:00:00.000Z");
  assert.equal(p.events[0].status, "LABEL_CREATED");
  const r = await delhiveryAdapter.track("1234567890123", ctx(200, JSON.stringify(json), { DELHIVERY_API_TOKEN: "t" }));
  assert.ok(r.ok);
  const nf = await delhiveryAdapter.track("1", ctx(200, JSON.stringify({ Error: "Data not found" }), { DELHIVERY_API_TOKEN: "t" }));
  assert.equal(!nf.ok && nf.code, "not_found");
});

test("DHL: offsets converted, missing offsets kept as local time, coarse codes never invent delivery", async () => {
  const json = {
    shipments: [
      {
        status: { description: "Delivered" },
        origin: { address: { addressLocality: "Leipzig", countryCode: "DE" } },
        destination: { address: { addressLocality: "Jakarta", countryCode: "ID" } },
        events: [
          { timestamp: "2026-12-18T10:00:00+07:00", statusCode: "delivered", description: "Delivered - Signed for by: RINA", location: { address: { addressLocality: "Jakarta" } } },
          { timestamp: "2026-12-17T08:00:00", statusCode: "transit", description: "Processed at JAKARTA - INDONESIA" },
          { timestamp: "2026-12-16T08:00:00Z", statusCode: "delivered", description: "Zzz" },
        ],
      },
    ],
  };
  const p = parseDhl(json, "1234567890")!;
  assert.equal(p.events[0].status, "DELIVERED");
  assert.equal(p.events[0].occurredAt, "2026-12-18T03:00:00.000Z");
  assert.equal(p.events[1].timeZone, "LOCAL");
  assert.equal(p.events[1].status, "IN_TRANSIT");
  assert.equal(p.events[2].status, "UNKNOWN");
  assert.equal(p.destination, "Jakarta, ID");
  const miss = await dhlAdapter.track("1", ctx(200, "{}"));
  assert.equal(!miss.ok && miss.code, "credentials_missing");
  const nf = await dhlAdapter.track("1", ctx(404, "", { DHL_API_KEY: "k" }));
  assert.equal(!nf.ok && nf.code, "not_found");
});
