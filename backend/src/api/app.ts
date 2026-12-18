/**
 * REST API (Fastify). Every answer comes from the database straight away; courier checks happen in the worker, so a
 * slow courier site never slows a request. Errors always have the shape { error: { code, message, details? } }.
 */
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type pg from "pg";
import { COURIERS } from "../core/registry.js";
import { STATUSES, type Country } from "../core/types.js";
import { STATUS_LABEL } from "../core/status.js";
import { chooseMethod, DEFAULT_CONFIG } from "../tracking/schedule.js";
import {
  AppError, applyPaste, createShipment, deleteShipment, detectForUser, getConfigs, getEvents, getShipmentRow, listShipments,
  requestRefresh, setCourierConfig, stats, toEvent, toShipment, updateShipment,
} from "../tracking/service.js";
import { lookupKey, type KeyRecord } from "./keys.js";
import { IdempotencyCache, LatencyStats, RateLimiter } from "./limits.js";

declare module "fastify" {
  interface FastifyRequest {
    apiKey?: KeyRecord;
    startedAt?: number;
  }
}

export interface AppOptions {
  logger?: boolean;
  version?: string;
}

const MAX_BATCH = 50;

const errorSchema = {
  type: "object",
  properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {} }, required: ["code", "message"] } },
};
const idParam = { type: "object", properties: { trackingId: { type: "string", format: "uuid" } }, required: ["trackingId"] };

