/**
 * Core types shared by every layer. The tracking engine never depends on the API or the dashboard.
 */

export const STATUSES = [
  "LABEL_CREATED",
  "PICKED_UP",
  "ACCEPTED",
  "IN_TRANSIT",
  "ARRIVED_AT_FACILITY",
  "DEPARTED_FACILITY",
  "CUSTOMS_CLEARANCE",
  "CUSTOMS_HOLD",
  "OUT_FOR_DELIVERY",
  "DELIVERY_ATTEMPTED",
  "DELIVERY_FAILED",
  "DELIVERED",
  "RETURN_TO_ORIGIN",
  "RETURN_IN_TRANSIT",
  "RETURNED_TO_SENDER",
  "CANCELLED",
  "EXCEPTION",
  "UNKNOWN",
] as const;
export type Status = (typeof STATUSES)[number];

export type Country = "IN" | "ID" | "INTL";

/**
 * How a courier can be tracked by this system. Shown to the user exactly as it is, never upgraded by guesswork.
 * - public_lookup: an independent adapter reads the courier's public tracking lookup (no credentials).
 * - official_api: the courier's own API, needs credentials the user supplies.
 * - manual: the user opens the courier's page and pastes the result text; the engine parses it.
 */
export type IntegrationMethod = "public_lookup" | "official_api" | "manual";

/** The A/B/C/D classes from the compatibility report. */
export type KeyClass = "NO_API_KEY_REQUIRED" | "OPTIONAL_API" | "API_REQUIRED" | "PARTIALLY_SUPPORTED" | "UNSUPPORTED";

/** Honest test state of an integration. Changes only when a real test happens. */
export type TestState = "implemented" | "mock_tested" | "live_tested" | "requires_credentials" | "restricted" | "unavailable";

/** Whether the courier's terms allow automated retrieval. "verified" only when the terms say so. */
export type AutomationPermission = "verified" | "unverified" | "no";

export interface TrackingEvent {
  /** ISO 8601 with offset as reported (converted to UTC when stored). Null when the courier gave no usable time. */
  occurredAt: string | null;
  /** IANA time zone the courier's local time was read in. */
  timeZone: string | null;
  /** Exact courier wording, never changed. */
  description: string;
  location: string | null;
  /** Courier's own status code or label, if it gave one. */
  rawStatus: string | null;
  status: Status;
  /** Where the event came from. */
  source: IntegrationMethod;
}

export interface AdapterResult {
  ok: true;
  courierId: string;
  trackingNumber: string;
  rawStatus: string | null;
  events: TrackingEvent[];
  estimatedDelivery: string | null;
  origin: string | null;
  destination: string | null;
  /** Unmodified payload kept for audit (JSON or text). */
  raw: unknown;
}

export type AdapterErrorCode =
  | "not_found"
  | "disabled"
  | "robots_disallowed"
  | "blocked"
  | "captcha_required"
  | "rate_limited"
  | "timeout"
  | "network"
  | "unrecognized_response"
  | "credentials_missing"
  | "manual_only"
  | "needs_input";

export interface AdapterFailure {
  ok: false;
  courierId: string;
  code: AdapterErrorCode;
  message: string;
  retryable: boolean;
}

export type AdapterOutcome = AdapterResult | AdapterFailure;

export interface DetectionCandidate {
  courierId: string;
  confidence: number; // 0..1
  reason: string;
}
