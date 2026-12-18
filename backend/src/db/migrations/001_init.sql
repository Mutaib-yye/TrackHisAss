-- Universal Parcel Tracker: initial schema.
-- Keeps only what tracking needs: no addresses, phone numbers or recipient names are stored by the engine.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  email       text UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE api_keys (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name               text NOT NULL,
  prefix             text NOT NULL,              -- first characters, shown in lists
  key_hash           text NOT NULL UNIQUE,       -- sha256 of the full key; the key itself is never stored
  scopes             text[] NOT NULL DEFAULT ARRAY['track'],
  rate_limit_per_min integer NOT NULL DEFAULT 120,
  daily_quota        integer NOT NULL DEFAULT 5000,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_used_at       timestamptz,
  revoked_at         timestamptz
);

-- Mirror of the carrier registry in code, refreshed at startup, so SQL and reports can join on it.
CREATE TABLE couriers (
  id             text PRIMARY KEY,
  name           text NOT NULL,
  country        text NOT NULL,
  key_class      text NOT NULL,
  test_state     text NOT NULL,
  tracking_page  text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Owner-controlled switches per courier. Credentials are NOT stored here: only the names of env vars.
CREATE TABLE integration_configs (
  courier_id              text PRIMARY KEY REFERENCES couriers(id) ON DELETE CASCADE,
  public_lookup_enabled   boolean NOT NULL DEFAULT false,
  terms_reviewed_at       timestamptz,
  terms_note              text,
  official_api_enabled    boolean NOT NULL DEFAULT true,
  max_concurrency         integer NOT NULL DEFAULT 1,
  exception_interval_min  integer,
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shipments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tracking_number       text NOT NULL,
  courier_id            text REFERENCES couriers(id),
  courier_source        text NOT NULL DEFAULT 'detected' CHECK (courier_source IN ('detected','manual')),
  detection_confidence  real,
  detection_candidates  jsonb NOT NULL DEFAULT '[]',
  country               text,
  label                 text,
  notes                 text,
  status                text NOT NULL DEFAULT 'UNKNOWN',
  raw_status            text,
  origin                text,
  destination           text,
  estimated_delivery    timestamptz,
  last_event_at         timestamptz,
  last_event_description text,
  last_checked_at       timestamptz,
  last_success_at       timestamptz,
  last_success_source   text,
  last_error_code       text,
  last_error_message    text,
  last_error_at         timestamptz,
  consecutive_failures  integer NOT NULL DEFAULT 0,
  next_check_at         timestamptz,
  stale                 boolean NOT NULL DEFAULT false,
  suspicious            jsonb NOT NULL DEFAULT '[]',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz
);
CREATE UNIQUE INDEX shipments_unique_active ON shipments (user_id, tracking_number, coalesce(courier_id, '')) WHERE deleted_at IS NULL;
CREATE INDEX shipments_user_list ON shipments (user_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX shipments_due ON shipments (next_check_at) WHERE deleted_at IS NULL AND next_check_at IS NOT NULL;
CREATE INDEX shipments_number ON shipments (tracking_number);

CREATE TABLE tracking_events (
  id            bigserial PRIMARY KEY,
  shipment_id   uuid NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  event_key     text NOT NULL,
  occurred_at   timestamptz,
  time_zone     text,
  description   text NOT NULL,
  location      text,
  raw_status    text,
  status        text NOT NULL,
  source        text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shipment_id, event_key)
);
CREATE INDEX tracking_events_timeline ON tracking_events (shipment_id, occurred_at DESC NULLS LAST);

-- Every courier answer, success or failure, kept as received ("never discard raw data").
CREATE TABLE tracking_snapshots (
  id           bigserial PRIMARY KEY,
  shipment_id  uuid NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  source       text NOT NULL,              -- public_lookup | official_api | manual
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  ok           boolean NOT NULL,
  error_code   text,
  duration_ms  integer,
  raw          jsonb,
  raw_text     text
);
CREATE INDEX tracking_snapshots_shipment ON tracking_snapshots (shipment_id, fetched_at DESC);

-- Persistent job queue for the worker (SELECT ... FOR UPDATE SKIP LOCKED).
CREATE TABLE tracking_jobs (
  id          bigserial PRIMARY KEY,
  shipment_id uuid NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  reason      text NOT NULL DEFAULT 'scheduled',   -- new | scheduled | manual | retry
  state       text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed')),
  run_at      timestamptz NOT NULL DEFAULT now(),
  attempts    integer NOT NULL DEFAULT 0,
  locked_at   timestamptz,
  locked_by   text,
  last_error  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
-- At most one open job per shipment: no duplicate jobs.
CREATE UNIQUE INDEX tracking_jobs_one_open ON tracking_jobs (shipment_id) WHERE state IN ('queued','running');
CREATE INDEX tracking_jobs_ready ON tracking_jobs (run_at) WHERE state = 'queued';

CREATE TABLE api_request_logs (
  id          bigserial PRIMARY KEY,
  api_key_id  uuid REFERENCES api_keys(id) ON DELETE SET NULL,
  method      text NOT NULL,
  route       text NOT NULL,
  status      integer NOT NULL,
  duration_ms real NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_request_logs_key_day ON api_request_logs (api_key_id, created_at);

-- Remembered manual courier corrections, by number shape.
CREATE TABLE detection_overrides (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shape       text NOT NULL,
  courier_id  text NOT NULL REFERENCES couriers(id) ON DELETE CASCADE,
  count       integer NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, shape, courier_id)
);

CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
