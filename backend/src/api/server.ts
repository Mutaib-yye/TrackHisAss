import { fileURLToPath } from "node:url";
import { closePool, getPool } from "../db/pool.js";
import { migrate } from "../db/migrate.js";
import { applyEnvPublicLookups, syncCouriers } from "../tracking/service.js";
import { buildApp } from "./app.js";

async function main() {
  const db = getPool();
  if (process.env.UPT_AUTO_MIGRATE !== "false") await migrate(db);
  await syncCouriers(db);
  const lookups = await applyEnvPublicLookups(db);
  if (lookups.applied.length) console.log(`Public lookups switched on from .env: ${lookups.applied.join(", ")}`);
  if (lookups.skipped.length) console.warn(`Ignored in UPT_PUBLIC_LOOKUPS (no public lookup for these couriers): ${lookups.skipped.join(", ")}`);
  const app = await buildApp(db, { logger: process.env.NODE_ENV !== "test" });
  const port = Number(process.env.PORT || 4000);
  await app.listen({ port, host: process.env.HOST || "127.0.0.1" });
  const stop = async () => {
    await app.close();
    await closePool();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
