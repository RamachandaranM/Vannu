# Security remediation — deployment and launch runbook

This runbook covers the approved security fixes without putting secrets in Git,
the SPA bundle, screenshots or chat. Names in `code` are configuration keys;
values are set only in the MonsterASP environment and Vercel project settings.

## 1. What this release changes

- **Sessions:** JWTs expire in 1 day by default, are bound to the current
  password hash, verified flag and database role, and `POST /api/auth/logout`
  revokes the current `jti` in the running API process. Existing tokens from
  before this release are invalidated, so admins/users must sign in again.
- **OTPs and passwords:** purpose-bound HMAC-SHA256 OTP digests keyed by
  `Jwt:Key`, atomic attempt counting/consumption, generic failure responses,
  8–128 character passwords, verified-email checks before Google linking or
  creation (Google remains disabled until configured on both sides).
- **Payments and refunds:** per-order SQL locks (`Orders` then `Payments`,
  `UPDLOCK, HOLDLOCK`), idempotent capture/refund/replay handling, only Razorpay
  `processed` refunds counted, immediate refund failures restored to
  `Paid`/`PartiallyRefunded`, `RefundPending` reconciliation against Razorpay's
  refund list by a background worker and the admin **Check / retry refund**
  action. Pending and failed payments expire and restock; captures for
  cancelled orders auto-refund; authorized payments for cancelled/expired orders
  are not captured.
- **Envelopes and transport:** AES-GCM requests require a single-use
  `nonce` + 5-minute `ts`; the replay table is capped at 100,000 live entries;
  production rejects the published development AES key. SQL connections offered
  with optional encryption are upgraded to mandatory encryption in production.
- **SPA and edge:** `vercel.json` adds CSP/HSTS and related headers; Vite
  dev/preview bind to `127.0.0.1`; the SPA calls `/api/auth/logout`; admin status
  changes are confirmed; refund failures can be retried in the UI.
- **API headers/CORS:** API responses carry security headers, a document CSP and
  `no-store` caching for `/api`; CORS accepts only configured HTTPS origins and
  the standard auth headers/methods; `/swagger` is off in production.

No new database schema migration is required for these fixes.

## 2. Configuration checklist (names only)

### MonsterASP API environment

| Setting | Requirement |
| --- | --- |
| `ASPNETCORE_ENVIRONMENT` | `Production` (never `Development`) |
| `ConnectionStrings__Default` | Production SQL Server connection. Prefer `Encrypt=True;TrustServerCertificate=True` when the shared host needs its server certificate; mandatory/Strict settings are never downgraded. |
| `Jwt__Key` | Random 32+ byte secret; no `change-me`/`dev-key` placeholder |
| `Crypto__AesKey` | Base64 32-byte key; not the published development key |
| `Cors__AllowedOrigins__0` | Exact HTTPS SPA origin, currently `https://vannuenterprise.vercel.app` (add the custom domain later if used) |
| `Razorpay__KeyId` / `Razorpay__KeySecret` | Live keys, entered directly in MonsterASP only |
| `Razorpay__WebhookSecret` | Signing secret from the Razorpay webhook configured below |
| `Razorpay__OrderExpiryMinutes` | Optional, default `30` |
| `Razorpay__ExpirySweepSeconds` | Optional, default `300`, minimum `10` |
| `Razorpay__RefundReconcileSeconds` | Optional, default `120`, minimum clamp `30` |
| `Razorpay__TimeoutSeconds` | Optional, default `20`, clamped 5–60 |
| `Smtp__Host` / `Smtp__Port` / `Smtp__User` / `Smtp__Pass` / `Smtp__From` | Brevo SMTP credentials and verified sender; startup fails without Host/User/Pass outside Development |
| `Google__ClientId` | Empty while Google sign-in is disabled |
| `Swagger__Enabled` | `false` (startup fails if enabled outside Development) |
| `Seed__DemoCustomers` | `false` (startup fails if enabled outside Development) |
| `Database__AutoMigrate` | `false`; apply any pending migrations before deployment |
| `Seed__AdminEmail` / `Seed__AdminPassword` | First-run bootstrap only; remove once the admin exists |

