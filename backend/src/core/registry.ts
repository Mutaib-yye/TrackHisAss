/**
 * Carrier registry. One entry per courier: what it is, how it can be tracked, and how far that has been tested.
 * Adding a courier = adding an entry here (plus an adapter file if it gets an automatic method).
 *
 * Honesty rules baked in:
 * - `testState` says what has actually happened. Nothing here is "live_tested" until a real number was checked against
 *   the courier and the result recorded in docs/LIVE_TESTS.md.
 * - `automationPermission` is "verified" only when the courier's terms were read and allow automated lookups. No courier
 *   is verified yet, so every public lookup ships switched off until the owner reviews the terms and turns it on.
 * - `trackingPage` is a page a person opens and types the number into. It is not used by the engine.
 */
import type { AutomationPermission, Country, IntegrationMethod, KeyClass, TestState } from "./types.js";

export interface Pattern {
  re: RegExp;
  confidence: number; // 0..1 before country context
  note: string;
}

export interface CourierDef {
  id: string;
  name: string;
  country: Country;
  keyClass: KeyClass;
  methods: IntegrationMethod[]; // "manual" = open the courier page and paste the result
  testState: TestState;
  automationPermission: AutomationPermission;
  trackingPage: string | null;
  patterns: Pattern[];
  notes: string;
  /** Hostnames an automatic adapter may call. Used for robots checks and per-host rate limits. */
  hosts?: string[];
  /** Courier-specific polling interval for exceptions, minutes. */
  exceptionIntervalMin?: number;
  /** Env vars an official API adapter needs. Names only, never values. */
  credentialEnv?: string[];
}

const p = (re: RegExp, confidence: number, note: string): Pattern => ({ re, confidence, note });

const MANUAL_NOTE = "Open the courier page, then paste what it shows; the paste is parsed into the timeline.";

