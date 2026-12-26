# Star Biryani

Customers can see what’s cooking, reserve portions for a pickup time and collect a paid order with a one-time code. Staff plan service dates, control online quantities separately from kitchen stock and manage each order through handoff.

## Windows preview

[![Desktop landing page in Chrome on Windows](docs/screens/windows-home.png)](docs/screens/windows-home.png)
[![Transparent desktop product grid with available portions](docs/screens/windows-menu.png)](docs/screens/windows-menu.png)

## Mobile preview

| Landing page | Swipeable menu |
| --- | --- |
| [![Mobile landing page](docs/screens/mobile-home.png)](docs/screens/mobile-home.png) | [![Mobile transparent product carousel](docs/screens/mobile-menu.png)](docs/screens/mobile-menu.png) |

Screenshots use demo data. The mobile views use a 390 × 844 touch viewport in Chrome. Windows views use 1440 × 900. Run `npm run screens` against a local preview to capture them again.

## Run locally

Use Node.js 24 LTS or newer and a MongoDB replica set with transaction and change stream support. Give the demo user access to the demo database only. A standalone MongoDB server cannot run the booking transactions.

1. Run `npm ci`.
2. Create a private `.env.local` file with the following entries. Replace the placeholder with your connection string.

   ```dotenv
   MONGODB_URI=<private replica set connection string>
   MONGODB_DB=star_biryani_demo
   PRODUCT_CARDS=glass
   ```
3. Run `npm run preview`. The command creates indexes, seeds missing demo days and starts the development server and worker.
4. Open [the shop](http://127.0.0.1:3100) and [the staff desk](http://127.0.0.1:3100/staff). Use the demo identities. Payments and email are simulated.

The transparent cards are enabled by default. Compare [glass](http://127.0.0.1:3100/?cards=glass#menu) and [classic](http://127.0.0.1:3100/?cards=classic#menu) without changing inventory. Set `PRODUCT_CARDS=classic` and restart to restore the previous style for everyone.

## How booking works

- Prepare 1,000 portions and allocate 300 online. A three-portion hold leaves 297 online. Payment keeps the same balance. Expiry releases the hold. Counter sales, waste and timed batches also affect availability.
- Publish a day or a date range, skip individual weekdays per dish and protect dates that already have movements or orders.
- MongoDB stores all restaurant data, including profiles, sessions, uploaded photos, day plans, inventory, orders, payment references, receipts, refunds and reports. A transaction rechecks inventory, online limits and pickup capacity. A change stream refreshes the storefront and staff desk.
- Supabase provides verified sign-in and staff MFA. Stripe hosts card entry. The worker reconciles captures, refunds and Resend notifications. No card numbers are stored here.

## Verification

```sh
npm run check
npm run lint
npm test
npm run build
npm audit --omit=dev
```

The tests launch temporary local MongoDB replica sets. The first run downloads MongoDB. Browser tests use an active local preview, Chrome and Edge. Run `npm run experience`, `npm run glass`, `npm run sync` and `npm run e2e` sequentially. Use disposable demo data since checkout tests write simulated orders.

## Release

Read the [deployment and recovery guide](docs/deployment.md), [owner checklist](docs/owner.md), [staff guide](docs/staff.md) and [API contracts](docs/services.md). Run `npm run readiness` with the release environment injected. Real checkout requires verified provider configuration, a healthy worker and approved restaurant settings. Demo credentials and demo data must stay out of live deployments.
