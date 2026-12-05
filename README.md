# China-to-Ghana catalog

A China-to-Ghana sourcing catalogue built with Express 4 and a static vanilla-JavaScript frontend.

## Local setup

```powershell
npm install
npm test
$env:DEV_MEMORY_DB="true"
npm start
```

Open http://localhost:3000. Memory mode is for local development and tests; production uses PostgreSQL.

## Shipping choices

Every catalog item offers both Air and Sea cargo. Catalog prices cover the goods only; shipping is quoted separately based on the goods' weight and confirmed by the team before payment. Air transit is 7–14 days and sea transit is 45–55 days. Customers can choose a shipping preference per item, and custom requests can include one too.

## Production environment

Copy `.env.example` to `.env` and set `DATABASE_URL` to the pooled Neon PostgreSQL connection string used by the app. Set `DATABASE_URL_UNPOOLED` to the direct connection string for schema migrations; the migration command prefers it when present. Apply migrations and, only when wanted, seed the sample catalog and its generated placeholder images:

```powershell
npm run db:migrate
npm run db:seed
npm run admin:create-owner
```

The public storefront reads its name, logo path, palette and default WhatsApp number from `config/brand.js`; the active WhatsApp number can be changed in admin settings. Replace generated catalog placeholders by uploading WebP-normalized product images from the admin desk.

## Admin desk

Sign in at `/admin.html` with an invited admin account and its authenticator code. The desk manages products and catalogue categories, product images, prices and WhatsApp settings, Air and Sea cargo cutoffs, demand signals, private request photos, and WhatsApp handoff verification. Owners also manage team access, invitations, roles, and authenticator resets. Product visibility is controlled with the publication checkbox; hidden products remain available to edit.

Configure Cloudflare Turnstile with the production hostname. Generate distinct random secrets for `SESSION_SECRET`, `CRON_SECRET` (at least 32 bytes), `TOTP_ENC_KEY` (32 bytes, base64), and each value in `HANDOFF_HMAC_KEYS` (at least 32 bytes). Vercel sends `Authorization: Bearer $CRON_SECRET` when it runs the cleanup schedule configured in `vercel.json`; existing installations can continue using the `x-cron-key` header.

## First owner activation

The first owner is created from a trusted project terminal, not from the public sign-in page. Configure `DATABASE_URL` for the intended PostgreSQL database and `TOTP_ENC_KEY`, then run:

```powershell
npm run admin:create-owner
```

Enter the owner's email and a unique password of at least 12 characters. Scan the displayed QR code with Google Authenticator, or enter the printed manual setup key in the app as a time-based key. Then enter its current six-digit code. Treat the setup key like a password; never share or commit it. The command verifies the code and creates the first active owner. It refuses to run if an admin account already exists; owners invite additional admins from the Team section.

Invited admins activate using the one-time setup link. They scan its QR code, choose their password, and confirm the current authenticator code. Share invitation links securely; they expire after 24 hours.

## Admin recovery

Each admin account must use its own password plus TOTP. Keep a copy of the recovery procedure with the team, outside the repository. An owner resetting a user's sign-in deactivates that account and issues a new 24-hour setup link; the user must choose a new password and enroll an authenticator again. Never demote or disable the final two owner accounts.

## Key rotation

Set `HANDOFF_HMAC_KEYS` to a JSON map of key IDs to secrets and set `HANDOFF_HMAC_CURRENT` to the key used for new handoffs. Retain old secrets while old WhatsApp messages remain within the verification window.
