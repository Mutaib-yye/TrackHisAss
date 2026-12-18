# Universal Parcel Tracker

A small, self-hosted AfterShip-style tracker for India and Indonesia parcels. Paste one or many tracking numbers, the
courier is detected from the number, and each parcel gets a clean timeline. No AfterShip, 17TRACK or other aggregator
is used, and no CAPTCHA, login or anti-bot protection is ever bypassed.

**How a parcel gets updates**

1. **Official courier API**, when you add your own key (DHL, Delhivery today). Automatic.
2. **Public lookup**, for couriers whose own tracking page needs no key, login or CAPTCHA (Ekart and ID Express
   today). The adapter makes the same requests the page makes. Ships switched **off**; you switch it on per courier
   after reading that courier's terms, either on the Couriers page or in `.env` with `UPT_PUBLIC_LOOKUPS=ekart,idexpress`
   and `UPT_PUBLIC_LOOKUPS_TERMS_NOTE="what you read and when"`. ID Express, like its own page, needs the last 4
   digits of the recipient's or sender's phone, which you add on the shipment.
3. **Paste from the courier page**, for every courier. Open the courier's page (doing any CAPTCHA yourself, like any
   visitor), copy the history, paste it. Lines with a date become timeline events.

Nothing is invented: no date, no event; unclear wording becomes "Status unclear"; a parcel is only "Delivered" when the
newest courier event clearly says so. The courier's original words are kept on every event, and every raw answer is
stored.

## What's in the box

```
backend/   Node + TypeScript + Fastify API, Postgres schema, background worker, tests
  src/core/       status rules (EN + Bahasa Indonesia), detection, timezones, paste parser, carrier registry
  src/couriers/   adapters: india/ekart.ts, indonesia/idexpress.ts, india/delhivery.ts, intl/dhl.ts (+ shared helpers)
  src/net/        HTTP client (timeouts, honest user agent, per-host spacing) and robots.txt guard
  src/tracking/   storing results, scheduling, method choice
  src/worker/     job queue worker (Postgres, FOR UPDATE SKIP LOCKED)
  src/api/        REST API, API keys, rate limits, metrics, Swagger at /docs
web/       Next.js + Tailwind dashboard (talks to the API through its own server, so the key never reaches the browser)
docs/      openapi.json, LIVE_TESTS.md, REPORT.md
```

## Run it on your Mac (no Docker)

You need Node 20+ and PostgreSQL 14+ (`brew install node postgresql@16 && brew services start postgresql@16`).

```bash
createdb upt
cp .env.example .env          # then edit DATABASE_URL, e.g. postgres://localhost:5432/upt

cd backend
npm install
export $(grep -v '^#' ../.env | xargs)    # or use direnv
npm run create-key -- --name "You" --admin   # prints a key once; put it in .env as UPT_API_KEY
npm run dev                                 # API on http://127.0.0.1:4000, Swagger at /docs
# in a second terminal (same env):
npm run worker:dev                          # background checks

cd ../web
npm install
UPT_API_KEY=... UPT_BACKEND_URL=http://127.0.0.1:4000 npm run dev   # dashboard on http://localhost:3000
```

## Run it with Docker

```bash
cp .env.example .env      # set POSTGRES_PASSWORD
docker compose up -d db api
docker compose exec api node dist/scripts/createKey.js --name "You" --admin   # copy the key into .env as UPT_API_KEY
docker compose up -d      # starts worker and web too; dashboard on http://localhost:3000
```

All ports are bound to 127.0.0.1. Before putting it on the internet, add a reverse proxy with HTTPS (Caddy or nginx),
keep the API key secret, and back up the database (`pg_dump upt > backup.sql`, daily). Public deployment is a separate
step and needs your go-ahead.

## Tests

```bash
cd backend
createdb upt_test           # or set TEST_DATABASE_URL
npm test                    # 56 tests: rules, parsing, time zones, detection, robots, timeouts, rate limits, API + worker
```

Courier answers in automated tests are **mock data**. They prove the engine handles a given answer correctly, not that
a courier currently answers that way. Live checks are recorded separately in `docs/LIVE_TESTS.md`.

## API in one minute

Send the key as `x-api-key: upt_...` (or `Authorization: Bearer upt_...`). Full spec: `/docs` or `docs/openapi.json`.

| Method | Path | What it does |
| --- | --- | --- |
| POST | /api/v1/track | Add up to 50 numbers (`trackingNumbers`, optional `courierId`, `countryHint`, `label`). Send `Idempotency-Key` to make retries safe. |
| GET | /api/v1/track/:trackingId | Shipment plus latest 50 events, from stored data |
| GET | /api/v1/track/:trackingId/events | Full timeline |
| POST | /api/v1/track/:trackingId/refresh | Queue a check now (or say why there's no automatic method) |
| POST | /api/v1/track/:trackingId/paste | Add events from text copied off the courier page |
| GET | /api/v1/shipments | List with `group`, `country`, `q` filters and dashboard stats |
| PATCH | /api/v1/shipments/:trackingId | Rename, notes, change courier (remembered for similar numbers), `phoneLast4` for ID Express |
| DELETE | /api/v1/shipments/:trackingId | Stop tracking |
| GET | /api/v1/detect?number= | Courier candidates with confidence |
| GET | /api/v1/couriers | Support level of every courier, right now |
| PUT | /api/v1/couriers/:id/config | Admin: switch a public lookup on (needs a recorded terms review) or off |
| GET | /api/v1/health | No key needed |
| GET | /api/v1/metrics | Latency percentiles, job and check counts |

Errors always look like `{ "error": { "code": "...", "message": "..." } }`.

Each shipment shows three separate times so stored data is never mistaken for live data: the courier's last event
(`lastCourierEventAt`), the last successful check (`lastSuccessfulCheckAt`, with its source), and the last attempt
(`lastCheckAttemptAt`).

## Adding a courier

1. Add an entry to `backend/src/core/registry.ts` (name, country, number patterns, tracking page, honest test state).
2. If it gets an automatic method, write `backend/src/couriers/<country>/<id>.ts` implementing `CourierAdapter`, list
   its hosts in the registry, add it to `couriers/index.ts`, and add mock tests.
3. Public lookups must pass the robots guard, and stay off until the terms are reviewed. Never add CAPTCHA solving,
   login automation, proxy rotation, or routes that dodge a check the courier's own page applies (for example calling a
   mobile app's private API with its embedded keys because the website has a CAPTCHA).
