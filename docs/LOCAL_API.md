# Local FastAPI integration — S16

**S16 · 2026-12-13 07:51 UTC · local PASS; release BLOCKED.** 296 pytest + 120 Node = 416 passed, 0 failed, 0 skipped, 18 NOT_VERIFIED (434 tracked). [Exact 16 changed paths, hashes and blockers](tracking/S16.md).

This is a **test-only expansion of the existing application**, not a replacement PATHLAB system, identity issuer, production migration or live payment service. Use synthetic records only. The public Vite preview is disconnected by default. The integration tests call no live provider. Leave Google and Cashfree disabled outside approved isolated tests.

## Reproduce on Linux x64

Use Node 22 and Python 3.11 with `venv` support. From the repository root:

```sh
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-local.txt
npm run verify:local
```

For the focused synthetic restore and workload use `npm run test:drill`. For full evidence use `npm run verify:local` as above. See the [release runbook](RELEASE_RUNBOOK.md) for output, cleanup and limits.

`npm run test:backend` starts disposable PostgreSQL on loopback with random credentials. The fixture creates a new UTF-8 `precure_local` database, runs the three existing v1.1 SQL files in migration/auth/relations order, provisions separate roles, and runs `alembic upgrade head` via the Python API twice to verify revision tracking. The synthetic seed in `tests/backend/conftest.py` creates two branches, published and hidden services, a resource mapping, slots, visits, memberships and hashed test sessions. The disposable owner is used for bootstrap and assertions, **not** API requests. Uvicorn listens on an ephemeral port, access logging and proxy headers disabled. Chromium tests start Vite for inquiry/booking, authentication, checkout, catalogue and connected workspace journeys. Provider HTTP and SDK responses in these tests are synthetic. The database, Vite, browser and API are stopped at completion. No production DSN, OAuth account or API key is needed.

- `app.api.main:create_app` defaults to disabled. The test harness injects `LocalConfig`. `local_app` is an opt-in ASGI factory for an already provisioned **local test** database only: `PRECURE_LOCAL_API=1`, server-only `PRECURE_LOCAL_PORT` (PostgreSQL) and `PRECURE_LOCAL_PASSWORD` for `precure_api`. Bind loopback only; disable access logs. S17 rejects enabled local startup and reconciliation in staging as well as production. A disabled staging factory is not a deployment. No demo login endpoint exists.
- Vite dev proxy requires `PRECURE_LOCAL_API=1` on the server and `VITE_FASTAPI_BASE_URL=/local-api` on the client. Target is fixed to loopback, `PRECURE_LOCAL_HTTP_PORT` defaults to 8000. Frontend provider flags stay off in this mode. Use the automated harness rather than exposing this setup publicly. The local proxy integration is not a production URL configuration.
- Pytest results are `test-results/backend.xml`. Node results are `test-results/results.json`; `npm test` alone **does not include pytest**. Run both for the current combined totals. Count the outstanding release checks in `tests/not-verified.json` once.

## Implemented `/api/v1` contract

| Endpoint | Boundary |
|---|---|
| GET `/branches`, `/branches/{slug}/catalogue`, `/branches/{slug}/availability` | Only reviewed branches, approved branch mappings and matched price snapshots. Optional `?service_code=…` on availability only. See S4 rules below. |
| GET `/auth/providers` | Availability only. Google is off by default. OTP is off unless explicitly configured for synthetic accounts. |
| POST `/auth/google/start`, GET `/auth/google/callback` | Server authorization URL, PKCE S256, five-minute single-use state bound to a Secure HttpOnly SameSite=Lax verifier cookie, nonce, RS256 validation against fixed Google keys. Success redirects only to `/login`. |
| GET `/auth/session` | Inspect without extending inactivity. Returns server memberships and effective expiry; never a bearer token. |
| POST `/auth/session/refresh`, `/auth/logout` | Rotate the current opaque cookie or revoke the current session, with audit. No replay of raw tokens. |
| POST `/auth/register`, `/auth/otp/start`, `/auth/otp/verify` | 503 by default. See sandbox lifecycle below; no SMS provider. |
| POST `/booking-holds`, `/branches/{slug}/appointments` | Patient role at branch, self or authorized patient UUID via RLS. Use `fam-self` or a UUID, never a phone or preview role. `Hold` and `Booking` in `app/services/booking.py` define exact fields. The client strips preview context for the local appointment route. Current 30/100% options are **intent only**. |
| GET `/appointments/{id}`, `/payments/{ref}/reconcile`, `/appointments/{id}/billing` | Scoped read; expired pending reservations project as expired. Unknown payment is not failure. Amount mismatch rejects reconciliation. Consultation totals and actual recorded refund statuses only; no disbursement, invoice issuance or tax assumptions. |
| POST `/appointments/{id}/check-in`, `/staff/queue/{id}/transition`; GET `/branches/{slug}/queue/summary` | Same-branch staff/admin; current Kolkata service day. Conditional normal transitions and versioned event in one transaction. Summary returns counts, not identities. Not SSE, server-selected Call Next, exception transitions or clinical completion. |
| POST `/patient/feedback`, `/support/inquiries` | Own completed visit, one pending review; public consented inquiry, five per ten-minute IP bucket, receipt and outbox. Quota is for the local harness, not a distributed edge limiter. Inquiry receipt does not prove delivery. |
| GET `/reports/{id}/download` | Non-visible/unreleased → 404; authorized released → 503 without signing; S14 encrypted local redemption checks authorization twice. |
| POST `/payments/attempts` | Authenticated sandbox order. Only `{"paymentReference":"<existing PG reference>"}`. No client amount, customer, currency, state or URL. |
| POST `/payments/{ref}/sync` | Authenticated sandbox reconciliation with JSON `{}`. Reads order, then verifies the captured payment if PAID. `GET /payments/{ref}/reconcile` remains local and read-only. |
| POST `/payments/cashfree/webhook-inbox` | Disabled by default. Sandbox verifies exact request bytes before parsing and commits receipt and effect together. An independent S2 mock envelope is available only by test injection when the sandbox adapter is absent. |

Non-auth application mutations require `Idempotency-Key` (8–128 allowed characters). PostgreSQL locks the org/actor/action/branch/key scope, compares a canonical validated payload hash, and commits data, receipt, audit and applicable outbox changes atomically. Reauthorization precedes replay. Cashfree webhook replay instead uses signed payment ID and state, merchant scope and raw digest. HTTP errors are sanitized `{code,message,request_id}` with `X-Request-ID` and `Cache-Control: no-store`. JSON posts are bounded to 16 KiB. No provider HTTP runs in a transaction. Worker primitives use a separate role, short leases, fencing, exponential retry and dead letters. There is no delivery daemon. `ACCEPTED` is not `DELIVERED`.

