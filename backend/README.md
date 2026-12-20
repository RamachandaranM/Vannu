# Vannu API (ASP.NET Core 10 + SQL Server)

Backend for the Vannu storefront SPA (React app lives one level up, at the workspace root —
**completely separate from this folder**).

```
backend/
└── Vannu.Api/
    ├── Program.cs                 # DI, JWT, CORS, rate limiting, security headers, crypto middleware
    ├── appsettings.json           # production template — secrets intentionally empty
    ├── appsettings.Development.json # LocalDB, dev keys, demo seed, Swagger, auto-migrate
    ├── Properties/launchSettings.json
    ├── Controllers/               # Auth · Products · Orders · Payments · Admin · Store · Profile
    ├── Data/                      # DbContext, migrations, startup initializer + seeder
    ├── Models/                    # AppUser, Address, Product, Review, Order, OrderItem, Payment
    ├── Dtos/                      # request/response records
    └── Services/                  # TokenService · RazorpayService · PayloadCrypto · order lifecycle/email · startup validation
```

## Run it

```powershell
cd backend/Vannu.Api
dotnet run
```

- API → `http://localhost:5201`  ·  Swagger → `/swagger`  ·  health → `/api/health`  ·  readiness → `/api/health/ready`
- First run applies EF Core migrations and seeds the admin account + 4 catalog products.
- Development configuration is in `appsettings.Development.json` and points at **SQL Server 2025
  LocalDB** (`(localdb)\MSSQLLocalDB`). For a full SQL Server instance set
  `ConnectionStrings:Default` (or `ConnectionStrings__Default`).
- `Database:AutoMigrate=true` in Development applies pending migrations at startup.
  In production it defaults to `false`; the app then fails fast if migrations are
  pending (apply them with `dotnet ef database update`).
- Existing databases created by the old `EnsureCreated()` path are detected and
  baselined against `InitialCreate` automatically, then later migrations run.
- Integration tests: from the monorepo root `dotnet test backend/Vannu.Api.Tests`;
  from this backend repository `dotnet test Vannu.Api.Tests`. They start a disposable SQL Express database and an in-process fake Razorpay
  HTTP server, then exercise the real middleware, JWT, row locks, OTPs, webhooks,
  refunds, expiry and envelope replay. Nothing in the suite contacts production
  data or Razorpay; the throwaway database is dropped afterward.

## Demo accounts (seeded)

| Email | Password | Role |
|---|---|---|
| admin@vannu.in | Admin@123 | Admin |
| kavya@test.in | Kavya@123 | Customer |
| meera@test.in | Meera@123 | Customer |

The admin comes from `Seed:AdminEmail` / `Seed:AdminPassword`. The two customer
accounts are seeded only when `Seed:DemoCustomers=true` (Development). Production
requires the admin bootstrap variables and refuses demo-customer seeding.

## Endpoints

**Auth** — `POST /api/auth/register` · `POST /api/auth/login` (BCrypt) ·
`POST /api/auth/verify-otp` · `POST /api/auth/resend-otp` ·
`POST /api/auth/forgot-password` · `POST /api/auth/reset-password` ·
`POST /api/auth/google` (server-side verified GIS ID token via `Google:ClientId`) ·
`POST /api/auth/logout` (revokes the current JWT) · `GET /api/auth/me` (JWT).
The controller is rate-limited (`auth` policy).

JWT sessions carry a `jti`, a password-hash stamp and the user id. Every request
reloads the current verified flag, role and password hash from the database, so
role changes, password resets, account verification changes and logout take
effect immediately (logout uses an in-process denylist; a multi-instance
deployment needs a shared store such as Redis). Tokens expire after
`Jwt:ExpiryDays` (default 1). OTPs are purpose-bound HMAC-SHA256 digests keyed by
`Jwt:Key`; wrong-attempt increments and consumption are atomic, and failures use
one generic response. Registration, reset and order/profile inputs are bounded
and validated server-side.

