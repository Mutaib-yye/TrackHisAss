export type Status =
  | "LABEL_CREATED" | "PICKED_UP" | "ACCEPTED" | "IN_TRANSIT" | "ARRIVED_AT_FACILITY" | "DEPARTED_FACILITY" | "CUSTOMS_CLEARANCE"
  | "CUSTOMS_HOLD" | "OUT_FOR_DELIVERY" | "DELIVERY_ATTEMPTED" | "DELIVERY_FAILED" | "DELIVERED" | "RETURN_TO_ORIGIN"
  | "RETURN_IN_TRANSIT" | "RETURNED_TO_SENDER" | "CANCELLED" | "EXCEPTION" | "UNKNOWN";

export interface Shipment {
  trackingId: string;
  trackingNumber: string;
  courier: { id: string; name: string; country: "IN" | "ID" | "INTL"; trackingPage: string | null } | null;
  courierSource: "detected" | "manual";
  detectionConfidence: number | null;
  detectionCandidates: { courierId: string; confidence: number; reason: string }[];
  country: string | null;
  label: string | null;
  notes: string | null;
  hasPhoneDigits: boolean;
  status: Status;
  originalStatus: string | null;
  origin: string | null;
  destination: string | null;
  estimatedDelivery: string | null;
  lastEvent: { occurredAt: string | null; timeZone: string | null; description: string; location: string | null; status: Status } | null;
  lastCourierEventAt: string | null;
  lastSuccessfulCheckAt: string | null;
  lastSuccessSource: "public_lookup" | "official_api" | "manual" | null;
  lastCheckAttemptAt: string | null;
  nextCheckAt: string | null;
  automatic: boolean;
  stale: boolean;
  suspicious: string[];
  error: { code: string; message: string; at: string; consecutiveFailures: number } | null;
  createdAt: string;
  updatedAt: string;
}

export interface TrackingEvent {
  occurredAt: string | null;
  timeZone: string | null;
  description: string;
  location: string | null;
  originalStatus: string | null;
  status: Status;
  source: string;
  firstSeenAt: string;
}

export interface Stats { total: number; in_transit: number; out_for_delivery: number; delivered: number; exceptions: number; needs_attention: number }

export interface CourierInfo {
  id: string;
  name: string;
  country: "IN" | "ID" | "INTL";
  keyClass: string;
  methods: string[];
  testState: string;
  automationPermission: string;
  trackingPage: string | null;
  automaticNow: string | null;
  automaticReason: string | null;
  publicLookupEnabled: boolean;
  termsReviewedAt: string | null;
  credentialEnv: string[];
  credentialsPresent: { name: string; set: boolean }[];
  notes: string;
}
