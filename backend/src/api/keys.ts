import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type pg from "pg";

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

/** Creates a key and returns it once. Only its hash and a short prefix are stored. */
export async function createApiKey(db: pg.Pool, opts: { userName: string; email?: string | null; keyName: string; scopes?: string[] }) {
  const user =
    (opts.email ? (await db.query(`SELECT id FROM users WHERE email=$1`, [opts.email])).rows[0] : null) ??
    (await db.query(`INSERT INTO users (name, email) VALUES ($1,$2) RETURNING id`, [opts.userName, opts.email ?? null])).rows[0];
  const key = `upt_${randomBytes(24).toString("base64url")}`;
  await db.query(`INSERT INTO api_keys (user_id, name, prefix, key_hash, scopes) VALUES ($1,$2,$3,$4,$5)`, [
    user.id,
    opts.keyName,
    key.slice(0, 10),
    hashKey(key),
    opts.scopes ?? ["track"],
  ]);
  return { key, userId: user.id as string };
}

export interface KeyRecord {
  id: string;
  user_id: string;
  scopes: string[];
  rate_limit_per_min: number;
  daily_quota: number;
}

export async function lookupKey(db: pg.Pool, key: string): Promise<KeyRecord | null> {
  if (!/^upt_[A-Za-z0-9_-]{20,64}$/.test(key)) return null;
  const h = hashKey(key);
  const r = await db.query(`SELECT id, user_id, scopes, rate_limit_per_min, daily_quota, key_hash FROM api_keys WHERE key_hash=$1 AND revoked_at IS NULL`, [h]);
  const row = r.rows[0];
  if (!row || !timingSafeEqual(Buffer.from(row.key_hash), Buffer.from(h))) return null;
  return row;
}
