# Vannu — Fruit Powders Store

Full-stack e-commerce app:

| Part     | Stack                                                                 |
| -------- | --------------------------------------------------------------------- |
| `src/`   | React 19 + Vite — SPA storefront (catalog, cart, checkout, admin)     |
| `backend/Vannu.Api` | ASP.NET Core (net10.0) + EF Core + SQL Server REST API     |

The SPA ships as a standalone static build (`npm run build` → `dist/`) and talks to
the API over HTTP with JSON Web Tokens and an AES-256-GCM encrypted payload
envelope for auth/order calls.

## Run it (development)

**API** (applies migrations and seeds development data on first start):

```powershell
cd backend/Vannu.Api
dotnet run
```

`dotnet run` uses `Properties/launchSettings.json`, which listens on all
interfaces at port 5201 — reachable from `localhost:5201` **and** from the LAN
URI of that machine (e.g. `http://10.x.x.x:5201` from a phone or another PC).

- Swagger: `http://localhost:5201/swagger`
- Health: `http://localhost:5201/api/health`
- Readiness (DB check): `http://localhost:5201/api/health/ready`
- Public store config: `http://localhost:5201/api/store/config`
- Development settings (LocalDB, dev keys, seeding, Swagger, auto-migrate) live in
  `appsettings.Development.json`. `appsettings.json` is the production-safe
  template and intentionally contains no secrets.

**SPA**:

```powershell
npm install
npm run dev        # http://localhost:5173 (proxied API base: VITE_API_URL if set)
```

**Smoke test the whole API end-to-end** (health, catalog, logins + registration,
member-only ordering with server-computed totals, stock decrement + cancel
restock, idempotent replay, validation walls, admin operations, image upload,
security headers, rate limiting):

```powershell
node scripts/smoke-api.mjs
```

> The lifecycle portions of the smoke script assume a **fresh database** and
> configured Razorpay keys. With empty keys the script asserts the honest `503`
> and skips the gateway-dependent sections.

> Shopping requires an account: guests and signed-out visitors can browse the
> catalog, but adding to the basket and checking out redirect them to the login
> page — and `POST /api/orders` rejects anonymous calls at the API as well.

## Seeded accounts

Created on first API start from the `"Seed"` section. Development uses
`appsettings.Development.json`; production requires `Seed__AdminEmail` /
`Seed__AdminPassword` for the first run.

| Role     | Email             | Password    | When seeded |
| -------- | ----------------- | ----------- | ----------- |
| Admin    | `admin@vannu.in`  | `Admin@123` | Development |
| Customer | `kavya@test.in`   | `Kavya@123` | Only when `Seed:DemoCustomers=true` |
| Customer | `meera@test.in`   | `Meera@123` | Only when `Seed:DemoCustomers=true` |

> ⚠️ **Production:** set `Seed__AdminEmail` / `Seed__AdminPassword` for the
> bootstrap admin, keep `Seed__DemoCustomers=false`, and remove the seed
> credentials once the admin account exists. Startup validation refuses
> demo-customer seeding outside Development.

## Configuration before production