export async function buildApp(db: pg.Pool, opts: AppOptions = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 256 * 1024, ajv: { customOptions: { removeAdditional: false, coerceTypes: true } } });
  const limiter = new RateLimiter();
  const idem = new IdempotencyCache();
  const latency = new LatencyStats();
  const readCache = new Map<string, { at: number; body: unknown }>();
  const READ_TTL = Number(process.env.UPT_READ_CACHE_MS || 5000);
  const invalidate = (userId: string) => {
    for (const k of readCache.keys()) if (k.startsWith(userId + "|")) readCache.delete(k);
  };
  const started = Date.now();

  await app.register(swagger, {
    openapi: {
      info: { title: "Universal Parcel Tracker API", version: opts.version || "0.1.0", description: "Tracks India and Indonesia parcels without third-party aggregators. Answers come from stored data; checks run in the background." },
      components: { securitySchemes: { apiKey: { type: "apiKey", in: "header", name: "x-api-key" } } },
      security: [{ apiKey: [] }],
    },
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details } });
    if (err.validation) return reply.code(400).send({ error: { code: "invalid_request", message: err.message } });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: { code: "invalid_request", message: err.message } });
    req.log.error(err);
    return reply.code(500).send({ error: { code: "internal_error", message: "Something went wrong on our side." } });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: "not_found", message: "No such endpoint." } }));

  app.addHook("onRequest", async (req) => {
    req.startedAt = performance.now();
  });
  app.addHook("onResponse", async (req, reply) => {
    const ms = performance.now() - (req.startedAt ?? performance.now());
    const route = `${req.method} ${req.routeOptions.url ?? "unknown"}`;
    latency.record(route, ms);
    if (req.apiKey) {
      db.query(`INSERT INTO api_request_logs (api_key_id, method, route, status, duration_ms) VALUES ($1,$2,$3,$4,$5)`, [
        req.apiKey.id, req.method, req.routeOptions.url ?? req.url.split("?")[0], reply.statusCode, ms,
      ]).catch(() => {});
    }
  });

  async function auth(req: FastifyRequest, reply: FastifyReply) {
    const header = req.headers["x-api-key"] ?? req.headers.authorization?.replace(/^Bearer\s+/i, "");
    const key = typeof header === "string" ? await lookupKey(db, header.trim()) : null;
    if (!key) return reply.code(401).send({ error: { code: "unauthorized", message: "Send a valid API key in the x-api-key header." } });
    const lim = limiter.check(key.id, key.rate_limit_per_min, key.daily_quota);
    if (!lim.ok) {
      reply.header("Retry-After", String(lim.retryAfterSec));
      return reply.code(429).send({ error: { code: lim.code, message: lim.code === "rate_limited" ? "Too many requests; slow down." : "Daily quota used up for this key." } });
    }
    req.apiKey = key;
    db.query(`UPDATE api_keys SET last_used_at=now() WHERE id=$1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`, [key.id]).catch(() => {});
  }
  const admin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.apiKey?.scopes.includes("admin")) return reply.code(403).send({ error: { code: "forbidden", message: "This needs an admin key." } });
  };
  const cached = async <T>(req: FastifyRequest, compute: () => Promise<T>): Promise<T> => {
    const k = `${req.apiKey!.user_id}|${req.url}`;
    const hit = readCache.get(k);
    if (hit && Date.now() - hit.at < READ_TTL) return hit.body as T;
    const body = await compute();
    readCache.set(k, { at: Date.now(), body });
    if (readCache.size > 2000) readCache.delete(readCache.keys().next().value!);
    return body;
  };

  // ---------- public ----------
  app.get("/api/v1/health", { schema: { security: [], tags: ["system"] } }, async (_req, reply) => {
    let database = "ok";
    try {
      await db.query("SELECT 1");
    } catch {
      database = "unavailable";
    }
    return reply.code(database === "ok" ? 200 : 503).send({ status: database === "ok" ? "ok" : "degraded", database, uptimeSec: Math.round((Date.now() - started) / 1000) });
  });

  // ---------- tracking ----------
  app.post(
    "/api/v1/track",
    {
      preHandler: auth,
      schema: {
        tags: ["tracking"],
        description: "Add one or many tracking numbers. Courier and country are detected unless courierId is given. Returns stored data immediately; the first check runs in the background.",
        body: {
          type: "object",
          properties: {
            trackingNumber: { type: "string", maxLength: 60 },
            trackingNumbers: { type: "array", items: { type: "string", maxLength: 60 }, maxItems: MAX_BATCH },
            courierId: { type: "string" },
            countryHint: { type: "string", enum: ["IN", "ID", "INTL"] },
            label: { type: "string", maxLength: 120 },
          },
        },
      },
    },
    async (req, reply) => {
      const idemKey = req.headers["idempotency-key"];
      const cacheKey = typeof idemKey === "string" ? `${req.apiKey!.id}:${idemKey}` : null;
      if (cacheKey) {
        const hit = idem.get(cacheKey);
        if (hit) return reply.code(hit.status).header("Idempotent-Replay", "true").send(hit.body);
      }
      const b = req.body as { trackingNumber?: string; trackingNumbers?: string[]; courierId?: string; countryHint?: Country; label?: string };
      const raw = [...(b.trackingNumbers ?? []), ...(b.trackingNumber ? [b.trackingNumber] : [])]
        .flatMap((s) => s.split(/[\s,;]+/))
        .map((s) => s.trim())
        .filter(Boolean);
      const numbers = [...new Set(raw.map((s) => s.toUpperCase().replace(/[\s\-_.]/g, "")))];
      if (!numbers.length) throw new AppError(400, "invalid_request", "Send trackingNumber or trackingNumbers.");
      if (numbers.length > MAX_BATCH) throw new AppError(400, "too_many", `At most ${MAX_BATCH} numbers per request.`);
      const results = [];
      for (const n of numbers) {
        try {
          const r = await createShipment(db, req.apiKey!.user_id, { trackingNumber: n, courierId: b.courierId, countryHint: b.countryHint, label: numbers.length === 1 ? b.label : undefined });
          results.push({ trackingNumber: n, duplicate: r.duplicate, ambiguous: !b.courierId && r.detection.ambiguous, shipment: toShipment(r.shipment) });
        } catch (e) {
          if (e instanceof AppError) results.push({ trackingNumber: n, error: { code: e.code, message: e.message } });
          else throw e;
        }
      }
      invalidate(req.apiKey!.user_id);
      const status = results.some((r) => "shipment" in r && !r.duplicate) ? 201 : results.every((r) => "error" in r) ? 400 : 200;
      const body = { results };
      if (cacheKey) idem.set(cacheKey, status, body);
      return reply.code(status).send(body);
    },
  );

  app.get("/api/v1/detect", { preHandler: auth, schema: { tags: ["tracking"], querystring: { type: "object", properties: { number: { type: "string", maxLength: 60 }, countryHint: { type: "string", enum: ["IN", "ID", "INTL"] } }, required: ["number"] } } }, async (req) => {
    const q = req.query as { number: string; countryHint?: Country };
    return detectForUser(db, req.apiKey!.user_id, q.number, q.countryHint);
  });

  app.get("/api/v1/track/:trackingId", { preHandler: auth, schema: { tags: ["tracking"], params: idParam, response: { 404: errorSchema } } }, async (req) => {
    const { trackingId } = req.params as { trackingId: string };
    return cached(req, async () => {
      const row = await getShipmentRow(db, req.apiKey!.user_id, trackingId);
      if (!row) throw new AppError(404, "not_found", "No such shipment.");
      const events = await getEvents(db, row.id, 50);
      return { shipment: toShipment(row, events[0]), events: events.map(toEvent), servedFrom: "stored_data" };
    });
  });

  app.get("/api/v1/track/:trackingId/events", { preHandler: auth, schema: { tags: ["tracking"], params: idParam, querystring: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 500 } } } } }, async (req) => {
    const { trackingId } = req.params as { trackingId: string };
    const row = await getShipmentRow(db, req.apiKey!.user_id, trackingId);
    if (!row) throw new AppError(404, "not_found", "No such shipment.");
    return { trackingId, events: (await getEvents(db, row.id, (req.query as { limit?: number }).limit ?? 200)).map(toEvent) };
  });

  app.post("/api/v1/track/:trackingId/refresh", { preHandler: auth, schema: { tags: ["tracking"], params: idParam, description: "Queue a check now. Returns the stored data straight away." } }, async (req, reply) => {
    const { trackingId } = req.params as { trackingId: string };
    const r = await requestRefresh(db, req.apiKey!.user_id, trackingId);
    invalidate(req.apiKey!.user_id);
    return reply.code(r.queued ? 202 : 200).send({ queued: r.queued, reason: r.reason, shipment: toShipment(r.row) });
  });

  app.post(
    "/api/v1/track/:trackingId/paste",
    { preHandler: auth, schema: { tags: ["tracking"], params: idParam, description: "Add events from text copied off the courier's own tracking page.", body: { type: "object", properties: { text: { type: "string", maxLength: 100000 } }, required: ["text"] } } },
    async (req) => {
      const { trackingId } = req.params as { trackingId: string };
      const r = await applyPaste(db, req.apiKey!.user_id, trackingId, (req.body as { text: string }).text);
      invalidate(req.apiKey!.user_id);
      return { parsedEvents: r.parsed, newEvents: r.added, skippedLines: r.skippedLines, shipment: toShipment(r.row) };
    },
  );

  // ---------- shipments ----------
  app.get(
    "/api/v1/shipments",
    {
      preHandler: auth,
      schema: {
        tags: ["shipments"],
        querystring: {
          type: "object",
          properties: {
            group: { type: "string", enum: ["all", "in_transit", "out_for_delivery", "delivered", "exceptions", "needs_attention"] },
            country: { type: "string", enum: ["IN", "ID", "OTHER"] },
            q: { type: "string", maxLength: 60 },
            limit: { type: "integer", minimum: 1, maximum: 500 },
            offset: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    async (req) =>
      cached(req, async () => ({
        stats: await stats(db, req.apiKey!.user_id),
        shipments: await listShipments(db, req.apiKey!.user_id, req.query as any),
      })),
  );

  app.patch(
    "/api/v1/shipments/:trackingId",
    { preHandler: auth, schema: { tags: ["shipments"], params: idParam, body: { type: "object", properties: { label: { type: ["string", "null"], maxLength: 120 }, notes: { type: ["string", "null"], maxLength: 2000 }, courierId: { type: "string" }, phoneLast4: { type: ["string", "null"], maxLength: 4 } } } } },
    async (req) => {
      const { trackingId } = req.params as { trackingId: string };
      const row = await updateShipment(db, req.apiKey!.user_id, trackingId, req.body as any);
      invalidate(req.apiKey!.user_id);
      return { shipment: toShipment(row) };
    },
  );

  app.delete("/api/v1/shipments/:trackingId", { preHandler: auth, schema: { tags: ["shipments"], params: idParam } }, async (req, reply) => {
    await deleteShipment(db, req.apiKey!.user_id, (req.params as { trackingId: string }).trackingId);
    invalidate(req.apiKey!.user_id);
    return reply.code(204).send();
  });

  // ---------- couriers ----------
  app.get("/api/v1/couriers", { preHandler: auth, schema: { tags: ["couriers"] } }, async () => {
    const cfgs = await getConfigs(db);
    return {
      statuses: STATUSES.map((s) => ({ id: s, label: STATUS_LABEL[s] })),
      couriers: COURIERS.map((c) => {
        const cfg = cfgs.get(c.id) ?? DEFAULT_CONFIG;
        const choice = chooseMethod(c, cfg, process.env);
        return {
          id: c.id,
          name: c.name,
          country: c.country,
          keyClass: c.keyClass,
          methods: c.methods,
          testState: c.testState,
          automationPermission: c.automationPermission,
          trackingPage: c.trackingPage,
          automaticNow: choice.adapter ? choice.adapter.method : null,
          automaticReason: choice.adapter ? null : choice.reason,
          publicLookupEnabled: cfg.public_lookup_enabled,
          termsReviewedAt: cfg.terms_reviewed_at,
          credentialEnv: c.credentialEnv ?? [],
          credentialsPresent: (c.credentialEnv ?? []).map((k) => ({ name: k, set: !!process.env[k] })),
          notes: c.notes,
        };
      }),
    };
  });

  app.put(
    "/api/v1/couriers/:courierId/config",
    {
      preHandler: [auth, admin],
      schema: {
        tags: ["couriers"],
        description: "Owner switches. A public lookup can only be switched on after a terms review is recorded.",
        body: {
          type: "object",
          properties: {
            publicLookupEnabled: { type: "boolean" },
            termsReviewed: { type: "boolean" },
            termsNote: { type: "string", maxLength: 2000 },
            officialApiEnabled: { type: "boolean" },
            maxConcurrency: { type: "integer", minimum: 1, maximum: 4 },
            exceptionIntervalMin: { type: ["integer", "null"], minimum: 5, maximum: 1440 },
          },
        },
      },
    },
    async (req) => {
      const cfg = await setCourierConfig(db, (req.params as { courierId: string }).courierId, req.body as any);
      readCache.clear();
      return { config: cfg };
    },
  );

  // ---------- metrics ----------
  app.get("/api/v1/metrics", { preHandler: auth, schema: { tags: ["system"] } }, async (req) => {
    const jobs = (await db.query(`SELECT state, count(*)::int AS n FROM tracking_jobs WHERE created_at > now() - interval '1 day' GROUP BY state`)).rows;
    const checks = (
      await db.query(
        `SELECT source, ok, error_code, count(*)::int AS n, round(avg(duration_ms))::int AS avg_ms FROM tracking_snapshots
         WHERE fetched_at > now() - interval '1 day' GROUP BY 1,2,3 ORDER BY n DESC`,
      )
    ).rows;
    const usage = (await db.query(`SELECT count(*)::int AS n FROM api_request_logs WHERE api_key_id=$1 AND created_at > date_trunc('day', now())`, [req.apiKey!.id])).rows[0];
    return { uptimeSec: Math.round((Date.now() - started) / 1000), latencyMs: latency.summary(), jobsLast24h: jobs, checksLast24h: checks, requestsTodayThisKey: usage.n };
  });

  return app;
}