**Products** (public) — `GET /api/products?filter=All|Fruit|Vegetable|Blends` ·
`GET /api/products/{slug}` · `GET /api/products/{slug}/reviews` ·
`GET /api/products/{slug}/reviews/mine` (JWT) · `POST /api/products/{slug}/reviews`
(verified buyers only, one per product) · `POST /api/products/{slug}/reviews/video`.

**Store** (public) — `GET /api/store/config` returns the persisted seller
identity, GST rate, HSN/SAC, shipping fee and free-shipping threshold used by the
storefront, invoices and policy pages. Missing legal values are returned empty
and hidden in the UI.

**Orders** (JWT) — `GET /api/orders` (customer history) · `GET /api/orders/{ref}` ·
`POST /api/orders` (**totals computed server-side** from DB prices; shipping is
free above `Fees:FreeShippingOver`, otherwise `Fees:Shipping`; online payment
only — `"COD"` is rejected; stock checked & decremented transactionally;
`idempotencyKey` makes retries safe) ·
`POST /api/orders/{ref}/cancel` (Processing only, one-time restock, automatic
refund of a captured payment)

**Payments** (JWT, rate-limited) — `POST /api/payments/razorpay/verify` checks the
`order_id|payment_id` HMAC-SHA256 signature, re-fetches the payment from
Razorpay, validates the order/amount/currency, captures authorized payments,
and marks the order Paid idempotently. `POST /api/payments/razorpay/webhook`
(anonymous, signature-verified) handles `payment.captured`, `payment.authorized`,
`payment.failed`, `order.paid` and `refund.processed`. Razorpay orders are
created at checkout only when a real key pair is configured. Unpaid online
orders older than `Razorpay:OrderExpiryMinutes` are cancelled and restocked by
a background sweep when the payment is `Pending` or `Failed`; both states are
re-checked under the order lock. Captured payments for already-cancelled orders
are refunded automatically. Captures on cancelled orders and refunds on
`RefundPending` payments are reconciled against Razorpay's refund list by
`PendingRefundReconciler` (interval `Razorpay:RefundReconcileSeconds`, default
120, min 30) and on demand from the admin order drawer.

**Admin** (role `Admin`) — `GET /api/admin/stats` (dashboard cards) ·
`GET /api/admin/orders` · `PATCH /api/admin/orders/{ref}/status` (forward-only:
Processing → Shipped → Delivered, or Processing → Cancelled) ·
`POST /api/admin/orders/{ref}/refund` (full or partial) ·
`POST /api/admin/orders/{ref}/resend-confirmation` ·
`GET /api/admin/reports/sales?period=weekly|monthly|yearly` (IST buckets: last
12 weeks, 12 months or 5 years; cancelled orders excluded from sales) ·
`GET/PUT /api/admin/store-profile` (persisted seller identity, validated) ·
`GET/POST/PUT /api/admin/products` · `DELETE /api/admin/products/{slug}` (soft) ·
`POST /api/admin/products/image`.

## Seller identity (Admin → Store Profile)

The public identity lives in one persisted `StoreProfiles` row and is editable
from the admin console. On the first run the row is seeded from configuration;
after that the database is authoritative:

```
Name, LegalName, Address, Gstin, Fssai, Email, Phone, State,
GstRate, HsnCode, StoreUrl, SupportEmail,
InstagramUrl, FacebookUrl, YoutubeUrl, UpdatedAt, UpdatedBy
Fees:Shipping, FreeShippingOver  (still configuration-driven)
```

`PUT /api/admin/store-profile` normalises and validates the values (GSTIN format
and check digit, 14-digit FSSAI, email, phone, HSN/SAC, GST rate 0–28, http(s)
store URL, social links on the matching platform) and persists the row.
Invoices, the footer, policy pages and order emails all read the saved profile.
The footer renders a social icon only when its URL is set. Nothing is
fabricated in the UI when a value is empty — the corresponding block is hidden.

