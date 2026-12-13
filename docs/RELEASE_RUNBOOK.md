# Security, load, recovery and release runbook

**Local verification is not deployment approval.** [Tracker](08_TRACKER.md) · [Outstanding gates](../tests/not-verified.json) · [Latest drill](tracking/S17.md) · [18 gate procedures](#staging-handoff). Never give these scripts a real backup, health record, hosted endpoint or credential. Use a separate, approved procedure for managed recovery.

## Local or CI operator

Use Linux x64 as an unprivileged user, Node 22.22.3 with npm 10, Python 3.11 and temporary disk space for three copies of the disposable PostgreSQL cluster. Start in the repository root with no `PYTEST_ADDOPTS` or provider settings. Never run suites concurrently in one checkout; they share output paths.

```sh
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-local.txt
npm run test:rollback # optional reversible synthetic import
npm run test:drill   # optional focused check, not full evidence
npm run verify:local # full check, also used by GitHub Actions
```

- **Focused:** selects release tests, one lab release and one POS sequence case. It writes partial backend XML. No filter or standalone suite can replace full verification.
- **Full:** runs TypeScript, production build, Ruff, `pip check`, whitespace checks, npm lockfile CycloneDX and Python package inventory, the complete backend suite with restore, then Node tests. `tests/backend/evidence.py` rejects filters, missing files, failed/skipped/empty tests, inconsistent totals, incomplete test-file inventories, wrong Node revision or gate list, and missing drill results. Any nonzero exit stops the run. Test-file coverage is not proof that every business requirement has a test.
- **Evidence:** inspect `test-results/local-evidence.json` for HEAD, dirty flag, UTC, counts, outstanding IDs and SHA-256 hashes. It binds `backend.xml`, `results.json`, `load.json`, `restore.json`, `npm.cdx.json` and `python-packages.json` for this run. Compare hashes before using a saved copy. Hashes are not signatures. A dirty run is not reproducible from HEAD alone. Results are ignored and overwritten on rerun. Record phase results separately. Do not add raw logs, cookies, transcripts, screenshots, DB files or private links to release artifacts.
- **CI:** the read-only [workflow](../.github/workflows/test.yml) pins action revisions, disables persisted checkout credentials and uploads seven named files on success for seven days. There is no deploy step. For a failure, review the failing stage, fix it and rerun; never reuse an earlier summary. Inventory and dependency consistency are not a security clearance.

## Interpreting the local checks

**HTTP workload.** Four worker threads, two sequential phases on the fixture's own loopback Uvicorn port. Phase 1 alternates 20 catalogue and 20 availability reads; phase 2 submits 16 authenticated holds with distinct synthetic actors, retry keys and slots. Validate response contents and 16 persisted holds. No payments, notifications or external traffic. A request exception, invalid response or data mismatch fails the test; no successful measurement is published for that workload. `load.json` reports nearest-rank p50/p95/p99 in milliseconds (per task including HTTP and validation, not thread-pool wait), requests per elapsed second and request counts. These are observations, not thresholds or a staging capacity test. The [proposed SLOs](TECHSPEC_STANDARDS.md) are not production results.

**Cold-copy drill.** After pytest succeeds and its clients exit, the runner reads the synthetic database through the disposable owner, checks populated business records and computes a stable digest over sorted row hashes from every public table. It verifies non-superuser, non-bypass API role behavior, active RLS on patients, appointments and diagnostic orders, and no patient/appointment visibility without claims. It stops the embedded PostgreSQL instance, checks for a stopped data directory, copies to backup and then to a distinct restore directory, verifying directory/file SHA-256 fingerprints at both boundaries. It starts the restored copy with the same binaries, repeats the database checks and requires equality before reporting PASS. The runner uses private temporary directories, accepts no source or destination arguments and removes the temporary cluster tree on normal completion. Never run this copy method against a running database or external tablespaces. After a forced interruption, discard the isolated runner with its temporary storage.

`restore.json` contains aggregate data only. `report_refs` counts synthetic released samples with a revision and digest joined to an order, **not downloaded reports**. The mapping is synthetic. `elapsedMs` starts after shutdown and covers the copy, verification and restored startup/check/shutdown, not incident recovery time. The cold copy alone is not evidence of PITR, cross-version recovery, native legacy import, object storage, external URL validation, remote replication, application rollback or managed backup retention.

## S14 operator boundaries

**Boot and headers.** `app.api.main:local_app` is not a production entry point. The server validates `PRECURE_ENV`, `APP_ENV`, `ENVIRONMENT`, `PRECURE_APP_ENV` and `VITE_APP_ENV` when present. Use one consistent mode. Unknown/conflicting modes fail. In `production`, absent, repeated, placeholder, short or low-diversity values for `PRECURE_DB_PASSWORD`, `PRECURE_SESSION_SECRET`, `PRECURE_REPORT_ENCRYPTION_KEY` or `PRECURE_REPORT_HMAC_KEY` fail before service initialization. Even distinct values do not authorize this local factory to start in production. This is a configuration floor, not a test of entropy, custody or rotation. Never set secrets via `VITE_*`. In `staging` an enabled local factory or reconciliation run is rejected; the disabled factory is configuration-only. These checks are not staging traffic.

The built HTML uses same-origin script and connection policies; styles allow inline layout values. FastAPI responses deny framing, active content and ambient camera, location and microphone privileges, disable caching, and omit referrers. A real deployment must also apply reviewed CSP and `frame-ancestors` to HTML at the edge, enforce HTTPS/HSTS and trusted origins, and approve any third-party origin before integrating it. Do not log request URLs, grant tokens, object identifiers, credentials or payloads, including at reverse proxies and in error telemetry. Test sanitized denial and expiry behavior before allowing private downloads.

**Request limits.** Each local ASGI process has bounded direct-peer buckets (capacity and refill per minute: auth POST 60, other writes 300, stream starts 24, other reads 600). Exhaustion returns 429 with `Retry-After`; the stream listener budget is 12 per process. Do not treat a shared proxy address as the client. Production requires trusted proxy configuration, coordinated quotas, DB connection reserves and reviewed load limits. On SSE disconnects monitor active listeners, blocked responses and polling error rates. Disable proxy buffering and compression for streams; allow the 12-second heartbeat. `PRECURE_QUEUE_STREAM=0` disables SSE at local startup. Clients must still refresh from authorized snapshots. Check staff and display separately.

**Reconciliation.** Only the test harness provisions the dedicated non-owner local worker. `app.workers.reconcile.run_due(db, config, limit=10)` performs one bounded run (1–100 jobs per lane); a scheduler may invoke it, but none is installed. Never give it owner privileges. Use an idle connection as `precure_worker` on the disposable DB. With no client, expect `CASHFREE_DISABLED`, not successful settlement. Refund reads also require the existing explicit refund gates. No submit, charge or payout is initiated. Eligible sandbox rows are at least five minutes old. A two-minute claim expires after worker loss; completed checks wait five minutes before another lookup. Inspect aggregate outcomes and scoped `SYNC_*` audit rows; investigate mismatches, unavailable records, failed refunds and late captures with Finance. Do not infer failure from timeout or dispatch another payment. Notification work is dry-run only with existing opt-in, template, due time and retry controls. Inspect `NOTIFY_*` outcomes and dead letters, resolve stale permissions and reconcile receipts before retry. Disable scheduling and provider egress on any inconsistency.

**Private objects.** Test with synthetic PDFs only. See [local configuration](LOCAL_API.md). Establish a private, encrypted and versioned object backup with key recovery separate from the database before a real rollout. A local vault or an injected bucket double is not proof of cloud confidentiality, deletion, retention or disaster recovery. Validate deny-public policy, object size limits, key rotation, consent revocation, tamper detection and one-time download enforcement across processes. Never put PDFs or grant URLs in build artifacts. On suspected exposure, disable grants and storage, isolate the service, retain sanitized audit evidence and follow the approved incident process.

### Reversible migration drill

1. Use `npm run test:rollback` only on the disposable harness. It runs the actual Alembic commands via `tests/backend/test_zzlegacy.py` and `scripts/rehearse_rollback.py`. `s14_runtime` creates restricted staging, queue triggers, grant redemption and worker controls. **Rollback floor: `s14_runtime`**. Do not downgrade earlier, forward-only revisions. The rehearsal first returns the empty import to this floor, then stages a normalized synthetic export.
2. The accepted interchange is defined by `Export` in `scripts/migrate_legacy.py`. One `PATHLAB` or `CLINIC` batch contains patients, historical released diagnostic orders, one archived report per order and optional diagnostic invoices with tax snapshots and integer paise. Resolve verified account IDs and branch lab resources offline; never infer links by phone. Unlinked patients have no implicit authorization. Other legacy schemas, live identities, consultation/visit history and physical private objects require a separate approved mapping and source reconciliation. The fixture is not a native export parser.
3. Quiesce all writers. The local importer locks public tables, creates deterministic identities and checks references, balances and duplicates. Archived samples receive **no local release grant**. The first forward migration fingerprints source and target. An unchanged replay must insert zero. The downgrade removes only the recorded projections, retains staging and requires the original fingerprint; a second forward must reproduce the first. The harness also checks patient isolation and FK validation. Do not bypass drift checks or force a destructive downgrade. A changed database requires reviewed recovery from a separate backup. This full-table comparison is for a small offline rehearsal, not an online migration strategy.
4. Run the complete gate after any focused drill. Check `restore.json` for `s15_business`, valid foreign keys, enabled internal triggers, policies, linked patient mappings and restored role isolation. The cold copy covers these *database* rows, not the private files or keys. A real migration still needs approved source counts, historical object digests, old URL decisions, reconciliation across all financial streams and a tested prior-release recovery plan.

## External approval checklist — all NOT_VERIFIED until evidenced

| Owner | Required evidence before sign-off |
|---|---|
| Engineering / security | Clean candidate SHA, hosted run URL, matching artifacts, reviewed dependency and security reports, least-privilege DB and worker grants, TLS, session and cross-origin policy, private storage access, sanitized observability and incident contacts. Resolve all critical/high defects. |
| QA / operations | Approved staging tenancy, synthetic fixtures, disabled provider side effects, traffic mix and concurrency, ramp/steady-state durations, stop conditions and error budget. Record reads and mutations separately, p95/p99, throughput, errors, resource saturation, queue lag and data integrity. Exercise SSE separately through the actual ingress. Compare proposed read `<500 ms` and mutation `<1000 ms` p95 only under the agreed profile. Repeat [R1–R7](SEVEN_SCENARIO_AUDIT.md). |
| Data / privacy | Authorize an encrypted managed backup and object inventory in an isolated recovery environment. Record backup timestamp/checksum, retention and recovery point. Restore to a **new** target with egress and jobs disabled. Confirm migration compatibility, access roles, row and entity counts by branch, unique legacy ID mappings, order/report relationships, object hashes, authorized URL resolution and denied unauthorized access. Reconcile invoice, payment, refund and ledger totals in integer paise. Do not put raw data in CI. |
| Platform / finance | Record latest recoverable transaction and service-ready times against proposed 24 h RPO / 4 h RTO. Rehearse additive migration, prior compatible release and worker rollback. Reconcile writes and event keys before resuming jobs; verify no duplicate charge, refund or send. Preserve the original system and backup. Do not overwrite production to demonstrate recovery. |
| Release lead / owner | Attach reviewed evidence to each open gate, document residual risk, rollback owner, monitoring and alerts. Require explicit business, privacy, billing and rollout approvals. A local pass, a green CI job or an empty gate list alone is insufficient. |

**Stop decision:** any missing approval, required skip, mismatch, failed check or unresolved critical/high issue blocks rollout. If a rehearsed change fails, pause writes and outbound jobs, keep the prior environment intact, use the reviewed compatible rollback plan, reconcile and obtain fresh sign-off before resuming. Store only sanitized aggregate evidence and dispose of recovery data under the approved policy.


### S15 application rollback and local switches

The head is `s15_business`. Its downgrade revokes the API role’s usage of `clinic_ops`; proxy access also depends on that capability. This is an **application capability rollback**, not a schema erasure. Keep restrictive policies, sale guards, consent, financial history and immutable triggers intact. Re-upgrade restores usage. `npm run test:rollback` verifies revoked and restored usage across the S14 floor drill. Empty S15 extension tables do not by themselves invalidate a pre-expansion legacy guard; any nonempty extension participates in the digest. Never attempt this on active data. The restore drill also checks RLS and the absence of direct CRUD for all ten extension tables.

Leave `PRECURE_OTP_MODE` unset. The sandbox accepts only synthetic accounts and a known test code; it must never protect real data. `PRECURE_LOCAL_POS`, `PRECURE_LOCAL_CLINICAL` and `PRECURE_NOTIFICATION_MODE` remain off by default. Campaign simulation is a separate non-deliverable outbox. Process-bound QR passes do not survive restart. See [local contract](LOCAL_API.md) for exact operator steps and [S15](tracking/S15.md) for the scope of verification. Real SMS, accounting approval, cloud keys, device acceptance and production rollout remain blocked.

## Staging handoff

**18 NOT_VERIFIED; release BLOCKED.** The [gate register](../tests/not-verified.json) links to the procedures below. These are acceptance instructions for authorized operators, not results. A gate stays open if the adapter, deployed capability, contract, credentials, approval or evidence is absent. The evidence runner checks the exact ID set, independently of Node's copy. Closing or replacing an ID requires a reviewed change to both the register and that policy.

1. **Before each procedure:** identify the gate owner, approved clean SHA, isolated HTTPS origin, deployment and rollback versions, test window, allowed destinations, test identities, branches, expected outcomes and stop limits. Require written authorization and an approved staging service. Do **not** point this repository's local factory, scripts, OTP or database at staging, relabel staging as development, or expose the dev proxy. Use synthetic data and provider test instruments only. Do not enable charges or real sends. If a provider lacks an isolated test facility, stop for a separate authorized plan.
2. **Common dependencies:** provision isolated PostgreSQL with restricted API/worker roles, current migrations, backups and scoped audit access. Keep jobs and outbound access off except for the approved test lane. Use a secret manager with separate non-production values, time sync, rotation and redacted logs. `DATABASE_URL`, `REDIS_URL`, `PRIVATE_STORAGE_BUCKET`, `SIGNED_URL_TTL_SECONDS`, `BREVO_API_KEY`, `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET`, `CASHFREE_WEBHOOK_SECRET`, `HTTP_CONNECT_TIMEOUT_MS` and `HTTP_READ_TIMEOUT_MS` in [the target contract](../src/core/config.ts) describe future infrastructure, **not** working deployment switches. Ignore legacy example aliases. Never put secrets in `VITE_*`. Public flags cannot authorize integrations. API paths below are relative to `/api/v1`; use the [request contracts](LOCAL_API.md), current sessions and one idempotency key per logical mutation.
3. **Negative baseline:** first omit each required setting or grant in isolation. Verify the service refuses initialization or the protected operation is denied, with no provider traffic, side effects or private data exposure. Local-only functionality explicitly identified below is not evidence of a deployed control. For missing adapters require a reviewed implementation and off-by-default tests before continuing. Do not substitute fixture receipts for genuine callbacks.
4. **Close or stop:** for each ID capture UTC, SHA, environment, owner, prerequisite review, expected vs observed results, sanitized counts, trace references, rollback result and evidence location in the restricted release record. On divergence stop writes/jobs and egress, preserve history, reconcile uncertain outcomes, revoke temporary access and follow the stop decision above. Restore original switches and clean up isolated fixtures even on success. Never attach secrets, raw callbacks, pass images or patient data. Independent review and explicit approval are required; no automatic promotion.

### Gate CATALOGUE

**Clinic + Data.** Require signed branch identities, hours, mappings, services, prices, protocols, PATHLAB source snapshot and staging Redis access. Local reads use PostgreSQL; no live catalogue sync or Redis invalidation is configured.

1. Compare `GET /branches/{slug}/catalogue` and availability at both branches against the approved source, including hidden, unpriced and unmapped entries. Verify those cannot be booked.
2. Warm both caches, change one price and roll back; verify neither cache changes. Commit the change; verify only the affected catalogue refreshes and an obsolete quote cannot settle. Record branch counts and zero unexplained differences.

### Gate T02

**Payments + Finance.** Require T03 sandbox setup, controlled slot expiry, approved late-capture policy, refund authority and a test settlement export. Local refund decisions require `PRECURE_LOCAL_REFUNDS=1`; network refunds additionally require `PRECURE_CASHFREE_REFUND_SANDBOX=1` and the sandbox client. No automatic payout.

1. Reserve a slot, allow the hold to expire, fill it legitimately, then deliver the provider's delayed capture using its approved test facility. Repeat delivery and run sync.
2. Verify one `REFUND_REQUIRED` capture, no new confirmation or extra debit. Have a branch admin review `LATE_CAPTURE`, approve the exact amount, submit once and sync after restart. Match one refund and its terminal status to the merchant report and register; unavailable settlement proof keeps this open.

### Gate T03

**Payments.** Obtain approved test merchant, API version and capture settings, order minimum/expiry rules, test phone, and HTTPS webhook access. Local adapter prerequisites are `PRECURE_LOCAL_PROVIDER_TESTS=1`, `PRECURE_CASHFREE_ENABLED=1`, `CASHFREE_ENV=sandbox`, `CASHFREE_SANDBOX_CLIENT_ID`, `CASHFREE_SANDBOX_CLIENT_SECRET` and `CASHFREE_SANDBOX_TEST_PHONE`. The sandbox PG secret verifies HMAC. Missing configuration disables remote operations; historical reads are not settlement. `VITE_CASHFREE_SANDBOX=1` is dev loopback only. No production adapter.

1. Register `POST /api/v1/payments/cashfree/webhook-inbox` on the approved HTTPS staging ingress for payment/refund events. Preserve exact bytes, `x-webhook-timestamp` and `x-webhook-signature`; verify clock skew, delivery version and provider retry settings. Confirm test and live accounts are isolated.
2. Book at 30% and 100%, create via `POST /payments/attempts`, retry the same key and compare one merchant order per booking with the server's INR paise. Exercise provider failure, abandonment and capture. Verify stale/invalid callbacks cannot post. Use actual redelivery and concurrent `POST /payments/{ref}/sync`; require one journal entry, capacity debit and event, never SDK-only success.
3. Interrupt processing before receipt, restart the approved scheduler, compare `GET /payments/{ref}/reconcile` with the merchant order and captured payment ID. Reconcile payment, refund, fees and register to authorized settlement evidence. Sandbox capture alone cannot demonstrate bank settlement; retain that blocker separately.

### Gate T05

**Operations.** Require approved roster/holiday policy, five-hour decision rule, isolated scheduler with worker grants, and T14 test notifications. Local S6 choices are opt-in, one due tick at a time, with no installed scheduler or unattended refund submission.

1. Mark an eligible practitioner unavailable; verify affected visits and exceptions against the roster. Race reschedule and refund before the deadline; require one outcome and correct capacity.
2. Leave another choice unresolved across the deadline and scheduler restart. Run two ticks; require one due decision, one audit trail and one permitted notification. Compare paid balance and reserved refund to T02, not just UI state.

### Gate T07

**Front desk.** Require approved lane/roster mapping, two authorized desk devices, display and staging queue. Local authenticated operations do not imply roster sign-off; no separate provider secret.

1. Admit two visits in one lane and one in another. Race Call Next on the same version from both desks. Verify unique sequence, no skipped patient and no change to the other lane or branch.
2. Disconnect a display, advance the lane and reconnect. Compare the authorized snapshot, polling fallback and physical display; confirm no private information is displayed. Record desk sign-off and SSE results separately.

### Gate T09

**Identity + Privacy.** Require approved test OAuth project/users, SMS test account, sender/template approval and identity policy. Google requires `PRECURE_LOCAL_PROVIDER_TESTS=1`, `PRECURE_GOOGLE_OIDC=1`, `PRECURE_GOOGLE_CLIENT_ID`, `PRECURE_GOOGLE_CLIENT_SECRET`, `PRECURE_GOOGLE_REDIRECT_URI`. Local `PRECURE_OTP_MODE=sandbox` is synthetic only; no SMS delivery adapter. Never use the local fixed code on staging.

1. Register the exact HTTPS `/api/v1/auth/google/callback` URI with the provider (local proxy variant in LOCAL_API only). Check `/auth/providers`, complete consent and cancellation; require state/nonce/PKCE verification and single-use callback. Confirm verified account mapping without phone-only linkage.
2. With the approved test SMS adapter, register and sign in, verify delivery, resend cooldown, expiry, attempt limits and one-time consumption. Check device cap, rotation, idle timeout and revocation across tabs. Record only aggregate outcomes.

### Gate T10

**Privacy + Lab.** Require legal proxy policy, PATHLAB authorization and mapping, private bucket with deny-public policy, scoped service identity, KMS recovery, TTL and retention rules. Local only: `PRECURE_LOCAL_CLINICAL=1`, `PRECURE_REPORT_STORE=local-encrypted`, private absolute `PRECURE_REPORT_DIRECTORY` outside the checkout and distinct 64-hex `PRECURE_REPORT_ENCRYPTION_KEY` and `PRECURE_REPORT_HMAC_KEY`. Unset storage is disabled; the injected bucket contract is not cloud configuration.

1. Import a permitted test report, verify source and object digests, release the correct revision, and redeem a short-lived grant as patient and separately as authorized guardian. Validate PDF content and no-store responses.
2. Test concurrent redemption, expired grants, revocation before use, wrong branch and superseded revision. Require denial except for one valid redemption per grant. Restore the encrypted object and keys independently, check retention/deletion and document legal review.

### Gate T11

**Accountant.** Require reviewed invoice sequences, branch tax and rounding rules, cash/UPI register, credit-note/refund policy and settlement extracts. POS writes require `PRECURE_LOCAL_POS=1`; T02/T03 are separate. No live bank connection.

1. Open a shift, settle cash, verified UPI and advance combinations, replay a settlement and issue a permitted adjustment. Compare invoice, receipt, numbering, tax snapshots and immutable entries in paise.
2. Close with a known variance. Match expected cash, counted cash, refunds, credits and net bank totals independently by branch. Investigate every unexplained difference before sign-off.

### Gate T13

**Owner + Privacy.** Require publication policy, reviewed audience rules, branch marketing consent, opt-out list and test audience. Local moderation is scoped; `PRECURE_NOTIFICATION_MODE=dry-run` allows campaign simulation only, not publication or sending.

1. Moderate a synthetic review and verify the approved publication surface excludes rejected and private content. Compare masked VIP export with authorized branch counts.
2. Preview a segment, revoke consent, approve and replay. Check the final audience excludes withdrawn and other-branch contacts, with one audited batch and zero real deliveries. Obtain owner review before any separate T14 dispatch test.

### Gate T14

**Messaging.** Require approved channel adapters, isolated Brevo/email, WhatsApp and SMS accounts, vaulted test credentials, registered senders and templates, test-recipient allowlist, authenticated HTTPS delivery callbacks and worker scheduling. Local default is disabled, `dry-run` never sends; no deployed delivery callback route or live credential switch exists.

1. Register the reviewed callback URL and signing configuration for each implemented channel. Send one approved test notification per channel; compare provider message IDs, callback outcomes and outbox state. Check refusal without consent or template approval.
2. Exercise provider-supported transient failure, permanent rejection, callback redelivery and worker restart after acceptance. Reconcile uncertain receipts before retry; require bounded retry, dead-letter review and no duplicate delivery. A dry-run receipt is not acceptance.

### Gate T16

**Security + Clinical owner.** Require approved MCP/voice transport, verified caller mapping, narrowly scoped tool list, isolated service identity, distinct signing/confirmation keys, approval UI, retention policy and protected audit sink. Normal startup has no agent host or live voice service. Injected tests and browser flags cannot grant production access.

1. Bind a consenting test caller to one branch, issue an allowed read, and confirm other-branch and unlisted operations are denied. Verify transcript minimization and redaction in the protected audit sink.
2. Preview a permitted write; cancel once, then require separate explicit approval for a new request. Check expiry and replay leave exactly one approved effect. Verify disabling the transport stops new work.

### Gate T18

**Data + Platform.** Require approved native schema/export, encrypted backup and checksums, object inventory, reviewed mappings, restricted source/restore identities, key recovery and isolated managed target. The local importer handles normalized fixtures only and has no external connector.

1. Freeze the source snapshot and record branch totals. Restore into a new target with egress and writers stopped. Validate role isolation, links, file digests, invoice totals and authorized/denied report retrieval using the checklist above.
2. Rehearse cutover, replay without duplicate rows and recover the prior compatible application plus data and objects. Compare fingerprints and measured RPO/RTO to agreed limits. Preserve the source and require signed reconciliation; never use the local downgrade script on managed data.

### Gate T20

**Clinic + Messaging.** Require approved India-time reminder, delay and recall policy, template versions, consent source, monitored scheduler, worker identity and T14 test channel. Local dry-run and manual ticks neither schedule nor send.

1. Seed opted-in and opted-out visits, including a date boundary. Observe the 60- and 30-minute windows and approved delay/recall thresholds. Cancel and move visits before dispatch; verify stale work is suppressed.
2. Restart the scheduler during a due window and run competing workers. Compare eligible event keys and test-provider receipts: exactly one per eligible occurrence, none after withdrawal or cancellation.

### Gate BILLING

**Employer account owner + Finance.** Require signed test contract terms, eligibility dates, credit ceiling, tax and invoice policy, scoped accounting test tenant and receivables export. Employer commands require local POS and authorized billing roles. No live receivables adapter.

1. Link eligible test visits and attempt an out-of-contract visit. Issue a consolidated invoice, replay it and race another invoice near the limit. Require correct branch, no duplicate lines, no over-limit posting.
2. Match invoice, credits and outstanding balance to the independent employer statement and accounting ledger in paise. Record accountant and account-owner approval.

### Gate QR

**Desk + Platform.** Require approved kiosk/scanner models, branch enrollment, synchronized clocks, protected shared signing/encryption keys and rotation procedure. The local authenticated pass uses ephemeral process keys and expires after 300 seconds. No deployed key store or public scan endpoint.

1. Issue a same-day pass to a patient and an authorized guardian. Scan on an enrolled desk device, including across service replicas. Race repeated scans; require one admission and one queue token.
2. Check expired, wrong-branch and revoked-proxy passes, including expiry while waiting for admission. Exercise rotation and kiosk reset. Verify denial without new queue entries and no retained pass data on the device or in logs.

### Gate LOAD

**QA + SRE.** Require written target authorization, isolated staging URL, scoped synthetic users, approved request mix, concurrency, ramp, duration, latency/error limits, resource budgets, monitoring and stop authority. No external target is accepted by the local smoke runner.

1. Disable side effects and establish baseline resources and fixture counts. Use the separately approved staging harness to ramp to the agreed mix, hold for the agreed duration and drain; halt immediately at stop limits.
2. Compare read/write p95, p99, throughput, errors, saturation and queue lag against the approved budget. Reconcile post-run holds, bookings and events; reset fixtures. Report streaming separately under SSE.

### Gate SSE

**Platform + Desk.** Require real HTTPS ingress, authenticated desk/display sessions, LISTEN-capable PostgreSQL connections, reserved listener budget and metrics. Streaming is **on for the enabled local API**, not a deployment switch. `PRECURE_QUEUE_STREAM=0` disables it; authorized snapshots remain available. No provider key.

1. Disable buffering/compression, set idle timeout above the 12-second heartbeat and connect through ingress to `/branches/{slug}/queue/stream`. Verify prompt `resync`, heartbeat and committed branch-only invalidations, with no row or patient data.
2. Drop/reconnect during an update, revoke a session and disable streaming. Compare snapshots with the desk after reconnect and polling fallback. Under authorized concurrency inspect limit handling and confirm listener/connection counts return to baseline after disconnect.

### Gate RELEASE

**Release lead.** Require reviewed clean candidate, protected hosted CI, approved deployment entry point, secret custody, TLS/ingress policy, monitoring, dependency and security review, support contacts, tested rollback and all other gate evidence. The local service cannot boot enabled in staging or production; no flag, configuration file or green job authorizes deployment.

1. Match hosted artifacts and hashes to the candidate, review dependencies and outstanding defects, check service roles, edge policies, redaction and alerts. Exercise [R1–R7](SEVEN_SCENARIO_AUDIT.md) on the approved staging deployment with authorized operators.
2. Rehearse rollback with workers paused and reconcile pre/post counts before resuming. Collect the other 17 gate records, independent privacy, finance, clinical and owner approvals and a recorded go/no-go. Any missing evidence means **NO-GO**; this runbook does not authorize a release.
