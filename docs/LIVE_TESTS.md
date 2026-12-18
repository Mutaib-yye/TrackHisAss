# Live tests (run on your own computer)

The build machine cannot reach any courier website, so **nothing has been live-tested yet**. These steps check each
courier against real parcels. Record every result in the table at the bottom, including failures. A courier only moves
to "Live-tested" in `backend/src/core/registry.ts` after a real number has worked.

## 0. Start the stack

Follow the README (API on :4000, worker, dashboard on :3000). Keep the worker terminal visible: it logs each check.

## 1. Paste flow (every courier, no setup)

1. Add the real number on the dashboard. Check the detected courier; fix it in the shipment's Edit box if wrong
   (the correction is remembered for similar numbers).
2. Press **Open courier page**. Do any CAPTCHA yourself, as a normal visitor.
3. Select the whole history on the courier page, copy, and paste it into **Paste courier history**.
4. Check: every event with a date appears once, times look right in IST / WIB / WITA / WIT, the status matches the
   courier's newest line, nothing appears that the courier didn't show. Paste the same text again: no duplicates.

## 2. Ekart public lookup (automatic, off by default)

1. Read Ekart's website terms and `https://ekartlogistics.com/robots.txt` yourself.
2. If you are comfortable that a personal, low-volume lookup is acceptable, open **Couriers**, find Ekart, switch on
   public lookup and write what you checked and when (at least 10 characters). This is recorded with the admin key.
3. Add a real Ekart number and press **Refresh**. In the worker log and on the shipment page check one of:
   - events appear and match Ekart's own page → record **Live-tested**;
   - "Blocked by robots.txt", "Courier asked for a human check", "Courier refused the request" or "Response not
     recognised" → record it as is. Do not work around it; switch the lookup off again.

## 2b. ID Express public lookup (automatic, off by default)

1. Read ID Express's terms, then switch on its public lookup (Couriers page, or `.env`:
   `UPT_PUBLIC_LOOKUPS=ekart,idexpress` plus `UPT_PUBLIC_LOOKUPS_TERMS_NOTE`, then restart the API).
2. Add a real ID Express waybill (ID, a letter, then 12 or 13 digits). The first check should say it needs the phone
   digits. Open the shipment, choose Edit, type the last 4 digits of the recipient's or sender's phone, Save.
3. The worker checks again at once. Compare every event and time with idexpress.com/lacak-paket. Record the result.
   A wrong-digit message or "shows nothing" with correct digits are both worth sending back.

## 3. Delhivery official API (needs your token)

Delhivery issues API tokens to business accounts. If you have one, put it in `.env` as `DELHIVERY_API_TOKEN`, restart
the API and worker, add a real Delhivery AWB and press Refresh. Compare with Delhivery's own page.

## 4. DHL official API (free developer key)

Create an app on developer.dhl.com with the Shipment Tracking (Unified) API, put the key in `.env` as `DHL_API_KEY`,
restart, add a real DHL number and refresh. Compare with DHL's own page.

## 5. What to send back

For each courier: the courier, whether paste / automatic worked, and anything wrong (missing events, wrong time zone,
wrong status). Tracking numbers can be shared with Claude if you want help reading a failure; never share passwords
or API keys in chat.

## Results

| Courier | Method | Date | Result | Notes |
| --- | --- | --- | --- | --- |
| Ekart | public lookup | | | |
| Delhivery | official API | | | |
| DHL | official API | | | |
| Xpressbees | paste | | | |
| Ecom Express | paste | | | |
| India Post | paste | | | |
| DTDC | paste | | | |
| Blue Dart | paste | | | |
| Shadowfax | paste | | | |
| J&T Express | paste | | | |
| SPX Express | paste | | | |
| JNE | paste | | | |
| SiCepat | paste | | | |
| Anteraja | paste | | | |
| Ninja Xpress | paste | | | |
| ID Express | public lookup + phone digits | | | |
| Pos Indonesia | paste | | | |
| Lion Parcel | paste | | | |
| TIKI | paste | | | |
