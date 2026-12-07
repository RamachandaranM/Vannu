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
`GET /api/auth/me` (JWT). The controller is rate-limited (`auth` policy).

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
a background sweep. Captured payments for already-cancelled orders are
refunded automatically.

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
   or the `payment.authorized` webhook.
5. **Local testing** — Razorpay cannot reach `localhost`. Expose the API with a
   tunnel (ngrok/Cloudflare Tunnel) and use that HTTPS URL in the dashboard.
   Test cards/UPI work only with `rzp_test_` keys.
6. **States** — `Pending` until a signed callback/webhook confirms capture;
   `Failed` on a gateway failure; `RefundPending` while a refund is in flight;
   `PartiallyRefunded` / `Refunded` after refund confirmation.
7. **Expiry** — unpaid online orders are cancelled and restocked after
   `Razorpay__OrderExpiryMinutes` (default `30`). The sweep runs every
   `Razorpay__ExpirySweepSeconds` (default `300`, minimum `10`).

## Payload encryption (AES-256-GCM envelope)

Optional per call, decided by the client:

1. Send `Content-Type: application/vnd.vannu.envelope+json` with body
   `{ "v":1, "iv": "<base64 12B>", "data": "<base64 ciphertext+tag>" }` where the
   decrypted plaintext is `{ "ts": <unix ms>, "body": <real request DTO> }`.
   The middleware unwraps it before model binding; `ts` enforces a basic replay
   window (5 minutes).
2. The response for that request comes back encrypted in the same envelope shape.
3. Plain `application/json` requests are accepted untouched — so Swagger "Try it out"
   keeps working; only envelopes get encrypted responses.
4. Crypto = AES-256-GCM, key `Crypto:AesKey` (32 bytes base64). The SPA helpers are
   `src/services/crypto.js` + `src/services/api.js` (`api(path, { encrypted: true })`),
   wired through WebCrypto — same wire format.
5. Transport encryption: enable HTTPS + HSTS in production; the envelope is payload-level
   defence on top, not a replacement.

Generate a new key:

```powershell
[Convert]::ToBase64String((1..32 | % { Get-Random -Maximum 256 }))
```

## Configuration checklist for production

- [ ] Set `ConnectionStrings__Default`, `Jwt__Key` (32+ bytes) and
      `Crypto__AesKey` (32-byte base64). Startup validation rejects missing
      values and development placeholders.
- [ ] Add real `Razorpay:KeyId/KeySecret/WebhookSecret`, register the deployed
      webhook URL/events, and add `Google:ClientId` (same ID in the SPA).
- [ ] Set `Cors__AllowedOrigins__0` to the exact HTTPS SPA origin. Non-HTTPS or
      empty origins fail startup outside Development.
- [ ] Keep `Swagger__Enabled=false` and `Seed__DemoCustomers=false` (enforced).
- [ ] Apply migrations (`dotnet ef database update`) with
      `Database__AutoMigrate=false`, or enable auto-migrate for a single instance.
- [ ] Configure `Smtp__Host/Port/User/Pass/From` on a verified sender domain.
      Outside Development, startup fails unless Host/User/Pass are set; without
      SMTP, verification and confirmation emails only go to the development log.
- [ ] Open **Admin → Store Profile** and fill the registered identity (the
      `Store:*` configuration only seeds the first-run row). Review invoices and
      policies for GST and food-labelling compliance.
- [ ] Tune `Razorpay:OrderExpiryMinutes` (default 30) and keep the expiry sweep
      running on a single instance, or add row-level locking if scaling out.
- [ ] Run the API behind HTTPS with the SPA origin allow-listed; enable database
      backups and log retention.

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