## Razorpay setup

1. **API keys** — Razorpay Dashboard → Account & Settings → API Keys. Copy the
   Key ID + Key Secret. Test keys start `rzp_test_`, live keys `rzp_live_`.
2. **Webhook** — Dashboard → Account & Settings → Webhooks → add
   `https://<api-host>/api/payments/razorpay/webhook`. Select
   `payment.captured`, `payment.authorized`, `payment.failed`, `order.paid` and
   `refund.processed`, then copy the signing secret.
3. **Environment variables** (never commit real secrets to `appsettings.json`):

   ```powershell
   $env:Razorpay__KeyId = "rzp_test_..."
   $env:Razorpay__KeySecret = "..."
   $env:Razorpay__WebhookSecret = "..."
   dotnet run --project backend/Vannu.Api
   ```

   `Razorpay__TimeoutSeconds` (default `20`) is optional. With the key pair
   empty, checkout returns `503` — every new order requires online payment.
4. **Capture mode** — automatic capture is recommended. If the account uses
   manual capture, the API captures the authorized payment after verification
   or the `payment.authorized` webhook. Authorizations for cancelled/expired
   orders are deliberately not captured.
5. **Local testing** — Razorpay cannot reach `localhost`. Expose the API with a
   tunnel (ngrok/Cloudflare Tunnel) and use that HTTPS URL in the dashboard.
   Test cards/UPI work only with `rzp_test_` keys.
6. **States** — `Pending` until a signed callback/webhook confirms capture;
   `Failed` on a gateway failure; `RefundPending` while a refund is unresolved;
   `PartiallyRefunded` / `Refunded` only after Razorpay reports a refund
   `processed`. An immediate `failed` refund restores `Paid` or
   `PartiallyRefunded` so it can be retried. Confirmed processed refunds are
   summed from Razorpay's refund list, so duplicate webhooks never double-count.
7. **Expiry** — unpaid online orders with a `Pending` or `Failed` payment are
   cancelled and restocked after `Razorpay__OrderExpiryMinutes` (default `30`).
   The sweep runs every `Razorpay__ExpirySweepSeconds` (default `300`, min `10`).
   A later capture on a cancelled order is refunded automatically.
8. **Webhook & signature safety** — use a dedicated Live key pair in MonsterASP
   only, rotate/discard any Test key secret that was exposed, and verify the
   webhook signing secret matches the dashboard. Invalid signatures receive 400
   and processing is serialised with per-order database locks (`Orders` then
   `Payments`, `UPDLOCK, HOLDLOCK`). Keep Razorpay IP whitelisting off only if
   shared hosting has no fixed outbound IP; signatures are still enforced.
9. **Refund reconciliation** — if the Razorpay call is ambiguous, the payment is
   left `RefundPending`. The reconciler and admin **Check / retry refund**
   action fetch the refund list, finalise only `processed` refunds and issue a
   fresh retry only when no refund is pending. Cancelled orders with a
   confirmed failed refund are retried automatically. Test-mode refunds and Live
   refunds must both be confirmed; see the launch runbook.

## Payload encryption (AES-256-GCM envelope)

Optional per call, decided by the client:

1. Send `Content-Type: application/vnd.vannu.envelope+json` with body
   `{ "v":1, "iv": "<base64 12B>", "data": "<base64 ciphertext+tag>" }` where the
   decrypted plaintext is
   `{ "ts": <unix ms>, "nonce": "<unique id>", "body": <real request DTO> }`.
   The middleware unwraps it before model binding. `ts` must be within 5 minutes
   (with a small future-skew allowance), the nonce must be 16–128 characters and
   single-use for the replay window, and malformed/stale envelopes return 400.
2. The response for that request comes back encrypted in the same envelope shape
   (the decrypted payload contains `ts`, a fresh `nonce` and `body`).