**Do not deploy as-is.** Booking alone is pending against an expiring hold. Only verified sandbox capture can convert a local test hold to booked capacity. Production settlement, refund delivery and cleanup remain outstanding. Test prices are not publishable, and tax approval is false. Real approvers, PATHLAB reconciliation, environment/role review, live issuer validation, trusted proxy and rate-limit design, queue synchronization, provider adapters and rollback rehearsal remain mandatory. The explicit 503 boundaries in `app/api/main.py` are not implementations. Most preview screens still render synthetic data; see [the tracker](08_TRACKER.md).


## Session integration and staging prerequisites

`PRECURE_LOCAL_API=1` does **not** enable Google. `local_app` also requires explicit server-only `PRECURE_LOCAL_PROVIDER_TESTS=1`, `PRECURE_GOOGLE_OIDC=1`, `PRECURE_GOOGLE_CLIENT_ID`, `PRECURE_GOOGLE_CLIENT_SECRET`, and an HTTPS `PRECURE_GOOGLE_REDIRECT_URI` ending at `/api/v1/auth/google/callback` (or `/local-api/api/v1/auth/google/callback` via a proxy). Never use `VITE_` for secrets. A configured adapter can make real outbound requests; keep it off until approved. The readiness endpoint indicates configuration, not successful provider verification. Tests inject an in-memory HTTP transport, not a runtime bypass. There is no token, subject, preview-role or phone login override.

- Register the exact same-origin callback and review TLS, allowed hosts, proxy scheme handling, query/cookie log redaction, retention of expired flow hashes and rate limiting **before** staging. A plain HTTP loopback test with intercepted authorization is not proof of this setup. The browser rejects cross-origin identity APIs. Auth POSTs use JSON, a unique `Idempotency-Key` and exact `Origin`. Callback consumes the state hash before exchanging the code outside any DB transaction. Repeated keys conflict or an already-invalid token is rejected. Start again after a failed exchange.
- Only existing `account_identities` links for provider `google` and the verified token subject are accepted. No auto-link by email. An active, verified clinic account with a recognized active branch membership is required; no inferred organization-wide grants. Review provisioning, support access, onboarding and account recovery separately. No external OAuth refresh tokens are saved.
- The opaque 256-bit `precure_session` is Secure, HttpOnly, host-only, SameSite=Strict. The DB stores its SHA-256 digest. S3 replaces direct API reads of `active_sessions` with narrowly granted functions. An authenticated business transaction checks and locks the device before setting the transaction-local RLS claim. Successful activity or explicit renewal updates idle time; inspection never does. Two-device cap, 30 days idle, and an additional 90-day absolute ceiling from initial sign-in (local safeguard, subject to policy review). Rotation changes the digest in place; logout invalidates the row and expires the cookie. This is not global provider sign-out.
- In connected mode use `/login` to sign in, reopen the portal, renew or sign out. Protected routes and checkout require fresh server memberships; route change, focus, periodic checks, expiry and API 401 handling do not replace per-request backend enforcement. Role simulation is for disconnected development/test only. A production build without an API fails closed. Workspace contents are still largely synthetic. Other release gates are in [S3](tracking/S3.md).


## S4 — public catalogue and consultation availability

The API reads the existing v1.1 schema **after** the additive `s2_runtime` → `s3_auth` → `s4_catalogue` revisions. S4 inserts no data and does not infer approval from a flyer, an old `published` flag or the baseline `VERIFIED` default. Run against the disposable fixture only. Existing sites will have **no visible branches or services** until reviewed. Do not run a blanket approval update.

| Read | Response and restrictions |
|---|---|
| `GET /api/v1/branches` | Approved active clinic slugs with locality and 30-minute capacity interval; no address, contact, practitioner details or credentials. |
| `GET /api/v1/branches/{slug}/catalogue` | Service code, branch slug (`branch_id`), title, stream, price in integer paise or null, package/outsourcing flags, glucose protocol and consultation eligibility. No booking promise. |
| `GET /api/v1/branches/{slug}/availability` | Up to 100 open future windows ordered by start, service and resource. Optional single `service_code` of 1–64 ASCII letters, digits, hyphens or underscores. Returns `slot_id`, `branch_id`, `resource_code`, `service_code`, `start_at`, `end_at`, `remaining_capacity`, `version`. No patient data. |

Invalid slugs, unknown parameters, duplicate filters and malformed codes return 422. A well-formed but unavailable branch returns 404. A branch with no visible services, or an unknown/hidden service filter, returns an empty list. These reads are `no-store`; no Redis connection or invalidation claim. Re-fetching sees committed changes, not a live push to an already rendered page.

Before any approved import, the clinic and DB owners must reconcile PATHLAB IDs, review branch details and entity, verify practitioners, confirm service titles, protocols (`FASTING`, `RANDOM` or explicitly `NOT_APPLICABLE`), price and availability at each location, and approve the exact resource mappings. `catalogue_branches` requires `public_details_verified`. `catalogue_offerings` also requires active service and mapping, `published`, `availability_confirmed`, `price_confirmed`, and a matching `approved_price_paise` per branch. Two explicitly reviewed nulls mean **Contact for Pricing**, not zero. This baseline has one service price, not independent branch price overrides. Branch detail edits reset branch review; changing service identity/details or reassigning a mapping clears publication. A price mismatch suppresses the item. API roles cannot grant themselves approval. There is no operator approval UI or approved real dataset here.

Production and API-connected public routes read the API, not `CENTRAL_CATALOGUE_ITEMS`. Missing or invalid data does not enable preview. Only priced, in-house consultations offer slot selection; lab, package, outsourced and contact-price entries direct users to enquiries. A saved selection identifies a request, never authority. The logged-in checkout (self or current branch grant) re-reads the offering, requests a server hold and checks its price; PostgreSQL checks the resource and capacity. Live payments, native lab integration, real publication and cache invalidation remain outside this evidence. See [S4](tracking/S4.md).


## S5 / S16 — Cashfree sandbox contract

**Default off.** Use `npm run test:backend` without any provider credentials. Only for a separately approved test with synthetic accounts, an isolated `precure_local` database and a test merchant, the loopback `local_app` factory accepts these additional settings:

| Variable | Requirement |
|---|---|
| `PRECURE_LOCAL_PROVIDER_TESTS` | Exactly `1` after explicit approval for isolated provider testing. Without this server-only opt-in `local_app` does not load Cashfree or Google, even with adapter settings present. Not a release approval. |
| `PRECURE_CASHFREE_ENABLED` / `CASHFREE_ENV` | Exactly `1` and `sandbox`. No production mode, live URL, arbitrary provider base or browser-selected environment. |
| `CASHFREE_SANDBOX_CLIENT_ID` / `CASHFREE_SANDBOX_CLIENT_SECRET` | Server-only sandbox merchant credentials. The PG secret is also the HMAC verification key. Missing or malformed settings disable this adapter. Do not use the target-production variables or add secrets to Vite. |
| `CASHFREE_SANDBOX_TEST_PHONE` | Approved ten-digit synthetic test number only. The provider receives this and an opaque customer ID, not a patient contact, clinical details or a name. |
| `VITE_CASHFREE_SANDBOX` | Optional `1` for **local development** at `localhost` or `127.0.0.1`, with `/local-api` configured as above. Independent of the production feature flag. Never use real instruments. |