| Setting                              | Where                              | Why                                                        |
| ------------------------------------ | ---------------------------------- | ---------------------------------------------------------- |
| `ConnectionStrings:Default`          | env `ConnectionStrings__Default`   | Production SQL Server database (required)                   |
| `Jwt:Key`                            | env `Jwt__Key`                     | Required — 32+ byte random secret; dev placeholders are rejected |
| `Crypto:AesKey`                      | env `Crypto__AesKey`               | Required — 32-byte base64 envelope key; the published development key is rejected in production |
| `VITE_API_CRYPTO_KEY`                | SPA build env (Vercel)             | Required for production SPA builds; must be the same 32-byte base64 key as `Crypto__AesKey` |
| `Cors:AllowedOrigins`                | env `Cors__AllowedOrigins__0` …    | Required — explicit HTTPS SPA origin(s); wildcard CORS is not used |
| `Razorpay:KeyId` / `KeySecret` / `WebhookSecret` | env (`Razorpay__KeyId`, …) | Required — payment is online-only, so checkout returns 503 without real keys. Webhook secret enables server-side capture/refund sync |
| `Google:ClientId` (API) + `GOOGLE_CLIENT_ID` (`src/utils/googleAuth.js`) | both sides | Google sign-in (the button is hidden until this is set) |
| `Seed:*`                             | env (`Seed__AdminEmail`, …)        | First-run admin bootstrap only                              |
| `Smtp:Host/Port/User/Pass/From`      | env (`Smtp__Host`, …)              | Verification + order-confirmation emails. Leave `Host` empty in development — emails are written to `backend/Vannu.Api/otp-dev.log`. Production fails startup unless `Host`, `User` and `Pass` are set. |
| `Store:*`                            | env (`Store__Gstin`, …)            | First-run seed for the seller identity; edit it in Admin → Store Profile afterwards |
| `VITE_API_URL`                       | SPA env (`.env.production`)        | API origin used by the built SPA (defaults to the host the SPA is served from, port 5201) |
| `VITE_SITE_URL`                      | SPA env (`.env.production`)        | Canonical site origin used by per-page SEO tags (defaults to `https://vannu.in`) |

Startup validation fails fast when a required production secret is missing or
still contains a development placeholder (including the published AES key),
when CORS is empty/non-HTTPS, when SMTP or Razorpay keys/webhook secret are
missing, or when Swagger/demo seeding are enabled outside Development. See
[`SECURITY-DEPLOYMENT.md`](SECURITY-DEPLOYMENT.md) for the deployment order,
verification probes and Live Razorpay acceptance runbook.

### Seller identity (Admin → Store Profile)

The registered business identity is editable at **Admin → Store Profile**
(`/admin/store-profile`). On the first run the API seeds one `StoreProfiles` row
from the `Store:*` configuration section; after that the database is the source
of truth, so the admin can enter or change the details at any time.

Invoices, the footer, policy pages and order emails read the saved profile from
`GET /api/store/config`:

| Field | Used for |
| --- | --- |
| Store name / legal name | Brand, invoice seller block, footer copyright, terms |
| Registered address | Invoice, footer, contact page |
| GSTIN / seller state | GST breakup (CGST/SGST vs IGST) and invoice compliance |
| FSSAI licence | FSSAI chip on the footer/invoice |
| Contact email / support email / phone | Footer, invoices and order emails |
| GST rate / HSN/SAC | Invoice tax rate and HSN/SAC column |
| Store URL | “View your order” link in confirmation emails |
| Instagram / Facebook / YouTube | Footer icons; each icon is hidden until its URL is saved |
| `Fees:Shipping` / `Fees:FreeShippingOver` | Storefront + server shipping calculation (still config-driven) |

The API validates GSTIN (15-character format **and** check digit), FSSAI
(14 digits), emails, phone, HSN/SAC, GST rate, the store URL and the social
links (full http(s) URLs on the matching platform). Missing optional
values are **hidden** rather than rendered as placeholders, so partial details
never look like fabricated compliance data. Configure the real details before
taking live orders.

## Feature notes

- **Email-verified registration (OTP)** — registering creates the account in a
  `pendingVerification` state and emails a purpose-bound 6-digit code (10-min
  expiry, 5 wrong attempts, resends throttled to one per minute; only an
  HMAC-SHA256 digest keyed by `Jwt:Key` is stored). The code is confirmed on
  `/verify-otp`, which returns the session and signs the user in. Logging into an
  unverified account returns `403 needsVerification` and redirects to the same
  screen. OTP failures share one generic response so registered emails are not
  disclosed. Passwords must be 8–128 characters. Google sign-in is disabled
  until a real Client ID is configured on both sides, and verified-email checks
  are enforced before any Google account link/create.
- **Profile & address book** — customers edit their name/phone on `/profile`
  and keep multiple delivery addresses (Home / Office / Other) with exactly one
  default. Checkout lists saved addresses as one-click cards and can save a
  newly typed address to the book when the order is placed.
