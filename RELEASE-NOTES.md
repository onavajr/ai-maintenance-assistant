# Maintenance Assistant — integrated operations release candidate 1

Base archive: `fbc96abeb4a555c01ab35cbe9c7cdb0e1b71dc47`.

## Changes
- Removed browser-only station labels. Admins can rename, change kind and move existing stations/components/subcomponents within their current machine using a transaction and server-side hierarchy validation. Managers retain rename permission. Cross-collection conversions and cross-machine moves remain unsupported.
- New work orders accept an optional exact equipment-node ID and a server-generated historical path. The existing machine reference remains the parent for history and analytics. Existing orders remain readable. Admin/manager can edit unfinished order details and assign active company employees. Completed orders remain immutable; no hard delete of work orders or stock ledger entries. The details editor checks the last updated timestamp before saving.
- Inventory page now integrates parts, suppliers, supplier prices, balances and stock ledger with existing APIs. Parts and suppliers gain admin restore; links retain existing manager archive/restore permissions. Existing archived parent restrictions are respected. Stock movements require confirmation; if a network response is lost, inspect the ledger before retrying (idempotency keys are not yet implemented).
- Paid AI requests fail closed with HTTP 503, even when an API key exists. The existing AI service source is preserved, but no provider request is made through `/api/chat`. Metered prepaid credits, customer payments, grounded conversational AI, voice and safe troubleshooting are not implemented in this release.
- No new npm dependencies, no automatic database migration, no environment or secret changes, no changes to the existing industrial background or PAL data. New optional WorkOrder fields do not require rewriting existing documents.

## Local verification completed in the build environment
- 15 dependency-free equipment hierarchy assertions passed.
- Existing AI usage parser tests passed (4 cases).
- `node --check` passed for server JavaScript; TypeScript parser checked all client JS/JSX syntax. These are not equivalent to a Vite build, React lint or MongoDB tests.
- Patch applied to a fresh copy of the supplied archive; tracked source matches release copy.

## Required before committing or deploying
Stop both local dev servers before applying the patch. Preserve any uncommitted edits; the installer refuses a dirty tree or a different HEAD. Back up MongoDB separately (Git does not back up the database).

Run in Git Bash after installation:

```bash
cd ~/Desktop/ai-maintenance-assistant/client
npm run lint && npm run build
cd ../server
npm test && npm run test:integration
```

Existing integration fixtures require a transaction-capable MongoDB deployment, configured local secrets, and the existing `Test Factory A`/`Test Factory B` test-company fixtures in `ai_maintenance_isolated_test`. Tests explicitly scope to the isolated test DB; inspect fixture prerequisites, do not run older unscoped practice scripts. No integration test was executed in the build environment because project dependencies and MongoDB access were unavailable. Offline npm installation failed because packages were not cached.

Restart and manually verify login, light/dark/system appearance, equipment tree, admin classification (use disposable test equipment), technician restrictions, exact-target work orders, assignment, completed history, inventory receiving and issuing, archive/restore and supplier price history. Verify a second tenant cannot read or change your test records. Do not make live stock movements just to test. Inspect the staged diff before committing. If checks fail, do not push; share the errors.

## Still outstanding
General cross-collection equipment conversion, safe cross-machine moves, cancellation/archive policy for work orders, user/company onboarding and employee management, parts usage linked to work orders, ledger idempotency, tenant-scoped part-number uniqueness migration, pagination, API validation and audit coverage, real AI service with billing and safety safeguards, subscriptions/payments, deployment, backups/recovery, and final security and responsive testing. This is a development release candidate, not a completed or production-ready SaaS.