**Isolation is mandatory.** Sandbox success changes test appointments and capacity. Never mix test and real data. Production builds omit the SDK loader. The dev button imports the pinned loader only after a user action and a matched sandbox session. Its remote script runs in the browser; review origin isolation, CSP, privacy and provider terms before external testing. No active credential, TLS endpoint or public tunnel is supplied. The dev proxy is not a webhook deployment. Removing the flags and restarting disables new requests and callbacks, not existing provider orders. Reconcile outstanding test references before shutdown or merchant rotation.

1. A reservation returns a `PG` reference. Use the same-origin authenticated POST endpoints with `Content-Type: application/json` and one `Idempotency-Key` per operation. The server checks ownership, branch, approved slot, hold and price. INR 30% (integer half-up) or 100% only, minimum order 100 paise. Busy-slot, cash, laboratory and refund requests do not use this path.
2. Store one sandbox intent for that appointment, with merchant binding and durable UUID. Use that UUID as the provider idempotency key, the reference as order ID, and the hold deadline as expiry. No DB transaction spans provider HTTP. A timeout can leave `INITIATING`; it is not a failed charge. Sync the same reference, never create a replacement booking on an ambiguous result. After initialization, retries fetch the existing order. Session IDs are not stored in the database or browser storage.
3. On `POST .../sync`, a provider order marked `PAID` requires one matching successful, captured payment. A checkout return alone never authorizes confirmation. The webhook requires single `x-webhook-timestamp` (13-digit milliseconds, ±5 minutes) and `x-webhook-signature` (base64 HMAC-SHA256 of timestamp followed by exact body). Accept payment success, failed or user-dropped events only. Verify reference, INR, exact decimal amounts and matching event/status. Do not log raw bodies or headers. A changed replay conflicts; identical deliveries are acknowledged without repeating effects.
4. A valid capture locks the attempt, appointment, hold and slot. It records one `sandbox_captures` entry plus an audit and outbox event. Only an eligible active reservation becomes `CONFIRMED`; late or unsafe capture produces `REFUND_REQUIRED` without adding capacity usage. This is **not** a refund, invoice or production accounting entry. Duplicate or conflicting payment IDs require investigation. No refund worker, scheduled polling or automatic disbursement is enabled.

### S16 · payment evidence and recovery

- The reservation code in `app/services/booking.py` is unchanged: it validates the selection and hold, then returns `PENDING_PAYMENT`. Neither the browser nor the booking endpoint takes a charge. The connected client sends the same `X-Workspace-Session` through checkout, explicit sync and local status reads. A stale tab cannot use a replacement session. The checkout SDK result alone never changes a booking.
- `POST /payments/attempts` accepts only `paymentReference`. The application key binds the validated reference to the actor, branch and operation. The provider key is the durable attempt UUID, not a browser value. A provider 409 on create triggers a GET of the requested ID, not another order or a provider-supplied redirect. A timeout, malformed response, wrong content type, or body larger than 512 KiB leaves the intent available for recovery. Do not assume failure or create a second reservation. Use the same reference and `POST /payments/{ref}/sync` with `{}`.
- `GET /payments/{ref}/reconcile` is a scoped **local read**, not provider sync. Historical state stays readable with credentials absent. A different configured merchant cannot claim an existing sandbox attempt. After remote evidence is applied, return the current stored status and booking state; only a retryable order on a pending hold may expose a session. Failed and user-dropped payment attempts do not close an active order. Expired/terminated orders cannot be reopened; a subsequent verified capture goes to refund review.
- Payment webhook delivery: verify the singleton, fresh millisecond timestamp and canonical base64 signature against the exact bytes before JSON decoding. Reject duplicate JSON fields and inconsistent references, INR amounts, currencies, event states and capture markers. Signed `SUCCESS` with explicit `is_captured: true` is capture evidence. If the field is **absent**, require a separate `PAID` order lookup and exactly one matching successful, captured payment (including the signed payment ID). A false or ambiguous marker is not proof. Provider HTTP runs outside database transactions. On lookup failure do not acknowledge a new success; replay or sync the original order. The inbox stores the body digest and state, not the raw message. Identical committed deliveries are acknowledged even during provider downtime; a changed payload under the same identity conflicts. The database transaction still arbitrates racing sync and callback writes.
- The TypeScript signature helper is a synthetic regression utility with legacy whole-second support. The FastAPI receiver alone is authoritative and accepts only 13-digit milliseconds. Do not put signing secrets in the browser. See [S16 evidence](tracking/S16.md) for the exact scope of these tests.

The contract targets Cashfree PG API `2026-01-01`, fixed sandbox orders and payments endpoints. Local validation used the published `cashfree-pg@6.0.6` SDK contract and `@cashfreepayments/cashfree-js@1.0.7` loader, not provider connectivity. Confirm merchant account settings, automatic capture policy, amount/expiry limits, webhook version, delivery retries, cancellation and settlement in an approved sandbox before any release decision. [S5 evidence](tracking/S5.md).

## S6 — Appointment refunds and recovery

These endpoints are **off by default**. Use only synthetic local bookings and the disposable S6 migration. Do not supply real payment or payout data. Tests configure the adapter in memory with intercepted HTTP; no external setup is needed.

- `PRECURE_LOCAL_REFUNDS=1` enables local decisions. This is sufficient to persist a request, not to send it. Only the dedicated `precure_worker` in `precure_local` may call the due-choice function via `app.workers.recovery.tick(db)`. One transaction handles at most one due choice; a caller must schedule it. No provider I/O in this worker.
- Submission, sync and refund callbacks additionally require `PRECURE_CASHFREE_REFUND_SANDBOX=1` **and** the S5 sandbox configuration above. Do not enable network access without merchant approval. There is no production adapter, unattended refund submission or cash payout. Disable the flags and restart to stop new operations; preserve unresolved records for reconciliation, not blind retries.

All commands below use authenticated same-origin JSON `POST /api/v1` plus the indicated path, one `Idempotency-Key` (8–128 letters, digits, dot, colon, underscore or hyphen) and **`intentConfirmed: true`**. Supply integer paise, not rupees. No client role, price override, arbitrary reason text or extra fields. Recheck authorization before replay. Same actor, branch, command and key with changed content conflicts. Decision replays return the original receipt, not the current provider state. Billing reads remain scoped.

