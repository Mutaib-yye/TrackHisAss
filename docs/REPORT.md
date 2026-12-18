# Build report

## State of every integration (18 Dec 2026)

Test states: Implemented · Mock-tested · Live-tested · Requires credentials · Restricted · Unavailable.
**No courier is live-tested.** The build machine's network cannot reach courier sites.

| Courier | How it updates | State | Why |
| --- | --- | --- | --- |
| Ekart | Public lookup, off by default | Mock-tested | Same two requests as Ekart's own page (page, then its JSON feed). No key, login or CAPTCHA. Robots.txt checked before every call. |
| ID Express | Public lookup, off by default | Mock-tested | Same requests as ID Express's own page. Needs the last 4 phone digits, exactly as the page does. |
| Delhivery | Official API | Mock-tested, requires credentials | Needs a business API token (`DELHIVERY_API_TOKEN`). |
| DHL | Official API | Mock-tested, requires credentials | Free developer key (`DHL_API_KEY`). |
| India Post, Blue Dart, J&T, SPX, Ninja Xpress | Paste only | Restricted | Their pages use CAPTCHA, login or anti-bot checks; automated access would mean bypassing them. |
| JNE, SiCepat, Anteraja, TIKI, Lion Parcel, Xpressbees | Paste only | Restricted | Checked on 18 Dec: each website gates tracking (reCAPTCHA, image CAPTCHA, phone number, an external-access block, or a verification flow). The only known automated routes call the courier's mobile-app API with keys taken from the app, or an internal test server, to skip that gate. That is bypassing an access control, so they are not built. |
| FedEx, UPS, Aramex, USPS, Royal Mail, AusPost | Paste only for now | Requires credentials | Official APIs need a business key; no adapter written yet (the adapter slot is ready). |
| Amazon Shipping, GoSend, GrabExpress | None | Unavailable | Tracking lives inside their own apps or accounts. |
| All other listed couriers (India, Indonesia, SingPost) | Paste only | Implemented (paste) | No public lookup we could confirm is allowed for automated use. |

The full per-courier reasoning is in the compatibility report.

## What was verified here

- 56 automated tests pass: status rules in English and Bahasa Indonesia, date parsing in IST/WIB/WITA/WIT, detection,
  paste parsing and de-duplication, robots.txt rules, timeouts, rate limits, API keys, and a full API + worker run on
  a real Postgres with mocked courier answers (success, robots refusal, 502 failure isolated to one courier).
- The dashboard builds and served every page through its proxy, with a batch add detecting J&T, Ekart, India Post,
  UPS and Anteraja numbers.
- Local speed with about 10 shipments: health p95 2.2 ms, cached shipment p95 2.1 ms, list p95 3.3 ms (targets
  200 ms / 100 ms). Production numbers will differ.

## Known limits

- The dashboard was not opened in a real browser here (no browser can reach this build machine), so layout and styling
  are unchecked by eye.
- Rate limits and the short read cache are in memory: run one API instance.
- No map, by design: no courier here gives coordinates.
- CAPTCHA couriers stay manual. There is no automatic CAPTCHA solving and no hook for it.
- Not deployed, no GitHub repository, nothing purchased.
