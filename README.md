# Smart Biryani

Customers choose dishes and an available pickup window, then confirm without payment. Staff set online quantities, pack by pickup time and verify a one-time code at collection.

## Windows preview

[![Desktop landing page in Chrome on Windows](docs/screens/windows-home.png)](docs/screens/windows-home.png)
[![Transparent desktop product grid with available portions](docs/screens/windows-menu.png)](docs/screens/windows-menu.png)

## Mobile preview

| Landing page | Swipeable menu |
| --- | --- |
| [![Mobile landing page](docs/screens/mobile-home.png)](docs/screens/mobile-home.png) | [![Mobile transparent product carousel](docs/screens/mobile-menu.png)](docs/screens/mobile-menu.png) |

Screenshots use demo data. The mobile views use a 390 × 844 touch viewport in Chrome. Windows views use 1440 × 900. Run `npm run screens` against a local preview to capture them again.

## Hosted accounts

The [storefront](https://smartbriyani.vercel.app/) supports customer registration, saved dishes, account carts and order history. [Admin sign-in](https://smartbriyani.vercel.app/admin) and /staff use a separate staff cookie. The hosted account deployment uses its own MongoDB database, star_biryani_hosted. Customers confirm bookings directly. No payment is taken. Each order is marked unpaid, immediately consumes online portions and appears in the kitchen queue.

- Set a production-only STAR_AUTH_KEY secret generated from 32 random bytes encoded as base64url. Back it up privately. Changing the key makes existing passwords and authenticator enrollments unusable. Keep MONGODB_URI private and grant access to star_biryani_hosted. Only Vercel Production uses this opt-in with a non-live configuration.
- For initial setup in a protected shell, inject the same key and URI, set STAR_MODE=hosted and run `npm run hosted -- --invite`. Only run this for the intended production database. It provisions indexes, six starting products, and example quantities for two days. Review prices, settings and daily menus before advertising. A new invite replaces any unclaimed one and expires in seven days.
- Use the private file `.local/private/owner-setup.txt` to create the first owner on /admin. Use a different email for customer testing. If desired, add a time-based authenticator during setup. Store its secret safely. The one-time recovery code resets the password and revokes sessions. It does not bypass an authenticator.
- A password account uses an email as its identifier. This does not verify mailbox ownership. Recovery uses the saved code, without email delivery. To offer Google accounts, configure the exact site origin in Google Identity Services and add the public GOOGLE_CLIENT_ID to Vercel Production. Existing password accounts are never silently merged into Google identities. Grant additional staff roles only to verified Google accounts.
- Keep the payment-enabled environments described in the deployment guide separate. Hosted accounts do not migrate automatically into staging or live.

### Running online pickup

Owners and managers can add photographed dishes in **Catalog → Add dish**. Enter prices in the selected currency, such as 140 for ₹140. Enable **Cooking** and set portions in **Daily menu** to publish a new item on an existing date. See the [staff guide](docs/staff.md).

- In **Admin → Daily menu**, select the date and set online parcels and the pickup start and end for each dish. Use **Date range** for recurring days. A midnight end means the end of the service day. The menu requires at least one complete pickup slot inside store hours.
- The storefront filters pickup times to the overlap for the entire cart. Preparation time, booking cutoff, online quantity and per-slot capacity still apply. Only **Confirm booking** reserves portions. The customer gets a one-time pickup code in **My orders**.
- Keep **Kitchen** visible. It refreshes every five seconds while open and shows the newest bookings first. Choose **Pickup time** to sort by the earliest pickup. Other active service dates are shown above the queue. Use **Start preparing**, **Mark ready** and **Verify & collect**. The customer can follow progress in My orders.
- Cancelling before preparation releases portions. If preparation has begun, return only usable portions from History. No payment, refund, walk-in or email jobs are created. Open **Reports** for daily, weekly, monthly or custom rankings. Sales count collected portions. Order details and CSV export are available below the rankings.

[Preview the mobile sales report with sample orders](docs/screens/mobile-sales.png)

## Vercel menu preview

Import the repository with the Next.js preset. Without STAR_AUTH_KEY, set only `MONGODB_URI` and `MONGODB_DB` in the Vercel environment and redeploy. Use a dedicated database such as `star_biryani` or the existing `star_biryani_demo`. Leave STAR_MODE and APP_URL unset for this public preview. The server matches the HTTPS origin to the request host and accepts menu reads only. The cart stays in the browser.

An existing demo with a published day supplies the menu and remaining portions. Otherwise, the preview initializes a single sample catalog in `menu_preview` with example prices, stock and pickup times. If storage is unavailable, the storefront shows a sample menu and /api/health returns 503. No customer accounts, bookings or payments are created. For payment-enabled deployments, use the separate [deployment guide](docs/deployment.md).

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

## Payment-enabled deployments and local simulation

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