3. Plain `application/json` requests are accepted untouched — so Swagger "Try it out"
   keeps working; only envelopes get encrypted responses.
4. Crypto = AES-256-GCM, key `Crypto:AesKey` (32 bytes base64). The SPA helpers are
   `src/services/crypto.js` + `src/services/api.js` (`api(path, { encrypted: true })`),
   wired through WebCrypto — same wire format. Production SPA builds require
   `VITE_API_CRYPTO_KEY` (the same value); the previously published development
   key is rejected at startup. The client key is delivered to browsers, so the
   envelope complements TLS/JWT rather than replacing them.
5. Transport encryption: enable HTTPS + HSTS in production; the envelope is payload-level
   defence on top, not a replacement. The replay table is bounded (100,000 live
   nonces) and expired entries are evicted to limit memory abuse.

Generate a new key:

```powershell
[Convert]::ToBase64String((1..32 | % { Get-Random -Maximum 256 }))
```

## Configuration checklist for production

- [ ] Set `ConnectionStrings__Default`, `Jwt__Key` (32+ bytes) and
      `Crypto__AesKey` (32-byte base64). Startup validation rejects missing
      values and development placeholders. Production SQL connections supplied
      with `Encrypt=False` are upgraded to mandatory encryption (preserving
      `TrustServerCertificate` when the host requires it).
- [ ] Add real `Razorpay__KeyId/KeySecret/WebhookSecret` in MonsterASP, register
      the deployed webhook URL/events, and add `Google:ClientId` only if enabling
      Google sign-in (keep it empty/disabled otherwise; the SPA constant is also
      empty). Never ship Razorpay secrets to Vercel or the browser.
- [ ] Set `Cors__AllowedOrigins__0` to the exact HTTPS SPA origin (for example
      the current Vercel production origin). Non-HTTPS or empty origins fail
      startup outside Development.
- [ ] Keep `Swagger__Enabled=false` and `Seed__DemoCustomers=false` (enforced),
      and remove `Seed__AdminEmail/AdminPassword` once the admin exists.
- [ ] Apply migrations (`dotnet ef database update`) with
      `Database__AutoMigrate=false`, or enable auto-migrate for a single instance.
      The latest security fixes introduce no new schema migration.
- [ ] Configure `Smtp__Host/Port/User/Pass/From` with Brevo SMTP and a verified
      sender domain; outside Development startup fails unless Host/User/Pass are
      set. Confirm delivery to an external inbox (not only SMTP handoff).
- [ ] Open **Admin → Store Profile** and fill the registered identity (the
      `Store:*` configuration only seeds the first-run row). Review invoices and
      policies for GST and food-labelling compliance, including the FSSAI
      licence and support email.
- [ ] Tune `Razorpay:OrderExpiryMinutes` (default 30) and keep the expiry sweep
      running on a single instance, or add row-level locking if scaling out.
- [ ] Run the API behind HTTPS with the SPA origin allow-listed; enable database
      backups and log retention. Deploy the SPA before the API. Free/Hobby
      hosting is development/demo only — move to paid capacity with monitoring
      before taking real order volume.

## How the SPA talks to the API

- `src/services/api.js` is the single fetch layer. It stores the JWT in
  `localStorage` (`vannu-token`), encrypts auth/order payloads, decrypts
  envelope responses, resolves image URLs (`/uploads/...` → API origin) and
  throws friendly errors.
- `AuthContext` wraps the auth endpoints; `StoreConfigContext` loads
  `/api/store/config` and exposes `refresh()` so the admin store-profile page can
  update shipping/GST/seller identity immediately after saving.
- `ProductsApi` powers the catalog and product detail/review screens;
  `OrdersApi` powers checkout, order history, cancellation and invoice lookup;
  `AdminApi` powers the dashboard, product editor, store profile, status updates,
  refunds and confirmation resends.
- Order totals are authoritative from the server response, not client math.
