/**
 * Tracking core: shipments, events, jobs. All courier knowledge stays in core/ and couriers/; this file stores and
 * combines what they return. Used by both the API and the worker.
 */
import type pg from "pg";
import { detect, numberShape, normalizeNumber, type LearnedOverride } from "../core/detect.js";
import { parsePastedHistory } from "../core/pasteParser.js";
import { COURIERS, getCourier } from "../core/registry.js";
import { dedupe, eventKey, overallStatus, sortNewestFirst, suspiciousTransitions } from "../core/status.js";
import type { AdapterOutcome, Country, Status, TrackingEvent } from "../core/types.js";
import { chooseMethod, DEFAULT_CONFIG, isStale, nextCheckAfterFailure, nextCheckAfterSuccess, type CourierConfig } from "./schedule.js";

export class AppError extends Error {
  constructor(public statusCode: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export async function syncCouriers(db: pg.Pool) {
  for (const c of COURIERS) {
    await db.query(
      `INSERT INTO couriers (id, name, country, key_class, test_state, tracking_page, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6, now())
       ON CONFLICT (id) DO UPDATE SET name=$2, country=$3, key_class=$4, test_state=$5, tracking_page=$6, updated_at=now()`,
      [c.id, c.name, c.country, c.keyClass, c.testState, c.trackingPage],
    );
    await db.query(`INSERT INTO integration_configs (courier_id) VALUES ($1) ON CONFLICT DO NOTHING`, [c.id]);
  }
}

/**
 * Owner-controlled switch in .env: UPT_PUBLIC_LOOKUPS lists the couriers whose public lookup the owner has decided to
 * use after reading their terms, and UPT_PUBLIC_LOOKUPS_TERMS_NOTE records what was reviewed. Applied at start-up.
 * Couriers not listed keep whatever was set on the Couriers page. Couriers without a public lookup are ignored.
 */
export async function applyEnvPublicLookups(db: pg.Pool, env: Record<string, string | undefined> = process.env) {
  const ids = (env.UPT_PUBLIC_LOOKUPS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const note = (env.UPT_PUBLIC_LOOKUPS_TERMS_NOTE ?? "").trim();
  const applied: string[] = [];
  const skipped: string[] = [];
  if (!ids.length) return { applied, skipped };
  if (note.length < 10) throw new Error("UPT_PUBLIC_LOOKUPS is set but UPT_PUBLIC_LOOKUPS_TERMS_NOTE is missing or too short (10+ characters): say what you reviewed and when.");
  for (const id of ids) {
    const c = getCourier(id);
    if (!c || !c.methods.includes("public_lookup")) { skipped.push(id); continue; }
    const cur = (await db.query(`SELECT public_lookup_enabled, terms_note FROM integration_configs WHERE courier_id=$1`, [id])).rows[0];
    if (cur?.public_lookup_enabled && cur.terms_note === note) { applied.push(id); continue; }
    await setCourierConfig(db, id, { publicLookupEnabled: true, termsReviewed: true, termsNote: note });
    applied.push(id);
  }
  return { applied, skipped };
}

export async function getConfigs(db: pg.Pool): Promise<Map<string, CourierConfig>> {
  const r = await db.query(`SELECT * FROM integration_configs`);
  return new Map(r.rows.map((row) => [row.courier_id, row as CourierConfig]));
}

async function learned(db: pg.Pool, userId: string): Promise<LearnedOverride[]> {
  const r = await db.query(`SELECT shape, courier_id, count FROM detection_overrides WHERE user_id=$1`, [userId]);
  return r.rows.map((x) => ({ shape: x.shape, courierId: x.courier_id, count: x.count }));
}

export async function detectForUser(db: pg.Pool, userId: string, number: string, countryHint?: Country | null) {
  return detect(number, { countryHint, learned: await learned(db, userId) });
}

// ---------- output shape ----------

export type ShipmentRow = Record<string, any>;

export function toShipment(row: ShipmentRow, latestEvent?: Record<string, any> | null) {
  const courier = getCourier(row.courier_id);
  return {
    trackingId: row.id,
    trackingNumber: row.tracking_number,
    courier: courier
      ? { id: courier.id, name: courier.name, country: courier.country, trackingPage: courier.trackingPage }
      : null,
    courierSource: row.courier_source,
    detectionConfidence: row.detection_confidence,
    detectionCandidates: row.detection_candidates,
    country: row.country,
    label: row.label,
    notes: row.notes,
    // The digits themselves are never sent back.
    hasPhoneDigits: Boolean(row.phone_last4),
    status: row.status as Status,
    originalStatus: row.raw_status,
    origin: row.origin,
    destination: row.destination,
    estimatedDelivery: row.estimated_delivery,
    lastEvent: latestEvent
      ? {
          occurredAt: latestEvent.occurred_at,
          timeZone: latestEvent.time_zone,
          description: latestEvent.description,
          location: latestEvent.location,
          status: latestEvent.status,
        }
      : row.last_event_at || row.last_event_description
        ? { occurredAt: row.last_event_at, timeZone: null, description: row.last_event_description, location: null, status: row.status }
        : null,
    // Three different clocks, never blurred: when the courier last reported, when we last asked successfully, when we last tried.
    lastCourierEventAt: row.last_event_at,
    lastSuccessfulCheckAt: row.last_success_at,
    lastSuccessSource: row.last_success_source,
    lastCheckAttemptAt: row.last_checked_at,
    nextCheckAt: row.next_check_at,
    automatic: row.next_check_at !== null,
    stale: row.stale,
    suspicious: row.suspicious,
    error: row.last_error_code
      ? { code: row.last_error_code, message: row.last_error_message, at: row.last_error_at, consecutiveFailures: row.consecutive_failures }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toEvent(e: Record<string, any>) {
  return {
    occurredAt: e.occurred_at,
    timeZone: e.time_zone,
    description: e.description,
    location: e.location,
    originalStatus: e.raw_status,
    status: e.status,
    source: e.source,
    firstSeenAt: e.first_seen_at,
  };
}

// ---------- create / read ----------

export interface TrackInput {
  trackingNumber: string;
  courierId?: string | null;
  countryHint?: Country | null;
  label?: string | null;
}

export async function createShipment(db: pg.Pool, userId: string, input: TrackInput) {
  const number = normalizeNumber(input.trackingNumber);
  if (!/^[A-Z0-9]{5,40}$/.test(number)) throw new AppError(400, "invalid_tracking_number", `"${input.trackingNumber}" does not look like a tracking number.`);
  if (input.courierId && !getCourier(input.courierId)) throw new AppError(400, "unknown_courier", `Unknown courier "${input.courierId}".`);

  const det = await detectForUser(db, userId, number, input.countryHint);
  const courierId = input.courierId || (det.best && det.best.confidence >= 0.3 ? det.best.courierId : null);
  const courier = getCourier(courierId);

  const existing = await db.query(
    `SELECT * FROM shipments WHERE user_id=$1 AND tracking_number=$2 AND deleted_at IS NULL
     AND ($3::text IS NULL OR courier_id=$3 OR courier_id IS NULL) LIMIT 1`,
    [userId, number, input.courierId ?? null],
  );
  if (existing.rows[0]) return { shipment: existing.rows[0], duplicate: true, detection: det };

  const ins = await db.query(
    `INSERT INTO shipments (user_id, tracking_number, courier_id, courier_source, detection_confidence, detection_candidates, country, label, next_check_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, NULL) RETURNING *`,
    [
      userId,
      number,
      courierId,
      input.courierId ? "manual" : "detected",
      input.courierId ? 1 : det.best?.confidence ?? null,
      JSON.stringify(det.candidates.slice(0, 5)),
      courier?.country ?? input.countryHint ?? null,
      input.label ?? null,
    ],
  );
  const row = ins.rows[0];
  if (input.courierId) await rememberCorrection(db, userId, number, input.courierId, det.best?.courierId ?? null);
  await scheduleFirstCheck(db, row);
  return { shipment: (await getShipmentRow(db, userId, row.id))!, duplicate: false, detection: det };
}

/** New shipments with an automatic method get an immediate job; manual-only ones get none. */
async function scheduleFirstCheck(db: pg.Pool, row: ShipmentRow) {
  const cfg = (await getConfigs(db)).get(row.courier_id) ?? DEFAULT_CONFIG;
  const choice = chooseMethod(getCourier(row.courier_id), cfg, process.env);
  if (choice.adapter) {
    await db.query(`UPDATE shipments SET next_check_at=now(), last_error_code=NULL, last_error_message=NULL WHERE id=$1`, [row.id]);
    await enqueue(db, row.id, "new");
  } else {
    await db.query(
      `UPDATE shipments SET next_check_at=NULL, last_error_code='manual_only', last_error_message=$2, last_error_at=now() WHERE id=$1`,
      [row.id, choice.reason],
    );
  }
}

async function rememberCorrection(db: pg.Pool, userId: string, number: string, chosen: string, detected: string | null) {
  if (chosen === detected) return;
  await db.query(
    `INSERT INTO detection_overrides (user_id, shape, courier_id) VALUES ($1,$2,$3)
     ON CONFLICT (user_id, shape, courier_id) DO UPDATE SET count = detection_overrides.count + 1, updated_at = now()`,
    [userId, numberShape(number), chosen],
  );
}

export async function getShipmentRow(db: pg.Pool, userId: string, id: string): Promise<ShipmentRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const r = await db.query(`SELECT * FROM shipments WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, [id, userId]);
  return r.rows[0] ?? null;
}

export async function getEvents(db: pg.Pool, shipmentId: string, limit = 200) {
  const r = await db.query(
    `SELECT * FROM tracking_events WHERE shipment_id=$1 ORDER BY occurred_at DESC NULLS LAST, id DESC LIMIT $2`,
    [shipmentId, limit],
  );
  return r.rows;
}

export interface ListFilter {
  group?: "all" | "in_transit" | "out_for_delivery" | "delivered" | "exceptions" | "needs_attention";
  country?: "IN" | "ID" | "OTHER";
  q?: string;
  limit?: number;
  offset?: number;
}

const GROUPS: Record<string, string[]> = {
  in_transit: ["LABEL_CREATED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT", "ARRIVED_AT_FACILITY", "DEPARTED_FACILITY", "CUSTOMS_CLEARANCE"],
  out_for_delivery: ["OUT_FOR_DELIVERY"],
  delivered: ["DELIVERED"],
  exceptions: ["EXCEPTION", "DELIVERY_ATTEMPTED", "DELIVERY_FAILED", "CUSTOMS_HOLD", "RETURN_TO_ORIGIN", "RETURN_IN_TRANSIT", "RETURNED_TO_SENDER", "CANCELLED"],
};

export async function listShipments(db: pg.Pool, userId: string, f: ListFilter) {
  const where = ["s.user_id=$1", "s.deleted_at IS NULL"];
  const args: unknown[] = [userId];
  if (f.group && GROUPS[f.group]) {
    args.push(GROUPS[f.group]);
    where.push(`s.status = ANY($${args.length})`);
  } else if (f.group === "needs_attention") {
    where.push(`(s.stale OR s.status IN ('EXCEPTION','DELIVERY_ATTEMPTED','DELIVERY_FAILED','CUSTOMS_HOLD') OR jsonb_array_length(s.suspicious) > 0 OR (s.last_error_code IS NOT NULL AND s.last_error_code <> 'manual_only') OR s.courier_id IS NULL)`);
  }
  if (f.country === "IN" || f.country === "ID") {
    args.push(f.country);
    where.push(`s.country = $${args.length}`);
  } else if (f.country === "OTHER") where.push(`(s.country IS NULL OR s.country NOT IN ('IN','ID'))`);
  if (f.q) {
    args.push(`%${f.q.replace(/[%_\\]/g, (m) => "\\" + m)}%`);
    where.push(`(s.tracking_number ILIKE $${args.length} OR s.label ILIKE $${args.length} OR s.notes ILIKE $${args.length})`);
  }
  args.push(Math.min(f.limit ?? 100, 500), f.offset ?? 0);
  const rows = await db.query(
    `SELECT s.*, e.occurred_at AS e_at, e.time_zone AS e_tz, e.description AS e_desc, e.location AS e_loc, e.status AS e_status
     FROM shipments s
     LEFT JOIN LATERAL (SELECT * FROM tracking_events t WHERE t.shipment_id=s.id ORDER BY occurred_at DESC NULLS LAST, id DESC LIMIT 1) e ON true
     WHERE ${where.join(" AND ")}
     ORDER BY s.updated_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  return rows.rows.map((r) =>
    toShipment(r, r.e_desc ? { occurred_at: r.e_at, time_zone: r.e_tz, description: r.e_desc, location: r.e_loc, status: r.e_status } : null),
  );
}

export async function stats(db: pg.Pool, userId: string) {
  const r = await db.query(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE status = ANY($2))::int AS in_transit,
       count(*) FILTER (WHERE status='OUT_FOR_DELIVERY')::int AS out_for_delivery,
       count(*) FILTER (WHERE status='DELIVERED')::int AS delivered,
       count(*) FILTER (WHERE status = ANY($3))::int AS exceptions,
       count(*) FILTER (WHERE stale OR status IN ('EXCEPTION','DELIVERY_ATTEMPTED','DELIVERY_FAILED','CUSTOMS_HOLD') OR jsonb_array_length(suspicious) > 0
                        OR (last_error_code IS NOT NULL AND last_error_code <> 'manual_only') OR courier_id IS NULL)::int AS needs_attention
     FROM shipments WHERE user_id=$1 AND deleted_at IS NULL`,
    [userId, GROUPS.in_transit, GROUPS.exceptions],
  );
  return r.rows[0];
}

// ---------- update / delete ----------

export async function updateShipment(db: pg.Pool, userId: string, id: string, patch: { label?: string | null; notes?: string | null; courierId?: string | null; phoneLast4?: string | null }) {
  const row = await getShipmentRow(db, userId, id);
  if (!row) throw new AppError(404, "not_found", "No such shipment.");
  if (patch.phoneLast4 !== undefined) {
    const digits = patch.phoneLast4 === null || patch.phoneLast4 === "" ? null : String(patch.phoneLast4).trim();
    if (digits !== null && !/^\d{4}$/.test(digits)) throw new AppError(400, "invalid_phone_digits", "Give exactly the last 4 digits of the phone number.");
    if (digits !== (row.phone_last4 ?? null)) {
      await db.query(`UPDATE shipments SET phone_last4=$2, updated_at=now() WHERE id=$1`, [id, digits]);
      // A courier that was waiting for these digits can be asked again now.
      if (patch.courierId === undefined || patch.courierId === row.courier_id) {
        const current = (await getShipmentRow(db, userId, id))!;
        if (!["DELIVERED", "CANCELLED", "RETURNED_TO_SENDER"].includes(current.status)) {
          await db.query(`UPDATE shipments SET consecutive_failures=0 WHERE id=$1`, [id]);
          await scheduleFirstCheck(db, current);
        }
      }
    }
  }
  if (patch.label !== undefined || patch.notes !== undefined) {
    await db.query(
      `UPDATE shipments SET label = CASE WHEN $3 THEN $2 ELSE label END, notes = CASE WHEN $5 THEN $4 ELSE notes END, updated_at=now() WHERE id=$1`,
      [id, patch.label ?? null, patch.label !== undefined, patch.notes ?? null, patch.notes !== undefined],
    );
  }
  if (patch.courierId !== undefined && patch.courierId !== row.courier_id) {
    const courier = getCourier(patch.courierId);
    if (!courier) throw new AppError(400, "unknown_courier", `Unknown courier "${patch.courierId}".`);
    const clash = await db.query(
      `SELECT 1 FROM shipments WHERE user_id=$1 AND tracking_number=$2 AND courier_id=$3 AND deleted_at IS NULL AND id<>$4`,
      [userId, row.tracking_number, courier.id, id],
    );
    if (clash.rows[0]) throw new AppError(409, "duplicate", "You already track this number with that courier.");
    // Events read from the wrong courier are removed from the timeline; their raw answers stay in tracking_snapshots.
    await db.query(`DELETE FROM tracking_events WHERE shipment_id=$1`, [id]);
    await db.query(
      `UPDATE shipments SET courier_id=$2, courier_source='manual', detection_confidence=1, country=$3, status='UNKNOWN', raw_status=NULL,
         origin=NULL, destination=NULL, estimated_delivery=NULL, last_event_at=NULL, last_event_description=NULL, suspicious='[]',
         consecutive_failures=0, stale=false, updated_at=now() WHERE id=$1`,
      [id, courier.id, courier.country],
    );
    await db.query(`DELETE FROM tracking_jobs WHERE shipment_id=$1 AND state='queued'`, [id]);
    await rememberCorrection(db, userId, row.tracking_number, courier.id, row.courier_source === "detected" ? row.courier_id : null);
    await scheduleFirstCheck(db, { ...row, courier_id: courier.id });
  }
  return (await getShipmentRow(db, userId, id))!;
}

export async function deleteShipment(db: pg.Pool, userId: string, id: string) {
  const r = await db.query(
    `UPDATE shipments SET deleted_at=now(), next_check_at=NULL WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL RETURNING id`,
    [id, userId],
  );
  if (!r.rows[0]) throw new AppError(404, "not_found", "No such shipment.");
  await db.query(`DELETE FROM tracking_jobs WHERE shipment_id=$1 AND state='queued'`, [id]);
}

// ---------- jobs ----------

export async function enqueue(db: pg.Pool | pg.PoolClient, shipmentId: string, reason: string, runAt: Date = new Date()) {
  // The partial unique index keeps one open job per shipment; an earlier run_at wins.
  await db.query(
    `INSERT INTO tracking_jobs (shipment_id, reason, run_at) VALUES ($1,$2,$3)
     ON CONFLICT (shipment_id) WHERE state IN ('queued','running')
     DO UPDATE SET run_at = LEAST(tracking_jobs.run_at, EXCLUDED.run_at), reason = CASE WHEN EXCLUDED.reason='manual' THEN 'manual' ELSE tracking_jobs.reason END
     WHERE tracking_jobs.state='queued'`,
    [shipmentId, reason, runAt],
  );
}

/** Manual refresh. Returns whether a check was queued, or why not. */
export async function requestRefresh(db: pg.Pool, userId: string, id: string) {
  const row = await getShipmentRow(db, userId, id);
  if (!row) throw new AppError(404, "not_found", "No such shipment.");
  const cfg = (await getConfigs(db)).get(row.courier_id) ?? DEFAULT_CONFIG;
  const choice = chooseMethod(getCourier(row.courier_id), cfg, process.env);
  if (!choice.adapter) return { queued: false, reason: choice.reason, row };
  if (row.last_checked_at && Date.now() - new Date(row.last_checked_at).getTime() < 60_000)
    return { queued: false, reason: "Checked less than a minute ago; showing that result.", row };
  await enqueue(db, id, "manual");
  return { queued: true, reason: null, row };
}

// ---------- applying results ----------

async function mergeEvents(client: pg.PoolClient, shipmentId: string, events: TrackingEvent[]) {
  let added = 0;
  for (const e of dedupe(events)) {
    const r = await client.query(
      `INSERT INTO tracking_events (shipment_id, event_key, occurred_at, time_zone, description, location, raw_status, status, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (shipment_id, event_key) DO NOTHING`,
      [shipmentId, eventKey(e), e.occurredAt, e.timeZone, e.description, e.location, e.rawStatus, e.status, e.source],
    );
    added += r.rowCount ?? 0;
  }
  return added;
}

/** Recomputes the overall status from every stored event (not just the latest answer). */
async function recompute(client: pg.PoolClient, shipmentId: string) {
  const all = (await client.query(`SELECT occurred_at, description, location, status FROM tracking_events WHERE shipment_id=$1`, [shipmentId])).rows;
  const evs = all.map((r) => ({ occurredAt: r.occurred_at ? new Date(r.occurred_at).toISOString() : null, description: r.description, location: r.location, status: r.status as Status }));
  const newest = sortNewestFirst(evs)[0];
  return { status: overallStatus(evs), suspicious: suspiciousTransitions(evs), newest };
}

export async function applyOutcome(db: pg.Pool, shipmentId: string, outcome: AdapterOutcome, source: string, durationMs: number) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const row = (await client.query(`SELECT * FROM shipments WHERE id=$1 FOR UPDATE`, [shipmentId])).rows[0];
    if (!row || row.deleted_at) {
      await client.query("ROLLBACK");
      return null;
    }
    const now = new Date();
    await client.query(
      `INSERT INTO tracking_snapshots (shipment_id, source, ok, error_code, duration_ms, raw, raw_text) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [shipmentId, source, outcome.ok, outcome.ok ? null : outcome.code, Math.round(durationMs), outcome.ok ? JSON.stringify(outcome.raw ?? null) : null, outcome.ok ? null : outcome.message],
    );
    const cfg = (await getConfigs(db)).get(row.courier_id) ?? DEFAULT_CONFIG;
    if (outcome.ok) {
      await mergeEvents(client, shipmentId, outcome.events);
      const { status, suspicious, newest } = await recompute(client, shipmentId);
      const next = nextCheckAfterSuccess(status, now, cfg, getCourier(row.courier_id));
      const lastEventAt = newest?.occurredAt ? new Date(newest.occurredAt) : null;
      await client.query(
        `UPDATE shipments SET status=$2, raw_status=COALESCE($3, raw_status), origin=COALESCE($4, origin), destination=COALESCE($5, destination),
           estimated_delivery=COALESCE($6, estimated_delivery), last_event_at=$7, last_event_description=$8, last_checked_at=$9, last_success_at=$9,
           last_success_source=$10, last_error_code=NULL, last_error_message=NULL, consecutive_failures=0, next_check_at=$11, stale=$12,
           suspicious=$13, updated_at=now() WHERE id=$1`,
        [shipmentId, status, outcome.rawStatus, outcome.origin, outcome.destination, outcome.estimatedDelivery, lastEventAt, newest?.description ?? null,
          now, source, next, isStale(status, lastEventAt, new Date(row.created_at), now), JSON.stringify(suspicious)],
      );
    } else {
      const failures = row.consecutive_failures + 1;
      const next = nextCheckAfterFailure(failures, outcome.retryable, now);
      await client.query(
        `UPDATE shipments SET last_checked_at=$2, last_error_code=$3, last_error_message=$4, last_error_at=$2, consecutive_failures=$5,
           next_check_at=$6, stale=$7, updated_at=now() WHERE id=$1`,
        [shipmentId, now, outcome.code, outcome.message, failures, next, isStale(row.status, row.last_event_at ? new Date(row.last_event_at) : null, new Date(row.created_at), now)],
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

/** The "paste result" fallback: events typed or copied in by the person from the courier's own page. */
export async function applyPaste(db: pg.Pool, userId: string, id: string, text: string) {
  const row = await getShipmentRow(db, userId, id);
  if (!row) throw new AppError(404, "not_found", "No such shipment.");
  if (!text || text.length > 100_000) throw new AppError(400, "invalid_paste", "Paste between 1 and 100,000 characters.");
  const country: Country = (row.country as Country) || "INTL";
  const parsed = parsePastedHistory(text, country);
  const client = await db.connect();
  let added = 0;
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO tracking_snapshots (shipment_id, source, ok, raw_text) VALUES ($1,'manual',$2,$3)`, [id, parsed.events.length > 0, text]);
    if (parsed.events.length) {
      added = await mergeEvents(client, id, parsed.events);
      const { status, suspicious, newest } = await recompute(client, id);
      const lastEventAt = newest?.occurredAt ? new Date(newest.occurredAt) : null;
      const now = new Date();
      await client.query(
        `UPDATE shipments SET status=$2, last_event_at=$3, last_event_description=$4, last_success_at=$5, last_success_source='manual',
           stale=$6, suspicious=$7, updated_at=now() WHERE id=$1`,
        [id, status, lastEventAt, newest?.description ?? null, now, isStale(status, lastEventAt, new Date(row.created_at), now), JSON.stringify(suspicious)],
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return { parsed: parsed.events.length, added, skippedLines: parsed.skippedLines, row: (await getShipmentRow(db, userId, id))! };
}

export async function setCourierConfig(db: pg.Pool, courierId: string, body: { publicLookupEnabled?: boolean; termsReviewed?: boolean; termsNote?: string | null; officialApiEnabled?: boolean; maxConcurrency?: number; exceptionIntervalMin?: number | null }) {
  if (!getCourier(courierId)) throw new AppError(404, "not_found", "Unknown courier.");
  if (body.publicLookupEnabled && !body.termsReviewed) {
    const cur = (await db.query(`SELECT terms_reviewed_at FROM integration_configs WHERE courier_id=$1`, [courierId])).rows[0];
    if (!cur?.terms_reviewed_at) throw new AppError(400, "terms_not_reviewed", "Record a terms review (termsReviewed: true and a note) before switching on a public lookup.");
  }
  await db.query(
    `UPDATE integration_configs SET
       public_lookup_enabled = COALESCE($2, public_lookup_enabled),
       terms_reviewed_at = CASE WHEN $3::boolean IS TRUE THEN now() WHEN $3::boolean IS FALSE THEN NULL ELSE terms_reviewed_at END,
       terms_note = COALESCE($4, terms_note),
       official_api_enabled = COALESCE($5, official_api_enabled),
       max_concurrency = COALESCE($6, max_concurrency),
       exception_interval_min = CASE WHEN $8 THEN $7 ELSE exception_interval_min END,
       updated_at = now()
     WHERE courier_id=$1`,
    [courierId, body.publicLookupEnabled ?? null, body.termsReviewed ?? null, body.termsNote ?? null, body.officialApiEnabled ?? null,
      body.maxConcurrency ?? null, body.exceptionIntervalMin ?? null, body.exceptionIntervalMin !== undefined],
  );
  if (body.termsReviewed === false) await db.query(`UPDATE integration_configs SET public_lookup_enabled=false WHERE courier_id=$1`, [courierId]);
  // Shipments of this courier that were manual-only may now have an automatic method (or lose it).
  const ships = await db.query(`SELECT * FROM shipments WHERE courier_id=$1 AND deleted_at IS NULL`, [courierId]);
  const cfg = (await getConfigs(db)).get(courierId)!;
  for (const s of ships.rows) {
    const choice = chooseMethod(getCourier(courierId), cfg, process.env);
    if (choice.adapter && s.next_check_at === null && !["DELIVERED", "CANCELLED", "RETURNED_TO_SENDER"].includes(s.status)) {
      await db.query(`UPDATE shipments SET next_check_at=now(), last_error_code=NULL, last_error_message=NULL WHERE id=$1`, [s.id]);
      await enqueue(db, s.id, "scheduled");
    } else if (!choice.adapter) {
      await db.query(`UPDATE shipments SET next_check_at=NULL, last_error_code='manual_only', last_error_message=$2 WHERE id=$1`, [s.id, choice.reason]);
      await db.query(`DELETE FROM tracking_jobs WHERE shipment_id=$1 AND state='queued'`, [s.id]);
    }
  }
  return cfg;
}