export const COURIERS: CourierDef[] = [
  // ---------------- India ----------------
  {
    id: "delhivery",
    name: "Delhivery",
    country: "IN",
    keyClass: "OPTIONAL_API",
    methods: ["official_api", "manual"],
    testState: "requires_credentials",
    automationPermission: "no",
    trackingPage: "https://www.delhivery.com/tracking",
    patterns: [p(/^\d{12,14}$/, 0.5, "12–14 digit waybill (overlaps Ekart, Xpressbees)"), p(/^\d{11}$/, 0.2, "some 11-digit waybills")],
    notes:
      "robots.txt disallows the public tracking paths, so there is no public lookup. Official tracking API works with a Delhivery client token (DELHIVERY_API_TOKEN). Ecom Express shipments moved to Delhivery after the 2025 acquisition.",
    hosts: ["track.delhivery.com"],
    credentialEnv: ["DELHIVERY_API_TOKEN"],
  },
  {
    id: "ecom-express",
    name: "Ecom Express",
    country: "IN",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "implemented",
    automationPermission: "unverified",
    trackingPage: "https://www.ecomexpress.in/",
    patterns: [p(/^\d{10}$/, 0.3, "10-digit AWB (unconfirmed)")],
    notes: "Now part of Delhivery. Robots and terms could not be read from here. Manual paste only.",
  },
  {
    id: "xpressbees",
    name: "Xpressbees",
    country: "IN",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://www.xpressbees.com/shipment/tracking",
    patterns: [p(/^1\d{13}$/, 0.65, "14 digits starting with 1 (overlaps Anteraja)")],
    notes: "Xpressbees's consumer tracker uses a verification flow; the only automated route found calls an internal test (UAT) server instead. Not built. Paste from the courier page.",
  },
  {
    id: "ekart",
    name: "Ekart",
    country: "IN",
    keyClass: "NO_API_KEY_REQUIRED",
    methods: ["public_lookup", "manual"],
    testState: "mock_tested",
    automationPermission: "unverified",
    trackingPage: "https://www.ekartlogistics.in/track-order",
    patterns: [
      p(/^(MYSP|MYN|FMPP|FMPC|FMP[A-Z]?|FKP|EKL)[A-Z0-9]{6,}$/, 0.92, "Flipkart/Ekart prefix"),
      p(/^\d{12,14}$/, 0.25, "numeric id (overlaps Delhivery)"),
    ],
    notes:
      "Public lookup makes the same two requests Ekart's own tracking page makes (page, then its JSON feed with the page's session token). No key, login or CAPTCHA. Off until the owner records a terms review. Not live-tested; an unexpected response is reported, never guessed.",
    hosts: ["ekartlogistics.com"],
  },
  {
    id: "india-post",
    name: "India Post",
    country: "IN",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://www.indiapost.gov.in/",
    patterns: [p(/^[A-Z]{2}\d{9}IN$/, 0.95, "UPU S10 number ending IN")],
    notes: "Tracking form has a CAPTCHA. Not automated, and never will be by solving it. Manual paste only.",
  },
  {
    id: "dtdc",
    name: "DTDC",
    country: "IN",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "implemented",
    automationPermission: "unverified",
    trackingPage: "https://www.dtdc.in/",
    patterns: [p(/^[A-Z]\d{8,10}$/, 0.7, "letter + 8–10 digits"), p(/^\d{9}$/, 0.35, "9 digits")],
    notes: "Robots and terms could not be read from here. Manual paste only.",
  },
  {
    id: "bluedart",
    name: "Blue Dart",
    country: "IN",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://www.bluedart.com/tracking",
    patterns: [p(/^\d{11}$/, 0.55, "11-digit waybill")],
    notes: "Tracking form has an image CAPTCHA. Manual paste only.",
  },
  {
    id: "shadowfax",
    name: "Shadowfax",
    country: "IN",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "implemented",
    automationPermission: "unverified",
    trackingPage: "https://www.shadowfax.in/",
    patterns: [p(/^SF[A-Z0-9]{8,}$/, 0.8, "SF prefix")],
    notes: MANUAL_NOTE,
  },
  {
    id: "amazon-shipping",
    name: "Amazon Shipping (India)",
    country: "IN",
    keyClass: "UNSUPPORTED",
    methods: ["manual"],
    testState: "unavailable",
    automationPermission: "no",
    trackingPage: "https://track.amazon.in/",
    patterns: [],
    notes: "No public lookup known. Manual paste only; pick the courier by hand.",
  },
  ...["professional|The Professional Couriers|https://www.tpcindia.com/", "gati|Gati|https://www.gati.com/", "tci-express|TCI Express|https://www.tciexpress.in/", "trackon|Trackon|https://trackon.in/", "dtdc-intl|DTDC International|https://www.dtdc.in/"].map(
    (s): CourierDef => {
      const [id, name, url] = s.split("|");
      return {
        id,
        name,
        country: "IN",
        keyClass: "PARTIALLY_SUPPORTED",
        methods: ["manual"],
        testState: "implemented",
        automationPermission: "unverified",
        trackingPage: url,
        patterns: [],
        notes: "Not researched yet. " + MANUAL_NOTE,
      };
    },
  ),

  // ---------------- Indonesia ----------------
  {
    id: "spx",
    name: "SPX Express (Shopee)",
    country: "ID",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://spx.co.id/track",
    patterns: [p(/^SPXID\d{8,16}[A-Z]?$/, 0.97, "SPXID prefix")],
    notes: "robots.txt refuses automated fetchers. Manual paste only.",
  },
  {
    id: "jnt",
    name: "J&T Express",
    country: "ID",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://jet.co.id/track",
    patterns: [p(/^J[PXDZ]\d{10,12}$/, 0.93, "JP/JX/JD/JZ prefix")],
    notes: "Tracking asks for captcha verification. Manual paste only.",
  },
  {
    id: "jne",
    name: "JNE",
    country: "ID",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://www.jne.co.id/tracking-package",
    patterns: [p(/^\d{15,16}$/, 0.7, "15–16 digits"), p(/^(CGK|SUB|BDO|JOG|MES|DPS|UPG|BTH|PLM|SRG|BPN|PKU)[A-Z0-9]{9,14}$/, 0.75, "airport-code prefix")],
    notes: "JNE's web tracker asks for the recipient's phone number; the only automated route found uses the My JNE app's guest API with the app's client code, which skips that check. Not built. Paste from the courier page.",
  },
  {
    id: "sicepat",
    name: "SiCepat",
    country: "ID",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://www.sicepat.com/checkAwb",
    patterns: [p(/^00\d{10}$/, 0.85, "12 digits starting 00"), p(/^\d{12}$/, 0.35, "12 digits (overlaps TIKI)")],
    notes: "SiCepat's tracking needs a reCAPTCHA token; the only automated route found generates one through a hidden browser and uses the app's client id. That is bypassing a CAPTCHA, so it is not built. Paste from the courier page.",
  },
  {
    id: "anteraja",
    name: "Anteraja",
    country: "ID",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://anteraja.id/tracking",
    patterns: [p(/^1\d{13}$/, 0.65, "14 digits starting with 1 (overlaps Xpressbees)"), p(/^\d{14,15}$/, 0.3, "14–15 digits")],
    notes: "Anteraja's website tracker uses an image CAPTCHA; the only automated route found imitates the mobile app to skip it. Not built. Paste from the courier page.",
  },
  {
    id: "ninja",
    name: "Ninja Xpress",
    country: "ID",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://www.ninjaxpress.co/id-id/tracking",
    patterns: [p(/^(NV|NLID|NINJA)[A-Z0-9]{6,}$/, 0.9, "NV/NLID prefix")],
    notes: "robots.txt disallows any URL with a query string. Manual paste only.",
  },
  {
    id: "idexpress",
    name: "ID Express",
    country: "ID",
    keyClass: "NO_API_KEY_REQUIRED",
    methods: ["public_lookup", "manual"],
    testState: "mock_tested",
    automationPermission: "unverified",
    trackingPage: "https://www.idexpress.com/lacak-paket",
    patterns: [p(/^ID[A-Z]\d{12,13}$/, 0.93, "ID + letter + 12-13 digits"), p(/^IDS\d{8,}$/, 0.85, "IDS prefix")],
    notes:
      "Public lookup through the requests ID Express's own tracker page makes. Like the page, it needs the last 4 digits of the recipient's or sender's phone, which you add on the shipment. Off until the owner records a terms review. Not live-tested.",
    hosts: ["rest.idexpress.com"],
  },
  {
    id: "pos-indonesia",
    name: "Pos Indonesia",
    country: "ID",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "implemented",
    automationPermission: "unverified",
    trackingPage: "https://www.posindonesia.co.id/id/tracking",
    patterns: [p(/^[A-Z]{2}\d{9}ID$/, 0.95, "UPU S10 ending ID"), p(/^P\d{12,13}$/, 0.8, "P + 12–13 digits")],
    notes: MANUAL_NOTE,
  },
  {
    id: "lion-parcel",
    name: "Lion Parcel",
    country: "ID",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://lionparcel.com/track/stt",
    patterns: [p(/^\d{2}LP\d{8,}$/, 0.85, "STT with LP")],
    notes: "Lion Parcel's tracker sends a reCAPTCHA token and blocks outside requests; the only automated route found skips the token and disguises its origin. Not built. Paste from the courier page.",
  },
  {
    id: "tiki",
    name: "TIKI",
    country: "ID",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "restricted",
    automationPermission: "no",
    trackingPage: "https://www.tiki.id/id/track",
    patterns: [p(/^\d{12}$/, 0.35, "12 digits (overlaps SiCepat)")],
    notes: "TIKI's website tracker uses reCAPTCHA; the only automated route found signs requests with a key taken from the Android app. Not built. Paste from the courier page.",
  },
  ...["sap-express|SAP Express|https://www.sap-express.id/", "jnt-cargo|J&T Cargo|https://www.jtcargo.id/", "paxel|Paxel|https://paxel.co/", "indah|Indah Logistik|https://www.indahonline.com/"].map(
    (s): CourierDef => {
      const [id, name, url] = s.split("|");
      return {
        id,
        name,
        country: "ID",
        keyClass: "PARTIALLY_SUPPORTED",
        methods: ["manual"],
        testState: "implemented",
        automationPermission: "unverified",
        trackingPage: url,
        patterns: [],
        notes: "Not researched yet. " + MANUAL_NOTE,
      };
    },
  ),
  ...["gosend|GoSend", "grabexpress|GrabExpress"].map((s): CourierDef => {
    const [id, name] = s.split("|");
    return {
      id,
      name,
      country: "ID",
      keyClass: "UNSUPPORTED",
      methods: ["manual"],
      testState: "unavailable",
      automationPermission: "no",
      trackingPage: null,
      patterns: [],
      notes: "Tracked inside the app or a shared live link, not by a number on a public page. You can still paste updates by hand.",
    };
  }),

  // ---------------- International ----------------
  {
    id: "dhl",
    name: "DHL Express",
    country: "INTL",
    keyClass: "OPTIONAL_API",
    methods: ["official_api", "manual"],
    testState: "requires_credentials",
    automationPermission: "verified",
    trackingPage: "https://www.dhl.com/global-en/home/tracking.html",
    patterns: [p(/^\d{10}$/, 0.55, "10-digit waybill"), p(/^JJD\d{10,}$/, 0.85, "JJD piece id")],
    notes: "Official DHL Shipment Tracking (Unified) API with a free developer key (DHL_API_KEY). Without a key, manual paste.",
    hosts: ["api-eu.dhl.com"],
    credentialEnv: ["DHL_API_KEY"],
  },
  {
    id: "fedex",
    name: "FedEx",
    country: "INTL",
    keyClass: "API_REQUIRED",
    methods: ["manual"],
    testState: "requires_credentials",
    automationPermission: "verified",
    trackingPage: "https://www.fedex.com/en-in/tracking.html",
    patterns: [p(/^\d{12}$/, 0.3, "12 digits"), p(/^\d{15}$/, 0.4, "15 digits")],
    notes: "Automatic tracking needs a FedEx developer account (OAuth). Adapter not built yet. Manual paste.",
  },
  {
    id: "ups",
    name: "UPS",
    country: "INTL",
    keyClass: "API_REQUIRED",
    methods: ["manual"],
    testState: "requires_credentials",
    automationPermission: "verified",
    trackingPage: "https://www.ups.com/track",
    patterns: [p(/^1Z[A-Z0-9]{16}$/, 0.98, "1Z tracking number")],
    notes: "Automatic tracking needs a UPS developer account (OAuth). Adapter not built yet. Manual paste.",
  },
  {
    id: "aramex",
    name: "Aramex",
    country: "INTL",
    keyClass: "API_REQUIRED",
    methods: ["manual"],
    testState: "requires_credentials",
    automationPermission: "unverified",
    trackingPage: "https://www.aramex.com/track",
    patterns: [],
    notes: "Aramex API needs account credentials. Manual paste.",
  },
  {
    id: "usps",
    name: "USPS",
    country: "INTL",
    keyClass: "API_REQUIRED",
    methods: ["manual"],
    testState: "requires_credentials",
    automationPermission: "verified",
    trackingPage: "https://tools.usps.com/go/TrackConfirmAction_input",
    patterns: [p(/^(94|93|92|95)\d{18,20}$/, 0.85, "USPS 20–22 digits"), p(/^[A-Z]{2}\d{9}US$/, 0.95, "UPU S10 ending US")],
    notes: "Architecture only. Manual paste.",
  },
  {
    id: "royal-mail",
    name: "Royal Mail",
    country: "INTL",
    keyClass: "API_REQUIRED",
    methods: ["manual"],
    testState: "requires_credentials",
    automationPermission: "verified",
    trackingPage: "https://www.royalmail.com/track-your-item",
    patterns: [p(/^[A-Z]{2}\d{9}GB$/, 0.95, "UPU S10 ending GB")],
    notes: "Architecture only. Manual paste.",
  },
  {
    id: "singpost",
    name: "SingPost",
    country: "INTL",
    keyClass: "PARTIALLY_SUPPORTED",
    methods: ["manual"],
    testState: "implemented",
    automationPermission: "unverified",
    trackingPage: "https://www.singpost.com/track-items",
    patterns: [p(/^[A-Z]{2}\d{9}SG$/, 0.95, "UPU S10 ending SG")],
    notes: "Architecture only. Manual paste.",
  },
  {
    id: "auspost",
    name: "Australia Post",
    country: "INTL",
    keyClass: "API_REQUIRED",
    methods: ["manual"],
    testState: "requires_credentials",
    automationPermission: "verified",
    trackingPage: "https://auspost.com.au/mypost/track",
    patterns: [p(/^[A-Z]{2}\d{9}AU$/, 0.95, "UPU S10 ending AU")],
    notes: "Architecture only. Manual paste.",
  },
];

const BY_ID = new Map(COURIERS.map((c) => [c.id, c]));
export const getCourier = (id: string | null | undefined) => (id ? BY_ID.get(id) : undefined);
