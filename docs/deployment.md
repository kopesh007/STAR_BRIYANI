# Deployment and recovery

## Separate the environments

Deploy the same Git revision of the Next.js web process and a persistent reconciliation worker. Use Node.js 24 LTS, a private MongoDB Atlas replica set or equivalent and TLS at the web proxy. A static host cannot run the application. Inject secrets into both processes at runtime using a secret manager. Next.js reads local environment files, while the standalone scripts expect exported environment variables.

| Mode | Required MongoDB database | Payment behavior |
| --- | --- | --- |
| demo | star_biryani_demo | Simulation on loopback in development only |
| staging | star_biryani_staging | Stripe test credentials |
| live | star_biryani_live | Stripe live credentials and LIVE_APPROVED=yes |

Use separate database principals per environment and restrict network access to the deployment hosts. Permit CRUD and change streams on the selected database. Provision collections and indexes with a migration identity. Rotate any secret shared through chat, logs or screenshots. Keep private environment files, backups and data outside the repository and build context.

## First deployment

1. Start with [.env.example](../.env.example). Configure STAR_MODE, MONGODB_URI, MONGODB_DB and the exact HTTPS APP_URL origin without a trailing slash. Use the public Supabase project URL and publishable key. Configure email OTP and TOTP MFA. Use separate provider projects for staging and live.
2. Install dependencies with `npm ci` including development tools for TypeScript commands. Run `npm run check`, `npm run lint`, `npm test` and `npm run build` on a clean checkout. Run `npm run migrate` once per deployment before accepting traffic. A fresh non-demo store starts with ordering disabled, no owners, no published days and zero prices.
3. Run `npm start` on the proxy host and `npm run worker` under a process supervisor with automatic restarts. The web process binds to loopback. Forward the public Host and Origin, replace client-supplied X-Real-IP, limit requests to 4.5 MB, preserve the raw Stripe webhook body and disable caching for authenticated traffic. Disable buffering and set an idle timeout above 60 seconds for /api/events. Keep the hosts’ clocks synchronized.
4. Sign in once as the verified owner through the shop. Verify the Supabase user ID and email out of band. Set OWNER_ID and OWNER_EMAIL temporarily in a protected shell and run `npm run owner`. It requires that exact existing profile and refuses a second bootstrap. Remove the two values. Open /staff, enroll MFA and sign in again. Assign only necessary staff roles. Role changes revoke sessions.
5. Register the HTTPS /api/webhook endpoint with Stripe for checkout.session.completed, checkout.session.expired, checkout.session.async_payment_succeeded and checkout.session.async_payment_failed. Set STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_ACCOUNT for this merchant. Configure the verified Resend sender, RESEND_API_KEY, MAIL_FROM and STAFF_EMAIL.
6. Complete the [owner checklist](owner.md), set prices, upload approved images and configure hours, capacity, policies, taxes and contact details. Publish a service day with online limits and enable booking in the store settings. Run `npm run readiness` during opening preparation. It checks configuration, today’s menu, owner, worker and incidents. It does not call external payment or email providers.
7. Exercise sign-in, staff MFA, sandbox payment, delayed callback, duplicate callback, cancellation, refund, email, low stock, pickup verification, accessibility and recovery on staging. Check settlement totals with the merchant. Deploy to a separate live environment only after approval. Set LIVE_APPROVED=yes for the approved release and check availability with an actual device before advertising.

## Importing the previous PostgreSQL version

Only use this for a legacy single-store database with all four original migrations applied. Skip this section for a fresh install. Before starting, pause new bookings, stop source writes and take a verified backup. Provide a read-only DATABASE_URL and the matching STAR_MODE and MongoDB variables. For a local demo use STAR_LOCAL=loopback. Run `npm run import:postgres` **before** running migrate. The importer rejects a populated destination or a mismatched mode. It reads one snapshot into memory, embeds pickup slots and offerings per service day and embeds order lines and original pickup times per attempt. It verifies collection counts before commit. Large installations should rehearse with a restored copy and check transaction and memory limits first.

Remove the source connection variable and run `npm run migrate`. Verify quantities, attempts, payments, uploaded photos, owner access and health before routing traffic. Keep the source read-only until acceptance. After new orders are written, reconcile those writes before any rollback to another database. PostgreSQL is only a development dependency of the one-time importer.

## Operations

- Monitor /api/health for HTTP 200. Investigate a stale worker, stock conflicts, notification retries, missing payment callbacks and unresolved refunds. A heartbeat older than 60 seconds disables new non-demo bookings. Never fulfill an order based on a redirect or screenshot.
- Enable encrypted Atlas backups and point-in-time recovery where available. Document retention, access and deletion requirements. Restore to an isolated cluster periodically, keep the worker stopped and external providers disconnected, and verify day stock, receipt totals, refunds, indexes and uploaded images before accepting a restore.
- During an incident, pause booking, preserve relevant logs and reconcile Stripe captures with the restaurant ledger. Resolve outstanding holds and refunds before changing merchant or database settings. Roll back the web and worker together to a compatible build. Never replay card payments to repair a receipt.
- The single-store transaction guard serializes inventory writes. Load-test expected checkout concurrency and year-long menu updates in the deployment region. Monitor transaction retries and request latency before raising traffic limits.
