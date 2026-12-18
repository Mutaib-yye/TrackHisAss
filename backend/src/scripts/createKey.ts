/** Usage: npm run create-key -- --name "You" [--email you@example.com] [--key-name dashboard] [--admin] */
import { closePool, getPool } from "../db/pool.js";
import { migrate } from "../db/migrate.js";
import { createApiKey } from "../api/keys.js";
import { syncCouriers } from "../tracking/service.js";

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const db = getPool();
try {
  await migrate(db);
  await syncCouriers(db);
  const { key } = await createApiKey(db, {
    userName: arg("name") || "Owner",
    email: arg("email") ?? null,
    keyName: arg("key-name") || "default",
    scopes: process.argv.includes("--admin") ? ["track", "admin"] : ["track"],
  });
  console.log("New API key (shown once, store it in your .env as UPT_API_KEY):\n" + key);
} finally {
  await closePool();
}