| Path | Additional JSON and scope |
|---|---|
| `/appointments/{id}/cancel` | Primary patient: `amountPaise` equals actual paid at least five hours ahead. Inside five hours require `amountPaise: 0` and `acceptZeroRefund: true`. No past, unconfirmed, completed or queued visits. |
| `/staff/practitioners/unavailable` | Branch staff/admin: `appointmentId`. Single eligible future visit only; block a slot with other bookings or active holds for manual review. Reserve the existing capacity and persist a five-hour deadline. |
| `/appointments/{id}/reschedule` | Primary patient: `targetSlotId` before deadline. Same service and branch, published eligible resource, future capacity. Free swap competes with refund under one appointment lock. |
| `/payments/refunds` | `appointmentId`, `amountPaise`, `action`. Primary patient: `FULL_REFUND` for an open unavailability choice. Branch admin: `PARTIAL` (cancels outside the late window), `REMAINDER` (exact residual after successful partial), `LATE_EXCEPTION` (full, inside cutoff), `LATE_CAPTURE` (S5 captured but unbooked payment). Partial and exception require `reason`: `CLINIC_ERROR`, `APPROVED_EXCEPTION` or `FEE_ADJUSTMENT`. |
| `/payments/refunds/{ref}/submit` or `/sync` | Branch admin: `appointmentId`, `amountPaise` matching the reserved refund. Submit records approval and `SUBMITTING` before sandbox POST; subsequent submits and sync use GET only. An uncertain result or missing provider record needs reconciliation, never a new POST by default. |

`INITIATED` means local request only. `AWAITING_PAYOUT_DETAILS` holds cash for manual verification. Neither credits the journal. Sandbox `PENDING` and `ONHOLD` leave funds unresolved; `FAILED` or `CANCELLED` map to `REFUND_FAILED_RECONCILE`. Only a matching `SUCCESS` posts once. A later failure cannot undo success. `REFUND_STATUS_WEBHOOK` uses the S5 signed inbox, not a session command. Identity, merchant, capture, refund, order, amount, currency and duplicate-body checks apply. No settlement or credit note is inferred. [Audit and limits](tracking/S6.md).

## S7 — Local POS, invoices and ledger

**No legal invoice or external settlement.** The API requires both the loopback setup above and `PRECURE_LOCAL_POS=1` (default off). Disable the flag and restart to stop new POS activity. S7 has no accounting, tax, UPI, Cashfree or document-storage client. Do not use real tax rules, patient data or payment credentials. The migration creates no grants to individual operators, rates, receipt evidence or example transactions. The tests supply temporary synthetic records.

| Route after `/api/v1` | Contract |
|---|---|
| `POST /pos/settle` | Same-origin session, JSON, one `Idempotency-Key`, exact settlement fields below. An authorized branch desk/admin membership must have `pos_permissions`; positive cash requires `authorize_cash`. Returns the local JSON invoice. |
| `GET /invoices/{invoiceId}` | Authorized POS operator at the issuing branch or the primary patient account with branch membership. Snapshot only; no account or payment identifiers. |
| `GET /invoices/{invoiceId}/ledger` | POS operator at the issuing branch only. Adds fixed debit and credit allocations and `differencePaise`. No general journal editing API. |
| `GET /branches/{slug}/pos/reconciliation?businessDate=YYYY-MM-DD` | Branch admin/super-admin with explicit POS permission. One Asia/Kolkata business day, separate consultation and diagnostic aggregates, integer paise, no patient rows. `tender_difference` and `credit_difference` compare each side to invoice gross. Not bank matching or a register close. |

The settlement command accepts exactly one source. Use `branchId` (public slug), `sourceType` (`CONSULTATION` or `DIAGNOSTIC`), `sourceId` (UUID), `totalPaise`, `taxPaise`, `cashPaise`, optional `upiReceiptId` (UUID) and `intentConfirmed: true`. Amounts are JSON integers within the safe-integer range. `totalPaise` and `taxPaise` are confirmation values, **not** trusted inputs for pricing. A preview basket of item IDs and a claimed online amount cannot issue an invoice.

- Completed consultations require a confirmed matching hold. Eligible sandbox advances require a matching successful S5 capture. Diagnostic orders must be released, unpaid, offline and single-panel. Scope, status, service, reviewed catalogue price and source amount must match. Existing invoices, refunds, unknown payments or unverifiable allocations conflict. Do not infer that a clinical record is paid from a status change.
- A branch/service `pos_tax_rules` row must explicitly record approval, review UUID and basis points (0–2800, including an explicitly reviewed zero). No blanket or fallback rate. Local convention only: tax-inclusive gross, `round_half_up(gross × basisPoints / (10000 + basisPoints))`. Recheck the convention with Finance before any rollout. Rate changes reset approval. Line description, service code, tax review, rate, tax and amounts are frozen at issue.
- Cash plus verified local UPI receipt plus matched advance must equal gross. An imported synthetic UPI receipt must match branch, stream and source. No client-supplied payment status. Journal debits are cash, UPI clearing and advance applied; credits are revenue and tax payable. The compound entry, invoice number, invoice, replay receipt, audit and outbox write commit together. `LOCAL-C-` and `LOCAL-D-` use independent per-branch counters and are **not** approved statutory series.
- Missing feature → 503; unauthorized session → 401; denied operation → 403; hidden document → 404; stale quote, unresolved evidence or duplicate source with a new key → 409; invalid command → 422. Exact replay returns the original invoice after authorization. All successful document and reconciliation reads are audited. Corrections must not edit posted rows. Credit notes and register closing still return 503.

[Verification and remaining work](tracking/S7.md). The admin preview, PDF and CSV display are not evidence of integration with these endpoints.

## S8 — Clinical and laboratory contracts

**Isolated local tests only.** Defaults off. Use synthetic data, the local API setup above, migrations through S9 and `PRECURE_LOCAL_CLINICAL=1` for commands. Restart with the flag unset to stop new commands. No practitioner assignments, consents, reports or adapters are provisioned by the migration. Do not enable against a live database. No production report URL, storage credential or PATHLAB endpoint can be set through this switch.

All POSTs under `/api/v1` require a current authenticated session, same-origin JSON, one valid `Idempotency-Key` and `intentConfirmed: true`. IDs are UUIDs. Unexpected fields, including client-supplied identity, role, result URL, file key or payment status, are rejected. Branch, actor and resource come from the session and stored records. The API rechecks current privileges before replay. Receipts describe the original mutation, not current consent, lab or provider state.