Startup validation fails fast, without logging values, if a required key is
missing, is still a placeholder, CORS is empty/non-HTTPS, SMTP or Razorpay
credentials are missing, or Swagger/demo seeding is enabled.

### Vercel SPA environment

| Setting | Value |
| --- | --- |
| `VITE_API_URL` | `https://vannu-api.runasp.net` |
| `VITE_SITE_URL` | Production canonical origin (`https://vannu.in` unless changed deliberately) |
| `VITE_API_CRYPTO_KEY` | Same base64 32-byte value as `Crypto__AesKey` |

Vite build command: `npm run build`; output directory: `dist`. The client key is
shipped to browsers, so it is not a confidentiality boundary; TLS, JWTs and
signature checks remain the actual security controls. Rotating the envelope key
requires updating Vercel and MonsterASP together.

### Razorpay dashboard

- Webhook URL: `https://vannu-api.runasp.net/api/payments/razorpay/webhook`.
- Enable `payment.captured`, `order.paid`, `payment.authorized`,
  `payment.failed`, `refund.processed`. `refund.failed` is not required.
- Confirm the webhook signing secret matches `Razorpay__WebhookSecret`.
- Keep IP whitelisting off only because MonsterASP shared hosting has no fixed
  outbound IP; signatures and per-order locks are still enforced server-side.
- Never place the Key Secret or webhook secret in the SPA, Git, screenshots or
  chat. Rotate/discard any Test key secret that was previously exposed.

### Store data before launch

Complete these in the admin console (or with a reviewed, backed-up database
script outside application code); do not run production data edits as part of a
code deployment:

- Add the real FSSAI licence, GSTIN/seller state, registered address, support
  email/phone and other store-profile fields.
- Remove the known test/unverified customer accounts and test orders left from
  earlier testing; restore stock to real inventory (the demo seed of 100 is not
  real stock).
- Review invoice and policy pages for GST/food-labelling compliance.

## 3. Local verification before deploying

From the repo root (`D:\ProjectVannu\vannu\vannu` on this workstation):

```powershell
dotnet build backend\Vannu.Api\Vannu.Api.csproj --nologo
dotnet test backend\Vannu.Api.Tests\Vannu.Api.Tests.csproj --nologo
cmd.exe /c "npm.cmd run lint"
```

The integration suite needs local SQL Server Express (`.\SQLEXPRESS`). It
creates a unique `VannuApiTests_<guid>` database, starts an in-process fake
Razorpay server, runs migrations automatically and drops the database on
disposal. It does not connect to production or to Razorpay.

Build the SPA with the production API URL and key without echoing the key:

```powershell
$env:VITE_API_URL = "https://vannu-api.runasp.net"
$env:VITE_SITE_URL = "https://vannu.in"
$env:VITE_API_CRYPTO_KEY = "<same base64 32-byte key as Crypto__AesKey>"
cmd.exe /c "npm.cmd run build"
Remove-Item Env:VITE_API_CRYPTO_KEY, Env:VITE_API_URL, Env:VITE_SITE_URL
```

Expected: 0 lint errors (existing warnings are non-blocking), 13/13 integration
and startup-validation tests passing, and a successful Vite production build
whose `api-*.js` chunk
contains the API origin, envelope type, replay `nonce`, logout call and **not**
the published development AES key. The CSP hash in `vercel.json` for the inline
JSON-LD script must match the built `dist/index.html`; it currently does.

Publish the API to a clean folder (never include `Vannu.Api.Tests`):

```powershell
dotnet publish backend\Vannu.Api\Vannu.Api.csproj -c Release -o .publish\api
Compress-Archive -Path .publish\api\* -DestinationPath .publish\vannu-backend-publish.zip -Force
```

## 4. Deployment order

### Step 1 — deploy the SPA to Vercel first