- **Checkout requires an account** — browsing is anonymous, but buying is
  members-only: `POST /api/orders` requires a JWT. Every order keeps a contact
  snapshot (name/email/phone); the order-success summary is delivered in the
  place-order response and kept in `sessionStorage`
  (`src/services/orderFlow.js`). There is no public order-lookup by ref.
- **Idempotent order placement** — checkout sends a client-generated
  `idempotencyKey`; retrying the same submission returns the original order
  instead of reserving stock twice or creating a second gateway order.
- **Totals are server-computed** from catalog prices — the client never sends
  amounts. Shipping is free above `Fees:FreeShippingOver` (default ₹500); a flat
  `Fees:Shipping` (default ₹49) applies at or below the threshold.
- **Online payment only** — Cash on Delivery is no longer offered on new
  orders. Historical COD orders (placed before the change) still render in
  order history, admin, and invoices.
- **Stock** — placing an order decrements stock server-side inside the order
  transaction. Cancelling while `Processing` restores it exactly once
  (`Order.StockRestored` guard).
- **Cancellation & refunds** — customers can cancel `Processing` orders from
  **My Orders**; admins can cancel or refund from the admin orders page.
  Restock and refund are idempotent and serialise through per-order database
  locks, so they may race with the payment webhook or expiry sweep safely. Only
  Razorpay `processed` refunds count toward `RefundedAmount`; an unconfirmed
  request stays `RefundPending`. If the gateway rejects a refund immediately, the
  payment returns to `Paid` / `PartiallyRefunded` so it can be retried. A
  background reconciler checks Razorpay's refund list and retries cancelled-order
  refunds, and the admin **Check / retry refund** action does the same on demand.
  Captured payments for already-cancelled orders are refunded automatically.
- **Order emails** — a confirmation email is sent once when payment is
  captured (`Order.ConfirmationEmailSentAt` guard). Admins can resend it from
  the order drawer.
- **Online payments (Razorpay)** — the server creates the Razorpay order and
  returns only the public Key ID plus the gateway amount. Checkout passes
  `order_id` to Razorpay; the callback signature is verified server-side, then
  the payment is re-fetched and captured/amount-checked before the order is
  marked Paid. A signed webhook (`/api/payments/razorpay/webhook`) keeps
  captured/failed/refunded states in sync even if the browser closes. Unpaid
  online orders are cancelled and restocked after
  `Razorpay:OrderExpiryMinutes` (default 30) when payment is `Pending` or
  `Failed`. See `backend/README.md` for dashboard, reconciliation and
  environment-variable setup.
- **Admin product images** — the admin product form has a *Choose from local
  files* picker; the file uploads to `POST /api/admin/products/image`
  (jpg/png/webp, ≤ 5 MB), is stored under `backend/Vannu.Api/wwwroot/uploads`
  and served statically at `/uploads/...`. Images can also reference SPA-bundled
  assets (`/assets/...`) or absolute URLs — `resolveImg()` (`src/services/api.js`)
  handles all three.
- **Sessions** — `POST /api/auth/logout` revokes the current JWT in-process, and
  every request re-checks the user's current database role, email-verified flag
  and password stamp. Tokens expire after one day by default; password resets
  invalidate outstanding tokens.
- **Encrypted envelope** — login/register/orders-updates travel as
  `application/vnd.vannu.envelope+json` (AES-256-GCM, 5-minute timestamp window,
  per-request single-use nonce) compatible between the SPA's WebCrypto helper and
  the API. Production builds require `VITE_API_CRYPTO_KEY`; the old published
  development key is rejected. Plain JSON still works for Swagger.
- **Admin store profile** — `/admin/store-profile` manages the registered
  business identity (store/legal name, address, GSTIN, FSSAI, seller state, GST
  rate, HSN/SAC, contact emails/phone and store URL). Values persist in the
  `StoreProfiles` table, are validated server-side, and the storefront config is
  refreshed after saving so the footer updates immediately.