| Route | Command and authorization |
|---|---|
| `POST /clinical/encounters` | `appointmentId`, `kind`, `content`, `panelCodes`. Verified assigned practitioner with branch DOCTOR membership and SIGN capability. `CONSULTATION` requires a doctor. `DIET_PLAN` permits a doctor or dietitian, no panels. Visit must be IN_CONSULT or COMPLETED. Amendments also require `previousEncounterId` pointing to the latest version and `amendmentReason`; same author and kind. `SIGNED_LOCAL` is an authenticated local attestation, not a legal digital signature. |
| `POST /clinical/lab-choice` | Primary patient only: `appointmentId`, `encounterId`, `panelCodes`, `acceptInternal` and integer `totalPaise`. Accept a positive quote or decline with zero. Match the latest signed consultation panel set. May change before order creation. An external choice does not create an order. Family report access does not authorize this choice. |
| `POST /branches/{slug}/diagnostic-orders` | Assigned signing doctor: `appointmentId`, `encounterId`, `panelCodes`, `slotId`. Only `vaishali-nagar-centre`. Require active consent on the latest version within 24 hours (local test limit), active patient membership, exact reviewed quote and a future 30-minute window with verified lab capacity. One order per visit, 1–12 distinct mapped, priced, published, in-house panels. No payment attempt. |
| `POST /lab/orders/{orderId}/{stage}` | `currentStage`, `targetStage`, `barcode` (8–64 uppercase letters, digits or hyphens). Path stage is the lowercase target. `ORDERED → BARCODE_COLLECTED → PROCESSING → VERIFIED → RELEASED`. Collection and processing require explicit COLLECT assignment; verification and release require VERIFY and a doctor/admin/super-admin membership for the branch, plus the same 64-character lowercase hexadecimal `reportSha256`. The digest is synthetic metadata, not a report upload or clinical verification. |
| `GET /reports/{sampleId}/download` | Check the authenticated patient's current branch membership, self or active family grant via RLS, and both release states before evaluating signing availability. Unauthorized or unreleased samples do not reach the signer. A visible release with no configured adapter returns 503. No fallback to local files, public URLs or legacy keys. |

`app/services/clinical_adapters.py` has **test injection only**. The signer contract receives a sample ID, release revision, actor and deadline; a test must explicitly inject a signer and enable `report_sandbox`. The service checks the session, ownership/grant and release again after signing. Only an opaque test token with a future expiry at most 120 seconds away can produce a `reports.invalid` response. It cannot retrieve a PDF. The PATHLAB outbox hook requires an explicit baseline-review gate, injected adapter and current dedicated worker lease. It forwards only the local order ID, stage and stable event key. No dispatch daemon, file access or live adapter is installed. Never treat local `RELEASED` as evidence of provider acceptance, patient delivery or a usable report.

The synthetic UI does not supply the authenticated command sequence, barcode or report binding. Connect real screens only after credential, consent, legacy mapping, privacy and storage review. [S8 audit and evidence](tracking/S8.md).

## S9 — Referral review, order status and release safeguards

Both reads below require `PRECURE_LOCAL_CLINICAL=1`, an authenticated session and current authorization. They return 503 when disabled, 401 for a missing session and 404 for unavailable or hidden records. Successful reads write an audit event without the response payload. Responses are not cacheable.

| Route | Scope and result |
|---|---|
| `GET /api/v1/clinical/appointments/{appointmentId}/lab-choice` | Primary patient at the visit branch only. Before order creation, retrieve the latest consultation's encounter ID, version, panel codes, reviewed total in paise and decision state. No prior versions, clinician notes or partial pricing. `RECONFIRM` means the accepted quote has changed or the local 24-hour window expired. A quote is not a reservation. Use the S8 choice command for acceptance or withdrawal. |
| `GET /api/v1/lab/orders/{orderId}` | Primary patient, currently assigned ordering clinician, or explicitly authorized collection/verification operator. Return the order ID and current stage only when the persisted order/sample states agree. `reportId` is null except for the primary patient on a release with a revision. It is a sample identifier, never a file path or permission to download. Family report grants do not authorize these two reads. |

At release the database rechecks the original verifier's active account, branch role and resource assignment, even when another authorized person submits the release. Only an eligible local verification-to-release transition creates a revision UUID. There is no backfill of historic reports. Changes to the digest, object key, verifier or sample binding invalidate that revision. The signer must return the same revision; the server rechecks it and current visibility before returning the non-resolving test URL. This does **not** verify actual file contents or enable storage access.

The gated PATHLAB outbox hook checks all earlier stage acknowledgements for the same order. A blocked stage returns false without calling the adapter; existing retry/dead-letter rules apply. No live consumer is configured. [S9 evidence and limits](tracking/S9.md).

## S10 — Notification dry runs

**No real messages.** The default is disabled. Only `PRECURE_NOTIFICATION_MODE=dry-run` activates the local commands and worker, in addition to the API and database prerequisites above. Unset, `live`, `sandbox` and unknown values fail closed. No Brevo credential is read, no external client is installed and the adapter contract does not carry phone numbers, addresses, medical details, message bodies or links. To stop, unset the mode and restart the local API and worker. Do not use patient data or production keys.

Both POSTs under `/api/v1` require a current session, same-origin JSON, one `Idempotency-Key`, `intentConfirmed: true`, `branchId` (branch slug) and `channel` (`EMAIL`, `WHATSAPP` or `SMS`). Duplicate JSON fields, unknown fields and caller-supplied recipients, templates outside the allowlist, roles or approvals are rejected. The HTTP service never invokes a provider.

| Path | Additional fields and rules |
|---|---|
| `/notifications/preferences` | `purpose` (`APPOINTMENT`, `RECALL` or separate `MARKETING`) and a strict boolean `optedIn`. Applies only to the signed-in patient's own membership at that branch. No staff or family proxy. Preference changes rotate the revision and record an audit event. An old opt-in receipt cannot reactivate revoked consent. |
| `/notifications/send` | `appointmentId` (UUID) and `template` from the table below. Explicit branch staff/admin membership. Checks the visit, primary account, current purpose/channel opt-in and matching template approval. Returns a local `QUEUED` receipt, not delivery. A new key cannot duplicate an intent for the same appointment, slot start, channel and template. |

No templates, approvals or opt-ins are seeded by S10. The isolated tests create temporary `notification_templates` rows for each branch, channel and exact template code. Both review flags must be true for the simulation. Edits rotate the version and changing the definition resets approval. These are synthetic test identifiers, not published provider templates. Inquiry contact permission, booking consent, marketing consent and feedback are not interchangeable. Bulk campaigns, marketing messages and arbitrary text remain unsupported.

| Template | Local eligibility and schedule |
|---|---|
| `CONFIRMATION` | A confirmed future visit, eligible immediately. |
| `REMINDER_60` | A confirmed future visit; not before 60 minutes prior. |
| `QUEUE_30` | A confirmed or checked-in future visit, corresponding waiting/checked-in queue entry for that practitioner and Kolkata business day; not before 30 minutes prior. |
| `DELAY` | Trusted matching visit/slot signal, actual minutes strictly above a reviewed threshold and still in the notification window. |
| `RECALL_30D` | Separate recall opt-in, completed visit, assigned credentialed clinician sign-off in trusted fixture data, no newer active visit. Local test window: day 30 to before day 31 from visit start. This timing is not approved for production. |

