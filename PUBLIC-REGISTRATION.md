# Maintenance Assistant — verified company onboarding

This update adds a standalone public registration flow to the existing Employee Sign In screen. The controlled beta and existing operator-provisioned accounts are unchanged.

## Behavior

- A company owner enters a company name, administrator name and work email; no password is stored at this stage.
- A plain-text email contains a link valid for 30 minutes. Only the hash is stored in MongoDB. The secret is in the URL fragment, not the HTTP request path; the client removes it from the address bar after reading it.
- The recipient opens the link and sets a password (12–128 characters). The server atomically consumes the valid link and creates a separate company, its first admin, and an audit event. Existing email addresses cannot create or take over accounts. No billing or AI credits are granted.
- Login then uses the normal employee authentication route. The new company can add its own employees with the existing company administration controls.
- All registration routes are gated by readiness and explicit enablement. A pending request never creates a company. The request response does not intentionally confirm whether an email is registered; timing differences can still exist.
- Expired pending records are cleaned by MongoDB TTL; expiration is also enforced in the transaction. Duplicate pending requests do not invalidate the link, and can be retried after expiration. A provider timeout is treated as uncertain delivery, with no automatic resend.
- Email sends are bounded by a shared UTC-day counter (default 20, maximum 100, counting attempts including failures), one active token per address, and IP request limits. The daily limit is not a guarantee about provider billing. IP limits use in-memory counters and are per process; confirm trusted ingress and add an edge/shared limiter before unrestricted public launch.

## Local testing without sending email

From the repo root:

```bash
cd server
npm ci
npm test
npm run test:registration:integration
cd ../client
npm ci
npm run lint && npm run build
cd ../server
npm run test:deployment:http
```

`test:registration:integration` requires the existing transaction-capable `ai_maintenance_isolated_test` database and authorized credentials in the local private `.env`. It uses a mock sender, synthetic records and disabled paid AI. It retains the shared isolated-database day counter, and cleans up the uniquely named fixtures. No production or beta records should be touched. A failed cleanup may require operator inspection; do not drop any database.

## Real email development smoke test (operator action)

Use a restricted test sender with a verified sending domain at Resend, a sending-only API key, and your own inbox. Do not put any API key or actual password into Git. Configure these private server environment values after confirming provider pricing and sender-domain verification. Resend is an implementation choice; no account, key, DNS, or paid plan was created by this update.

```dotenv
NODE_ENV=development
MA_ENABLE_PUBLIC_REGISTRATION=true
MA_REGISTRATION_ORIGIN=http://localhost:5173
MA_REGISTRATION_EMAIL_API_KEY=<private sending key>
MA_REGISTRATION_EMAIL_FROM=<verified sender mailbox>
MA_REGISTRATION_DAILY_EMAIL_LIMIT=5
MA_ENABLE_PAID_AI=false
```

Run from server directory with the existing private development URI:

```bash
MONGO_URI="$(node -e 'require("dotenv").config({quiet:true}); const uri = new URL(process.env.MONGO_URI); uri.pathname = "/maintenance_assistant_dev"; process.stdout.write(uri.toString())')" node index.js
```

In the client directory, run `npm run dev`. Use the exact origin in the email configuration (including port). Confirm the registration link appears, request one message to your own email, open it, set a unique password, sign in, and verify your workspace is empty and the original tenant is unaffected. Do not post the verification URL, password or key in chat. Check that the link cannot be used twice, the sender is correct, and link tracking is disabled for verification mail. Disable public registration after the smoke test.

## Deployment gate

Do not enable this on the existing Render controlled beta: `maintenance_assistant_beta` is explicitly rejected for public registration. Keep `MA_ENABLE_PUBLIC_REGISTRATION=false` there. Production registration needs a separate verified `maintenance_assistant_production` MongoDB database, `NODE_ENV=production`, correct production configuration, the HTTPS application origin, domain-verified sender, real email test, checked database permissions/indexes and transaction support, reviewed edge abuse controls, and approval to open self-service signups. The official website can retain its current beta invitation links until production readiness is confirmed.

Reference: https://resend.com/docs/api-reference/emails/send-email

## Verification status

The local source package was used for this update. Node dependencies were installed from its lockfiles; the full server unit/mock HTTP suite, frontend lint, frontend production build and deployment HTTP smoke test were executed in the development workspace. Real MongoDB transaction tests and real email delivery require the operator's isolated test database and verified email sender and have not been executed in this workspace.