- **Admin sales reports** — `/admin/reports` shows weekly (last 12 weeks),
  monthly (last 12 months) and yearly (last 5 years) sales grouped by Indian
  Standard Time. Cancelled orders are excluded from sales and counted
  separately; refunds come from recorded payments. The selected report exports
  to CSV.
- **Roles** — JWT role `Admin` gates `/admin` pages (client route guard +
  `[Authorize(Roles = "Admin")]` server-side).
- **Hardening** — auth/payment/order endpoints are rate-limited, API security
  headers include a document CSP and `no-store` caching for `/api`, the Kestrel
  `Server` header is hidden, Swagger is Development-only, and production CORS
  accepts only explicit HTTPS origins. `vercel.json` adds the SPA CSP, HSTS and
  security headers; `vite` dev/preview bind to loopback only.

## SEO

Per-page title/description/canonical/OG/Twitter/JSON-LD tags are managed by
`src/components/common/Seo.jsx`; the origin comes from `VITE_SITE_URL`
(fallback `https://vannu.in`). `index.html` keeps a static fallback for
non-JS crawlers — keep its canonical/OG URLs in sync with `VITE_SITE_URL`.

Regenerate the sitemap from the live catalog after adding products:

```powershell
npm run sitemap     # reads /api/products, writes public/sitemap.xml
```

## Production checklist

- [ ] Set `ConnectionStrings__Default`, `Jwt__Key`, `Crypto__AesKey` and
      `Cors__AllowedOrigins__0` (exact HTTPS SPA origin). Deploy SQL with
      encryption enforced (`Encrypt=True`); production code upgrades optional
      `Encrypt=False` SQL connections to mandatory encryption.
- [ ] Set `VITE_API_URL`, `VITE_SITE_URL` and `VITE_API_CRYPTO_KEY` in Vercel
      (the latter matches `Crypto__AesKey`), and verify the SPA CSP/security
      headers from `vercel.json` after deployment.
- [ ] Keep `Swagger__Enabled=false`, `Seed__DemoCustomers=false` and
      `Database__AutoMigrate=false` (apply migrations with
      `dotnet ef database update`); startup validation enforces the first two.
- [ ] Set `Razorpay__KeyId`, `Razorpay__KeySecret` and `Razorpay__WebhookSecret`;
      add the deployed `https://<api-host>/api/payments/razorpay/webhook` URL in
      the Razorpay dashboard and enable `payment.captured`, `payment.authorized`,
      `payment.failed`, `order.paid` and `refund.processed` events.
- [ ] Tune `Razorpay__OrderExpiryMinutes` (default 30) to your checkout window;
      abandoned online orders are auto-cancelled and restocked.
- [ ] Set a real `Smtp__Host` / `Smtp__User` / `Smtp__Pass` / `Smtp__From` on a
      verified sender domain — startup fails outside Development without the
      first three, because registration and order confirmation depend on email.
- [ ] Set real Google OAuth Client ID (both sides) or remove the Google button.
- [ ] Open **Admin → Store Profile** after the first deployment and fill the
      registered identity (legal name, address, GSTIN/state, FSSAI, support
      email/phone, GST rate, HSN/SAC). `Store:*` env values only seed the row on
      first run. Have the invoice/policies reviewed for GST and food-labelling
      compliance.
- [ ] Replace the `Seed` admin bootstrap credentials once the admin exists.
- [ ] Run `dotnet test backend/Vannu.Api.Tests` and `npm run lint` / `npm run build`
      with the production SPA key before deploying. Deploy the SPA first, then the
      API (new envelopes carry a nonce that the new API requires).
- [ ] Rotate/discard any Razorpay Test key secret that was ever exposed, complete
      the small Live payment + refund acceptance, and clean test orders/customers
      and stock before announcing launch. Free/Hobby hosting remains development/
      demo only.
- [ ] Serve the SPA and API over HTTPS only, with backups and log retention
      configured for the production database.