`app.workers.notifications.tick(db)` processes at most one due notification using an idle `precure_worker` connection in `precure_local`. No daemon or automatic appointment scheduling is started. Generic `outbox.claim` excludes notifications. The worker uses a 30-second lease, stable event key and five **total** attempts. Transient failures back off 2, 4, 8 and 16 seconds; malformed events, permanent rejection and exhaustion produce `FAILED` plus a fixed dead-letter reason. Invalidated eligibility produces `SUPPRESSED` instead of dispatch. The default dry-run sink checks eligibility again and commits a unique simulation receipt separately from the worker acknowledgement. A reclaimed job with this receipt is finalized without another simulated submission. `DRY_RUN_ACCEPTED` is neither provider acceptance nor delivery. No automatic fallback channel or dead-letter resend.

[Evidence and approval requirements](tracking/S10.md). Real templates, destinations, opt-out mechanisms, signed callbacks and external delivery require separate approved implementation and verification.


## S11 — Synthetic agent host

The [agent contract](MCP_GATEWAY.md) lists three internal route templates under `/api/v1/agents`. These are unavailable in normal local startup. Only an explicitly injected, authenticated `local-test` fixture connects the Node adapter to FastAPI. Run `PYTEST_ADDOPTS='-k test_agents' npm run test:backend` to reproduce. No extra environment variables or external credentials are needed. The host session and approval material must never come from model arguments. Synthetic voice text exercises the same gateway, not an audio provider. `/api/v1/mcp` remains disabled. See [S11 evidence](tracking/S11.md).

## S13 — connected workspace

Use the disposable fixture, not a legacy database. Alembic `s13_workspace` is forward-only. The authenticated Vite tests in [test_zconnected.py](../tests/backend/test_zconnected.py) are reproducible examples. The development preview without a backend is still a simulator. In connected mode, protected screens use the API or show an access, unavailable or disabled state, never example records.

Under `/api/v1/branches/{slug}`, GET `workspace/{area}` returns `branch`, `area`, `items`, and local feature booleans `refunds`, `clinical`, `reminders` (also `cashier` and `corporate` on finance views). These flags are not grants. Current session and branch membership are required. The connected workspace sends `X-Workspace-Session` from `/auth/session` to detect cookie changes; the non-secret reference never authenticates a request. Lists are bounded worklists, not archive searches. Queue and display polls inspect the session without extending it. Non-queue reads are audited.

| Areas | Scope |
|---|---|
| `visits`, `reports` | Primary patient only. Nearest 100 visits or up to 100 clinical orders. No private object address. |
| `bookings` | Staff or branch admins. Cancellation requires an explicit `desk_permissions` membership grant. Patient unavailability choices remain patient-only. |
| `queue`, `display` | Staff/admin, current India business day. Display returns token, practitioner and state only. |
| `doctor`, `windows`, `lab` | Clinical gate. Doctor work uses assigned resources; collection windows show up to 50 available lab slots, with final validation on order. Lab actions require current capability. |
| `pos`, `invoices` | POS gate and branch grant. Up to 100 candidate sources or issued local invoices. Cash requires separate authorization. |
| `team`, `clients`, `reviews`, `ratings` | Branch admins. Up to 200 non-patient memberships, 500 pseudonymous clients or 100 consenting pending reviews. Average and count cover only approved consenting reviews. VIP is an imported branch attribute, not marketing consent. |

POST commands under the same branch prefix require `Idempotency-Key`. `queue/admit` takes `appointmentId` and assigns the booked resource, not an arbitrary replacement. `queue/call-next` takes `appointmentId`, `practitionerId`, `version` and `fromState`; the server locks and rechecks the next eligible token. `reviews/{review_id}/moderation` takes `decision` (`APPROVED` or `REJECTED`) and `reason` (`REVIEWED` for approval, `PRIVACY` or `ABUSE` for rejection). On stale state, refresh before deciding again. See [S13 evidence and exclusions](tracking/S13.md).


## S14 — stream, worker and private download contracts

- `GET /api/v1/branches/{slug}/queue/stream` uses the current same-origin staff/admin cookie, not an identity query parameter. `resync` tells a subscriber to fetch a complete authorized worklist after LISTEN is active. `queue` means a committed change; the payload is `{}`, never patient data. Clients serialize and coalesce reads, close listeners on hide or unmount, reconnect with backoff and retain 15-second polling. Reconnection recovers current state, not a history of intermediate transitions. No Last-Event-ID log is promised. The endpoint is on by default in the enabled local API; `PRECURE_QUEUE_STREAM=0` returns 503. This local transport is separate from external integration flags.
- Reports remain off unless explicitly configured. For **local synthetic data only**, set `PRECURE_LOCAL_CLINICAL=1`, `PRECURE_REPORT_STORE=local-encrypted`, an absolute private `PRECURE_REPORT_DIRECTORY` outside the app (0700), and separate server-only `PRECURE_REPORT_ENCRYPTION_KEY` and `PRECURE_REPORT_HMAC_KEY` values (each 32 random bytes encoded as 64 hex characters). Never save keys to this checkout. The adapter's trusted `Vault.put(report, revision, pdf)` imports an already-authorized document, maximum 10 MB. A release hash alone never creates a file. No browser upload or cloud configuration is enabled. An injected `PrivateBucket` supports S3-style conditional create and bounded reads; the fixture uses only a fake client.
- `GET /api/v1/reports/{report_id}/download` checks the released sample, order, consent, actor and clinical scope. The vault returns a relative `signed_url` and expiry. The patient UI consumes it on the same origin with the active session. Redemption rechecks the actor and release, verifies HMAC, AES-GCM and the released SHA-256, then commits a unique nonce digest with the audit. Expiry is 90 seconds. If delivery fails after redemption, request a new grant. A different user cannot use the link. Only current authorized patient/family access or a still-assigned signer of the linked approved encounter is permitted. A lab or admin role alone does not grant access. The older non-resolving signer double remains isolated to existing tests.
- Reconciliation is an on-demand Python worker boundary, not an HTTP dispatch endpoint. See the [operator runbook](RELEASE_RUNBOOK.md) for lease, retry, migration and recovery instructions and [S14](tracking/S14.md) for measured evidence.


## S15 · local business commands

Run [the gates](TESTING.md) on disposable synthetic data only. Local `s15_business` follows `s14_legacy`. This is **not** an Internet-facing auth or payments service. The current [file manifest, scope and test results](tracking/S15.md) distinguish the local and provider layers. Paths below are relative to `/api/v1`. POSTs use JSON, one `Idempotency-Key`, same-origin cookies and a current role. New commands reject extra fields. Session and OTP POSTs require the exact Origin. Send `X-Workspace-Session` from session inspection on workspace reads and mutations. It detects stale tabs, not authorization. Never log OTPs, pairing codes, QR contents, credentials, medical data or redemption URLs.