New SPA envelopes include the replay `nonce`; the old API ignores it, so the
new SPA remains compatible during the short overlap. The reverse (new API with
old SPA) rejects old envelopes that have no nonce.

1. Confirm the Vercel environment variables in section 2.
2. Deploy the current source to production using the Vercel project connected to
   the repository, or `vercel --prod` from the repo root after logging in.
3. Confirm the production alias `https://vannuenterprise.vercel.app` points to
   the new deployment and that its HTML references a new `assets/index-*.js`
   hash (not the previous build). Purge/request the new HTML if a CDN node still
   serves the old page.

### Step 2 — deploy the API to MonsterASP

1. In MonsterASP, back up the current site files and note the current publish
   package. Preserve the live `wwwroot/uploads` folder (admin-uploaded product
   images).
2. Confirm the environment checklist in section 2. If `Cors__AllowedOrigins__0`
   is missing, add it before restarting. If the SQL connection string still uses
   optional encryption, the new API will upgrade it; prefer explicit `Encrypt=True`
   plus `TrustServerCertificate=True` if the host requires its certificate.
3. Upload and extract `vannu-backend-publish.zip` over the site root using the
   MonsterASP File Manager/WebFTP, or publish using the site's deployment method.
   Do not delete `wwwroot/uploads`.
4. Restart/recycle the application. Watch the startup log for a successful
   migration check, Razorpay configuration, SMTP mode and store-profile warnings.
   A configuration failure stops startup with a generic list of setting names in
   the log — never copy secret values into logs or chat.
5. Existing JWTs become invalid; sign in again as admin. Verify `/swagger`
   returns 404 and `/api/health/ready` returns `{"status":"ready"}`.

If the API fails to start, check the listed configuration names before rolling
back. Rolling back only the API is safe with the new SPA; rolling back the SPA
also requires rolling back the API because old SPA envelopes omit the nonce.

## 5. Post-deploy verification (read-only probes)

Run from any machine with internet access:

```powershell
$api = "https://vannu-api.runasp.net"
$spa = "https://vannuenterprise.vercel.app"

Invoke-RestMethod "$api/api/health"
Invoke-RestMethod "$api/api/health/ready"
Invoke-RestMethod "$api/api/store/config"

curl.exe -sS -D - -o NUL "$api/api/health"
curl.exe -sS -D - -o NUL "$spa/"
```

Expected API headers on `/api/*`:

- `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`
- `Cache-Control: no-store, no-cache, must-revalidate`, `Pragma: no-cache`,
  `Expires: 0`
- `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy`, `X-Permitted-Cross-Domain-Policies: none`,
  `X-DNS-Prefetch-Control: off`

Expected SPA headers from `vercel.json`: a `Content-Security-Policy` containing
`frame-ancestors 'none'`, `HSTS`, `nosniff`, `DENY`, referrer policy,
permissions policy, COOP and the cross-domain/permitted policies. Verify the
JSON-LD hash in the CSP matches the built `dist/index.html`.

CORS preflight (must return `Access-Control-Allow-Origin` equal to the exact
configured origin and allow `authorization, content-type`; an unlisted origin
must not be granted):

```powershell
curl.exe -sS -D - -o NUL -X OPTIONS "$api/api/auth/login" `
  -H "Origin: $spa" `
  -H "Access-Control-Request-Method: POST" `
  -H "Access-Control-Request-Headers: authorization,content-type"

curl.exe -sS -D - -o NUL -X OPTIONS "$api/api/auth/login" `
  -H "Origin: https://evil.example" `
  -H "Access-Control-Request-Method: POST" `
  -H "Access-Control-Request-Headers: authorization,content-type"
```

Also confirm:

- Registration sends a real 6-digit OTP email; the wrong code and unknown email
  return the same generic error; five wrong guesses lock the code.
- `/api/auth/logout` returns 204 and the same token then gets 401 from
  `/api/auth/me` (on the current API process; a process recycle clears the
  in-memory denylist, so password reset remains the durable invalidation).
