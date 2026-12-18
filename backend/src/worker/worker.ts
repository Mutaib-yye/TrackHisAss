/**
 * Background worker, run as its own process (npm run worker). It:
 * - schedules due shipments into the job table (one open job per shipment, enforced by a unique index),
 * - claims ready jobs with FOR UPDATE SKIP LOCKED, so several workers never take the same job,
 * - limits concurrency per courier and spaces requests per host,
 * - puts back jobs left "running" by a crashed worker,
 * - marks shipments stale when no new courier event has come for a long time.
 */
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { getCourier } from "../core/registry.js";
import { closePool, getPool } from "../db/pool.js";
import { HostLimiter } from "../net/http.js";
import { RobotsGuard } from "../net/robots.js";
import { runCheck, type RunnerDeps } from "../tracking/runner.js";
import { intervals } from "../tracking/schedule.js";
import { enqueue, getConfigs, syncCouriers } from "../tracking/service.js";

const WORKER_ID = `${hostname()}:${process.pid}`;
const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), worker: WORKER_ID, msg, ...extra }));

export async function scheduleDue(db: pg.Pool) {
  const due = await db.query(
    `SELECT id FROM shipments WHERE deleted_at IS NULL AND next_check_at IS NOT NULL AND next_check_at <= now()
     AND NOT EXISTS (SELECT 1 FROM tracking_jobs j WHERE j.shipment_id = shipments.id AND j.state IN ('queued','running'))
     ORDER BY next_check_at LIMIT 200`,
  );
  for (const r of due.rows) await enqueue(db, r.id, "scheduled");
  return due.rowCount ?? 0;
}

export async function recoverStuck(db: pg.Pool) {
  const r = await db.query(`UPDATE tracking_jobs SET state='queued', locked_at=NULL, locked_by=NULL WHERE state='running' AND locked_at < now() - interval '10 minutes'`);
  return r.rowCount ?? 0;
}

export async function markStale(db: pg.Pool) {
  const h = intervals().staleHours;
  await db.query(
    `UPDATE shipments SET stale = (COALESCE(last_event_at, created_at) < now() - make_interval(hours => $1))
     WHERE deleted_at IS NULL AND status NOT IN ('DELIVERED','CANCELLED','RETURNED_TO_SENDER')
       AND stale <> (COALESCE(last_event_at, created_at) < now() - make_interval(hours => $1))`,
    [h],
  );
}

export async function claim(db: pg.Pool, n: number) {
  const r = await db.query(
    `UPDATE tracking_jobs SET state='running', locked_at=now(), locked_by=$2, attempts = attempts + 1
     WHERE id IN (SELECT id FROM tracking_jobs WHERE state='queued' AND run_at <= now() ORDER BY run_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING id, shipment_id`,
    [n, WORKER_ID],
  );
  return r.rows as { id: number; shipment_id: string }[];
}

export async function finish(db: pg.Pool, jobId: number, ok: boolean, err?: string) {
  await db.query(`UPDATE tracking_jobs SET state=$2, finished_at=now(), last_error=$3 WHERE id=$1`, [jobId, ok ? "done" : "failed", err ?? null]);
}

/** One pass of the loop; exported for tests. */
export async function tick(db: pg.Pool, deps: RunnerDeps, running: Map<string, number>, maxParallel = 4) {
  await scheduleDue(db);
  const free = maxParallel - [...running.values()].reduce((a, b) => a + b, 0);
  if (free <= 0) return [];
  const jobs = await claim(db, free);
  const cfgs = await getConfigs(db);
  const tasks: Promise<void>[] = [];
  for (const job of jobs) {
    const row = (await db.query(`SELECT courier_id FROM shipments WHERE id=$1`, [job.shipment_id])).rows[0];
    const courierId = row?.courier_id ?? "none";
    const limit = cfgs.get(courierId)?.max_concurrency ?? 1;
    if ((running.get(courierId) ?? 0) >= limit) {
      // Courier busy: give the job back, a few seconds later.
      await db.query(`UPDATE tracking_jobs SET state='queued', locked_at=NULL, locked_by=NULL, run_at=now() + interval '5 seconds' WHERE id=$1`, [job.id]);
      continue;
    }
    running.set(courierId, (running.get(courierId) ?? 0) + 1);
    tasks.push(
      runCheck(db, job.shipment_id, deps)
        .then((o) => finish(db, job.id, !!o?.ok, o && !o.ok ? o.code : undefined))
        .catch(async (e) => {
          log("job crashed", { job: job.id, error: String(e) });
          await finish(db, job.id, false, String(e).slice(0, 300));
        })
        .finally(() => running.set(courierId, (running.get(courierId) ?? 1) - 1)),
    );
  }
  await Promise.all(tasks);
  return jobs;
}

async function main() {
  const db = getPool();
  await syncCouriers(db);
  const deps: RunnerDeps = { limiter: new HostLimiter(), robots: new RobotsGuard(), log };
  const running = new Map<string, number>();
  let stop = false;
  const shutdown = () => {
    stop = true;
    log("stopping");
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  log("worker started", { couriersWithAdapters: ["ekart", "delhivery", "dhl"].filter((c) => getCourier(c)) });
  let lastHousekeeping = 0;
  while (!stop) {
    try {
      if (Date.now() - lastHousekeeping > 60_000) {
        await recoverStuck(db);
        await markStale(db);
        lastHousekeeping = Date.now();
      }
      await tick(db, deps, running, Number(process.env.UPT_WORKER_PARALLEL || 4));
    } catch (e) {
      log("loop error", { error: String(e) });
    }
    await new Promise((r) => setTimeout(r, Number(process.env.UPT_WORKER_POLL_MS || 2000)));
  }
  await closePool();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
