# Service contracts and invariants

HTTP POST /api accepts a JSON object with action and optional data. Browser requests use the exact configured Origin, application/json and an HTTP-only, SameSite=Lax cookie. X-Star-View selects the store or staff cookie. All rights are checked server-side against the current profile. Changing that header cannot grant a role. Use [the shared types](../lib/types.ts) for payloads and [the route](../app/api/route.ts) for validation. Failures return an error message with HTTP 400, 401, 403, 404, 409, 429 or 503. Keep cart contents on conflicts. After network failure consult My orders before retrying a payment.

| Action | Input and response | Access |
| --- | --- | --- |
| menu | Optional local YYYY-MM-DD string returns Menu, dish restrictions, current stock, valid starts and residual window counts | Public |
| me | Profile with signed-in user, own orders and favorite IDs | Current session |
| auth, logout | Verified Supabase access token, or explicit guest or owner identity in loopback development only. A staff identity requires a verified second factor. The cookie expires after 12 hours. | Public exchange, authenticated logout |
| name, cart, save, rating | Pickup name, per-dish cart, saved flag or a collected order ID and purchased dish with 1 to 5 stars | Account holder |
| hold | Explicit service day, slot UUID, pickup name, lines, revision from review(), idempotency UUID. Returns an attempt ID. | Customer |
| resolve | Own attempt ID and check or cancel. Demo also accepts pay and fail. | Customer |
| change | Ticket UUID and valid next action. Collection requires a one-time code. Consequential changes require confirmation and a reason. | Authorized stage, or eligible customer cancellation |
| workspace | Optional date returns Staff with the authorized service view | Staff, MFA outside demo |
| move | Signed inventory intent described below | Counter for walk-ins, managers and owner for all |
| daily, pause, catalog, upload | Draft or publication, pause flag, edited dish, validated image | Manager and owner |
| settings, role | Store configuration or non-owner role grant | Owner |
| reports, export | Inclusive start and end dates, optional order or customer UUID filter. The identifier filter narrows the order drill-down. CSV is generated from the authorized export response. | Managers and owner, export restricted to owner |

GET /api/events sends an anonymous refresh signal from a MongoDB change stream after commits. Menu, customer and staff clients re-read their own data, poll every four seconds and refresh on focus and reconnect. The server clock determines local dates, meal eligibility and hold deadlines. GET /api/photo/{id} serves a recompressed image only. POST /api/webhook is reserved for signed Stripe events.

## Inventory and payment

The service uses a shared revision document inside a MongoDB transaction for the one restaurant. Every stock, schedule and allocation change rechecks mutable inputs while serialized. A transaction snapshot is used for menu reads. Provider calls run outside the reservation transaction. Prices use integer minor units. Tax is rounded once to the nearest minor unit on the full food subtotal. Included tax is extracted by dividing by 10000 plus the rate in basis points. Added tax uses 10000. The flat mandatory fee is added after food tax.

Physical availability equals opening plus restocks and signed corrections, less walk-ins, waste, holds and commitments. Online availability is the smaller of physical availability and the daily online parcel limit less active holds and committed quantities. Existing services without an explicit cap continue sharing physical stock until edited. Per-slot validation also applies the online balance. Additional batches increase cumulative supply at their ready time. To promise an earlier pickup, the ledger checks its residual balance at that time and at every later change. This protects later bookings and prevents using future batches early. The separate slot test consumes one order position and the sum of line quantities. Preparation uses the longest configured time plus the hold and extra cutoff. Collected orders stay consumed. A cancelled allocation stays consumed until staff explicitly return usable portions. A financial refund alone never restocks.

At the point-of-sale integration boundary, submit move with a stable unique external UUID per receipt line, service day, permanent dish number, kind walk, positive qty and reason. Map retries to the same UUID. Duplicate movement IDs are checked before stock changes. Today's interactive counter uses this same service. A future automated connector needs a trusted service identity and receipt mapping. External sales do not create app payments.

The hold transaction snapshots labels, prices, terms, times, charge and pickup details. The hosted session uses an attempt-scoped idempotency key. Webhook events persist uniquely before acknowledgement. Both event processing and server reconciliation retrieve the payment and use the same finalizer. The payment row, unique booking, code, status history and outbox are committed together. Orders are visible at /?order={attempt-uuid} only to the signed-in purchaser. Slot starts are stored as UTC timestamps and converted for display with the original time zone.

## Report interpretation

Money groups captures and verified refunds by their transaction dates and currency. Dish sales use service dates and exclude cancelled or refund-requested orders. Save counts are current distinct saves created in range. Ratings are per collected dish per order. Repeat counts require at least two valid purchases in range. Stock history separates held, depleted, paused and unpublished periods. Rejected requests are signals of demand. Windows are ordered by total promised portions. Completion is collected divided by non-cancelled bookings. Late-ready share uses only orders marked ready. Reconciliation uses one payment per attempt and aggregates lines before comparing totals.

## Daily plans

The daily action accepts day, optional through, publish, copy, optional replace and six food records with permanent ID, opening (prepared total), online_limit, cooking, special and paused. Weekdays use 0 for Sunday through 6 for Saturday. A date range publishes each included day with separate stock, up to 366 days per request. Existing protected dates are returned as skipped.