- Order placement with the SPA uses `application/vnd.vannu.envelope+json` and
  succeeds; replaying the same request returns 400.
- Razorpay Dashboard → Webhooks shows the endpoint and all five events enabled.
- MonsterASP access/app logs show no startup validation failure, no invalid
  webhook signatures during a test and no unhandled background-service errors.

## 6. Live Razorpay acceptance (required before real orders)

Live mode requires one small real payment plus a refund. Use a payment method
and card/UPI details you control; never paste them into chat or a ticket.

1. Sign in to the production SPA as a customer account.
2. Add `1 × Sugarcane Powder` (or the approved small live item) and complete
   checkout through Razorpay Live checkout.
3. Record the generated `VN-…` order reference, the Razorpay `payment_id`, the
   paid amount and the time. **Do not** record or share Key Secret, webhook
   secret, JWT, password or full payment credentials.
4. Confirm:
   - The success page shows the order as paid and **My Orders** shows `Paid`
     (or processing, depending on stage).
   - The Razorpay webhook delivery log shows `payment.captured` / `order.paid`
     delivered with HTTP 200 (or Razorpay's retry shows 200 after a transient
     failure). A `payment.authorized` event must not cause a capture on a
     cancelled/expired order.
   - A confirmation email arrives in a real inbox (check spam) and contains the
     correct order reference/total; the admin order drawer does not show a
     duplicate send after webhook replay.
   - Admin → Reports includes the captured sale once; the order is marked paid.
5. In Admin → Orders, issue a full refund (or the approved partial amount).
   - If Razorpay replies `processed`, the order should become `Refunded` (or
     `PartiallyRefunded`) and stock should not be double-restored.
   - If Razorpay replies `pending`/`created`, the payment stays `RefundPending`;
     use **Check / retry refund** or wait for the reconciler, then confirm the
     Razorpay refund list shows the processed refund and the SPA order matches.
   - If Razorpay replies `failed`, the payment returns to `Paid` (or
     `PartiallyRefunded`), and a retry can be issued without double-refunding.
   - Confirm the refund webhook is delivered with HTTP 200 and the Razorpay
     dashboard and SPA agree on `refundedAmount`.
6. If the payment is still captured on a cancelled order, confirm the automatic
   refund path completes and stock is restored exactly once.
7. Clean up only test artifacts after the acceptance record is captured:
   remove the test order/customer if required by the launch checklist, restore
   real stock, and rotate/discard any Test key that was exposed. Do not delete
   Razorpay's own payment/refund records, which are needed for reconciliation.

Acceptance is **not complete** until the `VN-…` order shows the expected paid
and refunded states, the confirmation email is actually delivered, the webhook
delivery is confirmed, and the refund is confirmed in Razorpay. Until then, the
security verdict remains **do not accept real orders yet**.

## 7. Launch blockers and operational notes

- **Hosting limit:** MonsterASP Free and Vercel Hobby are development/demo
  environments, not a production SLA. Move to paid capacity with monitoring,
  backups/log retention and a shared logout denylist if multiple instances are
  ever used before taking real order volume.
- **SMTP:** Brevo SMTP handoff alone is not proof of delivery; verify the
  sender/domain and a real inbox delivery, and monitor bounces/limits.
- **Exposed test secret:** rotate the Razorpay Test key secret, discard it, and
  keep Live credentials only in MonsterASP. Never re-enter secrets in chat.
- **Google sign-in:** keep `Google__ClientId` empty and the SPA constant empty
  until both sides are intentionally configured; do not link unverified email
  accounts.
- **`AmountMismatch` captures:** the API records the capture, marks the payment
  as failed/needs review and leaves the order on the expiry path rather than
  auto-refunding an amount that does not match the order. Treat such Razorpay
  events as an admin escalation and reconcile/refund manually.
- **Logs and support:** the admin drawer exposes the order reference, payment
  status and refund controls; ask the user to report only the `VN-…` reference,
  receipt status and refund state from acceptance.