### Patient identity and delegation

- `PRECURE_OTP_MODE=sandbox` is an explicit **test-only** switch. At `/login`, use a ten-digit synthetic number starting `000`. `POST /auth/otp/start` accepts `branchId` and `phone`; response: opaque `challenge`, `mode=sandbox`, `expiresIn=300`. The sandbox simulator accepts the fixed test code shown in the form. No generated SMS or externally verified contact is claimed. Real phone numbers and existing staff identities cannot be enrolled this way.
- `POST /auth/register` accepts `challenge`, `code`, `name` for new registrations. `POST /auth/otp/verify` accepts only `challenge`, `code` for a previously registered sandbox patient at this branch. The branch and phone are bound at initiation. One active challenge per number; 30-second cooldown, three starts or five failed guesses per 15-minute window, five guesses per challenge, plus peer limits. Expiry, replay and lockouts fail closed. Attempts commit even on authentication failure. New enrollment provisions the account, branch patient membership, identity, patient and capped HttpOnly session atomically. Keys are one-use, not cached session material. Only use this deterministic mode on an isolated disposable database.
- `GET /auth/profile` returns the account display name and active session count. `POST` with `name` and/or `forget: true` updates the display name and/or revokes other devices. This does not edit a legal patient record. Renew/logout remain separate.
- In **Family access & dependent visits** on `/patient`, a guardian creates an invitation (`POST /branches/{slug}/family/invite`, `{}`). Give it privately to the consenting patient. The patient submits `grant` with `code` and `consent: BOOK_CHECKIN_REPORTS_90_DAYS`. Single-use invitation, ten-minute lifetime, both accounts verified and eligible at the same branch. Either participant may `revoke` with link `id`. The pairing code is a private capability; there is no phone/record lookup or claim of legal guardianship. No unattended enrollment of a minor. Directory in `GET /branches/{slug}/family` includes active links, up to 100 dependent appointments, queue status and authorized released reports only when local storage is enabled. This is separate from primary-only visits and clinical choice. No transitive delegation or new global grant.
- Select the patient at `/checkout` **before** requesting a hold. Store an identifier, not a dependent name. Hold and reserve validate branch authorization again. Recovery, feedback and the patient's existing financial history are not delegated. For encrypted reports, both grant and redemption recheck access. Archived records without a local release revision remain excluded.
- `GET /branches/{slug}/pass/{visit}` issues a five-minute, branch-bound AES-GCM encrypted and HMAC-SHA256 signed QR for a confirmed India-day booking. `POST /branches/{slug}/queue/scan` takes `payload` from a keyboard scanner or pasted scanner text at a signed-in staff/admin desk (`/staff/queue`). Verify signature, expiry, current owner/grant, eligibility, resource and branch; admit or reuse a waiting entry and transition under a lane lock. Return `CHECKED_IN` and the unique lane token. A repeated key returns its original receipt while the pass is valid; another key cannot issue another token. Keys are local process memory; restart invalidates passes. Not a public camera, unattended kiosk or distributed key service.

### Cashier, documents and employers

Requires `PRECURE_LOCAL_POS=1`. All monetary inputs are **integer paise**. Server checks branch and `pos_permissions`; cash operations also require `authorize_cash`.

- `GET /branches/{slug}/pos/register`: current or latest own shift, or `{}`. `POST /pos/registers/open` with `branchId, amount` (float); `close` adds `shift` UUID and uses `amount` as actual count. Expected = opening float + cash from this cashier's posted sales. Variance = counted − expected. UPI, advances and noncash credit notes do not change it. Before first opt-in, existing standalone POS remains usable; after closing, reopen before posting more cash. Shift records and mutation audits commit with the operation.
- `GET /invoices/{invoice}/invoice.pdf` or `receipt.pdf`: authorized POS reader or primary patient, original local posting only, attachment rendered with ReportLab. Open the downloaded PDF to print. `GET /branches/{slug}/credits/{invoice}` lists adjustments. `POST /invoices/{invoice}/credit-note` takes `branchId, amount, reason`. Row serialization caps cumulative credits at gross. Revenue debit plus proportional tax debit equals payable credit, using cumulative half-up paise arithmetic. Notes do not modify the original ledger, issue refunds, or represent tax/legal approval. Original daily reconciliation remains gross.
- In `/admin/invoices`, branch admin with cash grant can `GET /branches/{slug}/employers` and `POST /employers/create` with `branchId,label,discount` (0–9900 basis points), `ceiling`. `link` takes `branchId,company,ref` from masked CRM. `invoice` takes `branchId,company,visits` (1–100 unique UUIDs). Only linked completed, unpaid cash consultation sources with matching confirmed hold and published tariff qualify. Each discounted line rounds half up. The server locks the account and visits and checks cumulative credit. An immutable consolidated bill excludes those sources from individual POS. Historical bills show original and negotiated amounts. No employer payment collection, limit replenishment, external accounting sync or statutory invoice.

### Marketing simulation

Only `PRECURE_NOTIFICATION_MODE=dry-run` allows these requests. Use the patient **Notification preferences** form to opt into `MARKETING` per channel. This has its own revision and storage, separate from `APPOINTMENT` and `RECALL`. Branch admins use `/admin/campaigns` to POST `/admin/campaigns/preview` then `/admin/campaigns/approve` with `branchId`, `segment: ALL | VIP`, `channel: SMS | EMAIL | WHATSAPP`. Only active verified branch patients with completed visits are candidates. The server checks consent independently at dispatch, never accepts patient lists or free text and returns counts only. The fixed local branch announcement writes `DRY_RUN` rows to `campaign_outbox`, distinct from delivery leases. No live transport, owner/provider approval or outbound message is implied.

## S15 · API consumer audit

This list covers application methods (not framework redirects). The inventory test compares it with the assembled FastAPI router. It checks method/path drift, **not** runtime semantics. Connected React uses `src/api/apiClient.ts` via `workspace/shared.tsx` for validated JSON reads and writes, with explicit binary, identity, checkout and stream exceptions. The remaining preview-only screens have synthetic command shapes, not API contracts: `App.tsx` routes around them when connected and the disconnected client refuses network writes. Admin settings, rules and architecture are intentionally not connected tools. No public provider approval interface is implied.

| Method and template | Consumer or boundary |
|---|---|
| `GET /api/v1/appointments/{appointment_id}/billing` | API read only; connected UI uses scoped workspace snapshots |
| `GET /api/v1/appointments/{appointment_id}` | API read only; connected UI uses scoped workspace snapshots |
| `GET /api/v1/auth/google/callback` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `GET /api/v1/auth/profile` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `GET /api/v1/auth/providers` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `GET /api/v1/auth/session` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `GET /api/v1/branches/{slug}/availability` | PublishedCatalogueScreen via publicCatalogue |
| `GET /api/v1/branches/{slug}/catalogue` | PublishedCatalogueScreen via publicCatalogue |
| `GET /api/v1/branches/{slug}/credits/{invoice}` | Business / Finance |
| `GET /api/v1/branches/{slug}/employers` | Business / Finance |
| `GET /api/v1/branches/{slug}/family` | Family / Visits / checkout |
| `GET /api/v1/branches/{slug}/pass/{visit}` | Family / Visits / checkout |
| `GET /api/v1/branches/{slug}/pos/reconciliation` | Finance |
| `GET /api/v1/branches/{slug}/pos/register` | Business / Finance |
| `GET /api/v1/branches/{slug}/queue/stream` | workspace/shared (snapshot or EventSource) |
| `GET /api/v1/branches/{slug}/queue/summary` | API read only; connected UI uses scoped workspace snapshots |
| `GET /api/v1/branches/{slug}/workspace/{area}` | workspace/shared (snapshot or EventSource) |
| `GET /api/v1/branches` | PublishedCatalogueScreen via publicCatalogue |
| `GET /api/v1/clinical/appointments/{appointment_id}/lab-choice` | Clinical / Family (binary redemption uses same-origin fetch) |
| `GET /api/v1/crm/patients` | Disabled; CRM uses masked workspace clients, not raw patients |
| `GET /api/v1/invoices/{invoice_id}/ledger` | Finance |
| `GET /api/v1/invoices/{invoice_id}` | Finance |
| `GET /api/v1/invoices/{invoice}/{kind}.pdf` | Business / Finance |
| `GET /api/v1/lab/orders/{order_id}` | Clinical / Family (binary redemption uses same-origin fetch) |
| `GET /api/v1/payments/{ref}/reconcile` | BookingFlowScreen via apiClient, appWorkflows or sandbox checkout |
| `GET /api/v1/reports/{report_id}/download` | Clinical / Family (binary redemption uses same-origin fetch) |
| `GET /api/v1/reports/{report_id}/private/{token}` | Clinical / Family (binary redemption uses same-origin fetch) |
| `POST /api/v1/admin/campaigns/{op}` | Business / Finance |
| `POST /api/v1/agents/resolve` | Internal agent contract only, disabled by default |
| `POST /api/v1/agents/session` | Internal agent contract only, disabled by default |
| `POST /api/v1/agents/tools/{tool_name}` | Internal agent contract only, disabled by default |
| `POST /api/v1/appointments/{appointment_id}/cancel` | Visits |
| `POST /api/v1/appointments/{appointment_id}/check-in` | Visits |
| `POST /api/v1/appointments/{appointment_id}/reschedule` | Visits |
| `POST /api/v1/auth/google/start` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `POST /api/v1/auth/logout` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `POST /api/v1/auth/otp/start` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `POST /api/v1/auth/otp/verify` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `POST /api/v1/auth/profile` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `POST /api/v1/auth/register` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `POST /api/v1/auth/session/refresh` | Account / SessionPanel / useSession via core/session (Google callback redirects) |
| `POST /api/v1/booking-holds` | BookingFlowScreen via apiClient, appWorkflows or sandbox checkout |
| `POST /api/v1/branches/{slug}/appointments` | BookingFlowScreen via apiClient, appWorkflows or sandbox checkout |
| `POST /api/v1/branches/{slug}/diagnostic-orders` | Clinical / Family (binary redemption uses same-origin fetch) |
| `POST /api/v1/branches/{slug}/family/{op}` | Family / Visits / checkout |
| `POST /api/v1/branches/{slug}/queue/admit` | Visits |
| `POST /api/v1/branches/{slug}/queue/call-next` | Visits |
| `POST /api/v1/branches/{slug}/queue/scan` | Family / Visits / checkout |
| `POST /api/v1/branches/{slug}/reviews/{review_id}/moderation` | Office |
| `POST /api/v1/clinical/encounters` | Clinical / Family (binary redemption uses same-origin fetch) |
| `POST /api/v1/clinical/lab-choice` | Clinical / Family (binary redemption uses same-origin fetch) |
| `POST /api/v1/employers/{op}` | Business / Finance |
| `POST /api/v1/invoices/{invoice}/credit-note` | Business / Finance |
| `POST /api/v1/lab/orders/{order_id}/{stage}` | Clinical / Family (binary redemption uses same-origin fetch) |
| `POST /api/v1/mcp` | Disabled; CRM uses masked workspace clients, not raw patients |
| `POST /api/v1/notifications/preferences` | Visits |
| `POST /api/v1/notifications/send` | Visits |
| `POST /api/v1/patient/feedback` | Visits |
| `POST /api/v1/payments/attempts` | BookingFlowScreen via apiClient, appWorkflows or sandbox checkout |
| `POST /api/v1/payments/cashfree/webhook-inbox` | Provider callback only, never a browser command |
| `POST /api/v1/payments/refunds/{ref}/submit` | Operator/provider sandbox integration only; no browser payout trigger |
| `POST /api/v1/payments/refunds/{ref}/sync` | Operator/provider sandbox integration only; no browser payout trigger |
| `POST /api/v1/payments/refunds` | Visits |
| `POST /api/v1/payments/{ref}/sync` | BookingFlowScreen via apiClient, appWorkflows or sandbox checkout |
| `POST /api/v1/pos/registers/{op}` | Business / Finance |
| `POST /api/v1/pos/settle` | Finance |
| `POST /api/v1/staff/practitioners/unavailable` | Visits |
| `POST /api/v1/staff/queue/{appointment_id}/transition` | Visits |
| `POST /api/v1/support/inquiries` | PublicHomeScreen.ClinicEnquiry |


### S17 operational changes (no route or schema changes)

- Leave `PRECURE_LOCAL_PROVIDER_TESTS` unset for ordinary local work. To stop an approved test, remove this switch and the individual adapter switches, restart and reconcile uncertain outcomes before another attempt. Tests inject isolated adapters; the flag is read by `local_app`, not an authorization check on direct Python construction. See the [gate procedures](RELEASE_RUNBOOK.md#staging-handoff).
- Consultation reference lookups do not write a new pending reservation. Only matching sandbox `SUCCESS` plus `CONFIRMED` clears the original unresolved draft. SDK completion never clears it. If the outcome is ambiguous or late, retain the reference and consult the desk. A duplicate provider payment ID during worker application rolls back the attempted posting and records a lease-checked mismatch; review rather than resubmit.
- `GET /branches/{slug}/family` checks the device without renewing idle time. Concurrent pairing-code creation serializes by branch and guardian; only the last committed outstanding invitation is usable. The scanner checks validity again after lane admission, inside the same transaction, so expiry during the wait rolls back admission.
