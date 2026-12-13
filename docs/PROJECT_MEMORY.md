# PRECURE Healthcare — Project Memory

**Current status:** [08 — Development tracker](08_TRACKER.md) · 2026-12-13 · Release BLOCKED.

Git checkout `27cacba96f53e838f45608de44a80529c89ccdf4` plus working changes. React, local FastAPI and disposable PostgreSQL are connected in S2–S5 tests. S6–S10 verify refund, POS, clinical and dry-run messaging commands through HTTP and SQL, not the portal. S11 connects two synthetic agent tools to the same backend. S12 verifies a disposable cold copy and loopback workload. S13 wires protected worklists, desk, CRM, finance, clinical and recovery to the local API and exercises seven local reliability scenarios. S14 verifies local streaming, normalized synthetic archive migration/rollback, intercepted reconciliation, encrypted downloads and production boot refusal. S15 connects local sandbox enrollment, family consent, signed queue passes, cashier shifts, credits, PDFs, employer billing and campaign simulation. S16 hardens the intercepted Cashfree sandbox flow and capture proof. [S17](tracking/S17.md) verifies local regressions and documents all 18 external gates. No deployed backend, native PATHLAB baseline or real provider is verified. Historical notes below reflect their original environments; use the current tracker for readiness.

---

## Locked Architectural & Domain Decisions
1. **Organization & Branches:** Single organization (`org-precure-healthcare`: PRECURE Diagnostic Centre + DR.HARSH DIET & NUTRI CLINIC) with two Jaipur branches:
   - `precure_jhotwara`: DR.HARSH DIET & NUTRI CLINIC (Clinic/Diet & Nutrition)
   - `precure_vaishali_nagar`: PRECURE Diagnostic Centre (Vaishali Nagar; advertised Clinic + Lab services, legal entity & availability confirmation pending)
2. **Five Primary Roles (`src/core/auth.ts`):**
   - `SUPER_ADMIN`, `ADMIN` (Organization scope; CSV export permitted)
   - `STAFF` (Branch scope; authorized CSV exports & offline cash permitted)
   - `DOCTOR` (Branch scope; includes scope-limited Dietitian workspace; no unauthorized prescribing; no bulk ledger CSV export)
   - `PATIENT` (Own & authorized family scope; may book at either Jaipur branch; no bulk CSV export or offline cash self-authorization)
3. **Target Production Stack (Preserved, Never Replaced):**
   - Frontend: Baseline HTML/CSS/JS or approved React UI separated from backend contracts
   - Backend: FastAPI modular monolith (`app/api/`, `app/services/`) + Alembic migrations on PostgreSQL/Supabase
   - Cache & Messaging: Redis (public catalogue cache invalidated on commit only), Brevo (Email/WhatsApp/SMS), Cashfree (verified webhook inbox), Private Object Storage (signed short-TTL downloads), SSE (`Last-Event-ID`), Render, GitHub Actions
4. **Centralized Policy & Validation Sources:**
   - Tech Standards & Resilience: `src/core/config.ts`, `src/core/errors.ts`, `src/core/resilience.ts`, `src/core/security.ts`, `src/modules/sharedPolicies.ts`
   - Centralized Domain Rules, Safeguards, Backlog, Roadmap & 8-Phase Workflow: `src/modules/policyEngine.ts`, `src/modules/safeguards.ts`, `src/modules/deliveryBacklog.ts`, `src/modules/implementationRoadmap.ts`, `src/modules/deliveryPhases.ts` (zero policy duplication across UI screens)
   - API Contracts & Client Gateway: `src/modules/apiContracts.ts`, `src/api/apiClient.ts`
   - Audit, Backlog, Roadmap, Phases & Rules: `docs/SEVEN_SCENARIO_AUDIT.md`, `docs/DELIVERY_BACKLOG.md`, `docs/IMPLEMENTATION_ROADMAP.md`, `docs/DELIVERY_PHASES_WORKFLOW.md`, `docs/MANDATORY_CODING_RULES.md`
5. **Mutation, Crash Recovery & R1–R7 Safeguard Governance:**
   - All mutations validate actor role, organization/branch scope, payload inputs, domain state preconditions, and idempotency keys in `src/modules/policyEngine.ts` before network dispatch or fail-closed return in `src/api/apiClient.ts`.
   - `apiClient.ts` enforces double-click in-flight idempotency deduplication, bounded `AbortController` timeouts, jittered safe/idempotent retries, and a `FASTAPI_EDGE` `CircuitBreaker`.
   - Frontend crash recovery uses `ErrorBoundary` (`src/components/shared/ErrorBoundary.tsx`), global unhandled rejection handlers (`src/core/errors.ts`), and scrubbed `safeLog` entries.
   - CSV exports validate `canExportCsv(actorRole)` (`SUPER_ADMIN`, `ADMIN`, `STAFF` only) and single-branch restrictions (`FORBIDDEN_BRANCH_SCOPE` if branch-scoped Staff requests `'ALL'`).
   - Delivery prioritization enforces P0 (security/legacy integrity/booking/payment/queue/clinical/invoices/R1–R7) → P1 (storefront/CRM/feedback/CSV/analytics/notifications) → P2 (AI voice & optional integrations gated behind fail-closed feature flags).
   - 9-Phase Implementation Roadmap distinguishes prototype contracts/helpers (including Phase 2 versioned branch settings & legacy PATHLAB ID mapping) from unstarted FastAPI/PostgreSQL backend phases.
6. **Eight-Phase Delivery Workflow (`09_Phases.md` & `src/modules/deliveryPhases.ts`):**
   - Configures phases `01 Foundation` through `08 Release` with sequential dependencies, explicit deliverables, acceptance tests, exit gates, and active blockers.
   - Allows independent UI/contract tracks while backend integrations are pending, keeping unfinished production features fail-closed and blocking phase completion/merge until actual verification and owner approval (`evaluatePhaseExitGate`).
   - Keeps optional extensions (`Inventory`, `Payroll`, `Insurance`, `Pharmacy`, `Specialty Clinical Modules`) blocked from production activation pending separate owner approval.
7. **Design System & Unified Branch-Aware Central Catalogue (`Design__5__c9d5b1a3.md` & `Featuring.md`):**
   - Reusable tokens (`src/core/designTokens.ts`): Navy `#082447`, Gold `#C99A38` (with WCAG AA ink `#7A5912` on light surfaces), Ivory `#F9F7F1`, White `#FFFFFF`, semantic status chips paired with SVG icons + readable labels, `>= 44px` tap targets, and `320px`–desktop responsiveness.
   - Single central catalogue (`src/modules/centralCatalogue.ts`, replacing `publicCatalogue.ts` with zero duplicates) reused across public website (`PublicHomeScreen.tsx`), `PackageDetailModal.tsx`, `BookingCheckoutModal.tsx`, front-desk POS (`OperationsScreen.tsx`), and admin governance (`OverviewScreen.tsx`).
   - Covers all 8 flyer laboratory test rates (INR 59–449, marked confirm before publishing; Blood Sugar fasting vs RBS flagged), `Wellness` (`₹1,399`), `Comprehensive Wellness` (`₹1,699`), and `Full Body Care` (`₹2,499`) with complete documented panel lists, custom checkups (`Diabetes`, `Male`, `Female`, `Senior Citizen`), `Diet & Nutrition` / `Weight Management` / `Sports Nutrition` / `Skin Care` / `Hair Fall`, outsourced `X-Ray` / `Ultrasound / USG`, and unverified-availability `PFT`. Unspecified fees render `Contact for Pricing`; live publication requires `ADMIN`/`SUPER_ADMIN` confirmation of pricing, branch availability, and fasting-vs-RBS resolution.
   - `FloatingWhatsAppButton` (`shouldShowFloatingWhatsApp`) hides automatically when forms, checkout/booking/package modals, mobile navigation, or workspace dashboards are active; unverified credentials, accreditations, ratings, and facility photography remain explicitly labelled development placeholders.

8. **Complete 24-Route Application Screen Registry (`11_SCREENS.md`):**
   - `src/modules/screenRegistry.ts` defines the canonical 24 routes plus `/admin/architecture` and `/admin/rules` with `matchRoutePath()` (including `/patient/bookings/:id`), strict `canAccessRoute()` RBAC enforcement, and booking redirect-intent persistence (`savePendingBookingIntent` / `loadPendingBookingIntent` / `clearPendingBookingIntent`).
   - `src/components/shared/ScreenStateShell.tsx` standardizes RBAC 403 boundary panels, offline detection, loading skeletons, empty states, error/retry panels, and confirmation banners while reusing `OverviewScreen.tsx` inside `/admin` (`AdminSuiteScreen.tsx`) with zero duplicated admin catalogue governance.
   - Public routes (`/`, `/services`, `/packages`, `/branches`, `/book`, `/login`, `/checkout`), Patient (`/patient`, `/patient/bookings/:id`, `/patient/reports`), Staff (`/staff/bookings`, `/staff/queue`), Clinical & Lab (`/doctor`, `/lab`), Queue Display (`/display/queue` with zero PHI + optional bilingual SpeechSynthesis), Support (`/support`), and Admin/Super Admin (`/admin`, `/admin/crm`, `/admin/campaigns`, `/admin/pos`, `/admin/invoices`, `/admin/staff`, `/admin/reports`, `/admin/settings`) connect directly to centralized `policyEngine.ts`, `centralCatalogue.ts`, `security.ts`, and `apiClient.ts`, failing closed for unprovisioned external providers and never simulating confirmed production transactions.

## Verified Test & Build Evidence
- `npx tsx --test tests/unit/*.test.ts tests/security/*.test.ts`: **40/40 passed** (`fail: 0`, `skipped: 0`, `cancelled: 0`).
- `npm run lint` (`tsc --noEmit`) & `npm run build` (`vite build`): **passed cleanly (0 errors)**.

## Unverified / Blocked Items (Never Publish or Activate in Production)
- **Production R1–R7 End-to-End Audit (`NOT VERIFIED`):** Live FastAPI ASGI exception middleware, PostgreSQL concurrent row locks / RLS / triggers, live Cashfree webhook event contract drills, CI SBOM/dependency scans, load testing, and backup/restore + rollback drills are unsupported in AI Studio and require the target repo.
- Legal entity & branch service availability confirmation for Vaishali Nagar PRECURE Diagnostic Centre.
- Branch mapping for unverified Google link `https://g.co/kgs/S6xTde`.
- Accreditations, clinical credentials, ratings, reviews, and unverified photos remain unpublished.
- Owner approval pending for 60m reminder vs 30m baseline conflict (`DEC-01`), delay threshold (`DEC-02`), accountant-approved tax basis points (`DEC-03`), and optional clinical module gating (`DEC-04`).
- External providers (PostgreSQL/Supabase, Redis, Cashfree, Brevo, Private Object Storage) are unprovisioned; feature flags and `apiClient` fail closed.

## 2026-12-13 — MCP boundary

Keep the [optional MCP adapter](MCP_GATEWAY.md) disabled until shared FastAPI services, trusted identity, explicit approval, durable idempotency, audit and provider permissions are verified in staging. Do not restore synthetic chat mutations or trust model-supplied context. `npm run lint` and `npm run build` passed; `npx tsx --test tests/*/*.test.ts` passed 56/56 with mocked MCP services, not live providers.

## 2026-12-13 — Test infrastructure

Run `npm ci`, `npm run lint`, `npm run build`, `npm test` (all succeeded). Baseline 56 → 87 automated passes, no failures or skips. The [test report](TESTING.md) separates 17 outstanding release checks from automated outcomes. `test-results/results.json` is regenerated by the full run. Keep the PostgreSQL cluster disposable, mock providers and MCP, and do not treat local success as real callback, legacy restore, worker or deployment evidence.

## 2026-12-13 — DBG-20261213-011332

- [Debugging evidence](DEBUGGING.md): corrected POS failure, booking selection and reconciliation, role and branch guards, queue and lab transitions, dialog behavior and API error handling. Fixed a PostgreSQL teardown race.
- Fresh lint, production build and full local suite passed: 104 PASS, 0 FAIL, 0 SKIPPED, 17 NOT VERIFIED (121 tracked). Chromium checked all 26 routes at six widths. No live provider, FastAPI, or worker verification; keep release gates closed.

## 2026-12-13 — Persistent development register (E2)

[08_TRACKER.md](08_TRACKER.md) is the current register for 15 workstreams and eight application modules. [Snapshot S1](tracking/S1.md) separates inherited changes from this documentation phase. E1 is the most recent application run, not a new test run for E2. Update all three records at each phase closeout; obtain the backend and legacy baseline before identity integration.

## 2026-12-13 — E3 / S2 local backend integration

[Current tracker](08_TRACKER.md) · [Exact paths and evidence](tracking/S2.md) · [Reproduction and boundaries](LOCAL_API.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted edits; engineering/QA, 02:05:43 UTC. `npm run lint`, `npm run build`, `npm run test:backend` (20), `npm test` (106) and whitespace checks passed. 141 tracked: PASS 126, FAIL 0, SKIPPED 0, NOT_VERIFIED 15. T01 and T19 verified locally, not in production.

Use the isolated non-owner session and RLS path; role previews are not authentication. An expiring pending reservation is not a payment. An inbox/outbox receipt is not settlement or delivery. Keep all external and optional integrations disabled. Next: review S2 against the legacy schema and trusted identity flow, then run approved staging/provider checks. No deployment or hosted CI evidence.


## 2026-12-13T02:26:58.213Z — S3 / 04 Login and sessions · IN_PROGRESS

Engineering / Identity / QA · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 23-file delta, audit, failures, commands and artifact hashes](tracking/S3.md#exact-s3-delta) · [Results](tracking/S3.md#evidence) · [Flags and API](LOCAL_API.md).

Local PASS: `npm run test:backend` 36/36 including signed synthetic OIDC and connected Chromium; `npm test` 108/108 after route-tab isolation; lint, build, Ruff, dependency checks and diff check PASS. TOTAL 159 = PASS 144 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 15. No hosted CI or deployment.

Only prelinked active verified accounts may receive an opaque session. Preview roles never authorize connected routes. Inspection must not keep an idle session alive. Renew rotates the digest, logout revokes the device, and business requests recheck authority. Live Google, OTP, registration and deployed enforcement NOT_VERIFIED (T09). Identity lead to approve HTTPS staging and provisioning, implement OTP and onboarding abuse controls, then run provider and role tests. Keep external flags off. Release BLOCKED.


## 2026-12-13T02:47:23.813Z — S4 / 03 Catalogue and verified business data · IN_PROGRESS

Engineering / QA · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 24 paths](tracking/S4.md#exact-s4-delta) · [Audit, commands, evidence and blockers](tracking/S4.md) · [Read contract](LOCAL_API.md).

Local PASS: `npm run test:backend` 61/61, `npm test` 111/111, typecheck, production build, Ruff, dependency and whitespace checks. TOTAL 188 = PASS 172 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 16. No hosted CI or deployment. The extra CATALOGUE gate records a previously uncounted dependency, not a regression.

Production and connected public routes must not use preview catalogue records. Public views require explicit branch and offering review, including matched price, protocol and availability. Slot reads and reservations share eligibility checks. Real clinic data is NOT_VERIFIED: owners must supply approvals, DB lead must reconcile PATHLAB and backend must verify commit-invalidated Redis on staging. Release BLOCKED.


## 2026-12-13T03:27:01.889Z — S5 / 05 Booking and Cashfree · IN_PROGRESS

Payments / Engineering / QA · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 20 paths](tracking/S5.md#exact-s5-delta) · [Audit, commands, artifacts and blockers](tracking/S5.md) · [Sandbox gates](LOCAL_API.md).

Local PASS: `npm run test:backend` 82/82, `npm test` 112/112, typecheck, production build, Ruff, dependency and whitespace checks. TOTAL 210 = PASS 194 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 16. No hosted CI, real charges, merchant connection or deployment.

Reuse the booking reference and durable order UUID. Client callbacks are not evidence. Apply signed callbacks and captured-payment sync under one atomic sandbox transition. Late capture means REFUND_REQUIRED, not an issued refund. Keep live charging disabled. Payments owner must provide approved merchant sandbox and HTTPS webhook; finance/backend must verify restart, recovery, settlement and refunds (T02/T03). Release BLOCKED.


## 2026-12-13T03:48:24.161Z — S6 / 07 Refunds and recovery · IN_PROGRESS

Engineering / Payments / QA · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 21 paths](tracking/S6.md#exact-s6-delta) · [Audit, commands, artifacts and blockers](tracking/S6.md) · [Disabled-by-default flags](LOCAL_API.md#s6--appointment-refunds-and-recovery).

Local PASS: `npm run test:backend` 101/101, `npm test` 114/114, typecheck, build, Ruff, dependency and whitespace checks. TOTAL 231 = PASS 215 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 16. No real merchant call, transfer, hosted CI or deployment.

Lock the appointment, reserve against captured paise, and require explicit confirmation. One partial then exact remainder. Unavailability choices compete with a durable deadline. A worker decision is not disbursement. Commit sandbox submission intent before HTTP; on timeout look up the same reference. Only matching success posts once. Cash waits for verification. Payments/Finance must approve merchant testing and reconcile settlement. Backend/Operations must wire screens, scheduling, notifications and restart tests. T02/T05/T11 remain NOT_VERIFIED. Release remains BLOCKED.


## 2026-12-13T04:15:49.802Z — S7 / 09 POS, invoices and ledger · IN_PROGRESS

Engineering / QA · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 12 paths](tracking/S7.md#exact-s7-delta) · [Audit, commands, artifacts and blockers](tracking/S7.md) · [Contracts and flags](LOCAL_API.md#s7--local-pos-invoices-and-ledger).

Local PASS: `npm run test:backend` 122/122 including 21 new POS cases; `npm test` 114/114. Typecheck, production build, Ruff, dependency and whitespace checks passed. TOTAL 252 = PASS 236 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 16. No external tax, accounting or gateway call, legal invoice, hosted run or deployment.

Keep `PRECURE_LOCAL_POS` disabled outside isolated tests. One verified source per invoice; separate branch counters for consultation and diagnostic. Match reviewed tax, cash authorization, UPI evidence and captured advance before recording a balanced immutable posting. Reconcile internally by invoice or branch day; this does not close a shift. Finance must approve rules and numbering. Engineering must connect desk checkout, private PDFs, corporate accounts and refund credit notes. QA must verify provider settlement. T11/BILLING remain NOT_VERIFIED; release BLOCKED.


## 2026-12-13T04:25:23.213Z — S8 / 08 Clinical and laboratory · IN_PROGRESS

Engineering / QA · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 17 paths](tracking/S8.md#exact-s8-delta) · [Audit, commands, artifacts and blockers](tracking/S8.md) · [Local contracts](LOCAL_API.md#s8--clinical-and-laboratory-contracts).

Local PASS: `npm run test:backend` 143/143 including 21 new clinical cases; `npm test` 115/115. Typecheck, build, Ruff, dependency and whitespace checks passed. TOTAL 274 = PASS 258 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 16. No live PATHLAB access, private file, production signature, hosted run or deployment.

Require explicit resource assignment, immutable encounter versions, current patient choice and matched panels before a single local order. Stage checks are independent of settlement. Reauthorize ownership/family access after test signing. `PRECURE_LOCAL_CLINICAL` defaults off; only injected non-network test adapters were exercised. Clinical owners must approve credentials, consent and signature policy. DB/Privacy must reconcile the legacy baseline and verify private storage before connecting real screens. T10/T18 remain NOT_VERIFIED and release BLOCKED.


## 2026-12-13T04:33:29.170Z — S9 / 08 Clinical authorization and release follow-up · IN_PROGRESS

Engineering / QA · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 12 paths](tracking/S9.md#exact-s9-delta) · [Audit, commands, artifacts and blockers](tracking/S9.md) · [Local contracts](LOCAL_API.md#s9--referral-review-order-status-and-release-safeguards).

Local PASS: `npm run test:backend` 152/152 including 30 clinical cases (nine new); `npm test` 115/115. Typecheck, build, Ruff, dependencies and whitespace passed. TOTAL 283 = PASS 267 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 16. No private medical file, usable link, live PATHLAB request, hosted CI or deployment.

Review the latest referral under primary-patient authority and read current stage under active permissions. Recheck original verifier before release. Bind synthetic signing to a current revision and require all preceding stage acknowledgements for PATHLAB delivery. Keep adapters disabled. Clinical, DB and Privacy owners must approve policy, reconcile legacy schema and verify actual private storage before rollout. T10/T18 remain NOT_VERIFIED; release BLOCKED.


## 2026-12-13T04:51:56.008Z — S10 / 12 WhatsApp, email and SMS · IN_PROGRESS

Engineering / Messaging / QA · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 18 paths](tracking/S10.md#exact-s10-delta) · [Audit, commands, artifacts and blockers](tracking/S10.md) · [Dry-run contract](LOCAL_API.md#s10--notification-dry-runs).

Local PASS: `npm run test:backend` 189/189 including 37 new notification cases; `npm test` 116/116 including one new worker-only TypeScript case. Typecheck, build, Ruff, dependencies and whitespace passed. TOTAL 321 = PASS 305 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 16. No real messages, credentials, live provider, hosted run or deployment.

Only `PRECURE_NOTIFICATION_MODE=dry-run` is supported. Explicit patient permission is scoped by branch, channel and purpose. Require reviewed template versions, check eligibility again before simulation and use one stable event key. Worker retry cap is five total attempts; recover a committed simulation without a second call. No inline dispatch or delivery claims. Messaging and Operations must approve sender, templates, consent and scheduling. QA must verify actual provider callbacks, restart and deduplication. T14/T20 remain NOT_VERIFIED; release BLOCKED.


## 2026-12-13T05:23:54.860Z — S11 / 13 AI, voice and MCP · IN_PROGRESS

Engineering / Integration / QA · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 22 paths](tracking/S11.md#exact-s11-delta) · [Audit, commands, artifacts and blockers](tracking/S11.md) · [Gateway contract](MCP_GATEWAY.md).

Local PASS: `npm run test:backend` 224/224 including 35 new agent cases; `npm test` 119/119 including three new unit cases. Typecheck, build, Ruff, installed dependencies and whitespace passed. TOTAL 360 = PASS 343 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 17. T16 is newly counted for the live deployment gate. No external provider, real audio, MCP listener, hosted run or deployment.

Keep the browser flag and public MCP route off. The trusted host must obtain session and approval separately from chat or voice text. Recheck current branch, self, selection, version, amount, retry key and approval within shared booking work. Only an explicitly injected local-test configuration supports availability and a pending self-booking. No automated clinical advice, charge, reminder or actual call. Identity, Privacy and Integration must approve the channel, per-tool grants, review UI, audit retention and staging before any wider activation. Release BLOCKED.


## 2026-12-13T06:04:44.998Z — S12 / 15 Security, load, restore and release · IN_PROGRESS

Engineering / QA / Release · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 18 paths](tracking/S12.md#exact-s12-delta) · [Audit, commands, artifacts and blockers](tracking/S12.md) · [Release runbook](RELEASE_RUNBOOK.md).

Local PASS: `npm run verify:local` ran 235/235 backend tests (11 new) and 119/119 Node tests, static checks, inventory generation and disposable PostgreSQL restore. TOTAL 372 = PASS 354 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 18. RELEASE explicitly tracks hosted verification and approvals. No hosted run, staging access, real backup, external provider or deployment.

Use only immutable action references, allowlisted success artifacts and the fresh evidence manifest for this local scope. Never treat a filtered suite, package inventory, synthetic cold copy, report revision or local p95 as production verification. T18/LOAD/SSE/RELEASE remain open. Data must verify real managed recovery and rollback separately; QA needs approved staging and the release lead must secure explicit sign-off. Release BLOCKED.

## S13 — Connected workflows and fault checks · 2026-12-13

**E14 · 2026-12-13T06:31:50.448Z · Engineering / QA · PASS (local checks only), release BLOCKED.** [S13: 33 paths, audit, commands, results and blockers](tracking/S13.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. `npm run verify:local`: 257 backend and 119 Node passes; 0 failed, 0 skipped, 18 NOT_VERIFIED. No hosted run, deployment or live provider traffic.

Keep connected private routes separate from the demo registry. Honor the active branch and current server grants; a session reference detects changed cookies but does not authorize. Queue admission uses the booked practitioner, with serialized selection and polling rather than SSE. Desk cancellation requires an explicit grant; the patient decides replacement versus refund. Do not equate a refund request with payout, a simulated notification receipt with delivery, or a report reference with a private file. Next: DB/Privacy review real roles and migration; Operations and Finance approve workflows, roster, register and deployment gates.

## S14 — Queue stream, recovery, private reports and release controls · 2026-12-13

**E15 · 2026-12-13T07:08:31.783Z · Engineering / QA / Data · PASS (S14 local contracts); release BLOCKED.** [S14: exact 33 paths, tests, hashes and next actions](tracking/S14.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. `npm ci`, `npm run test:rollback`, `npm run verify:local`: 271 backend + 119 Node passes; 0 failed, 0 skipped, 18 NOT_VERIFIED. No hosted URL, live provider traffic or deployment.

SSE only signals changes; scoped snapshots remain authoritative. Do not use an event as authorization. The worker reads stale provider state without creating payments or dispatching refunds. Keep AES-GCM, signing keys and object backups separate. Only `s14_legacy` is reversible in the drill: staging survives and any intervening row change blocks removal. No native import or production readiness claim. Next: resolve the owner decisions and implementation backlog in the tracker, then obtain staging, Finance and Privacy evidence.

## S15 — Local business workflows and consumer audit · 2026-12-13

**E16 · 2026-12-13T07:40:13.966Z · Engineering / QA / Data · PASS (S15 local contracts); release BLOCKED.** [S15: exact 42 paths, tests, hashes and next actions](tracking/S15.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. `npm ci`, `npm run test:rollback`, `npm run verify:local`: 285 backend + 119 Node passes; 0 failed, 0 skipped, 18 NOT_VERIFIED. No hosted URL, live provider traffic or deployment.

Use deterministic OTP only in isolated test mode. New guardian access is revocable, non-transitive and branch-bound. QR passes are short-lived, encrypted, signed and checked again on scan. A credit note records a payable, not a payout. Consolidated employer bills exclude their visits from POS. Marketing consent is independent of reminders; simulation never reaches a transport. S15 rollback withdraws capabilities but preserves all history; the older import guard still refuses data drift. 404 local passes / 422 tracked. See [S15](tracking/S15.md) for all 42 phase paths and evidence. Next: verify real guardianship, devices, finance, cloud recovery and provider approvals before release.

## S16 — Module 05 payment verification · 2026-12-13

**E17 · 2026-12-13T07:51:23.746Z · Payments / QA · PASS (local Module 05); release BLOCKED.** [S16: exact 16 paths, audit, evidence and next actions](tracking/S16.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus working changes. `npm run verify:local`: 296 backend + 120 Node = 416 passes, 0 failed, 0 skipped, 18 NOT_VERIFIED (434 tracked). No hosted run, real provider calls, charges or deployment.

Never treat an absent capture marker as true. Require matching GET evidence in that case, and preserve the original reference and durable provider key on ambiguous outcomes. Exact committed callbacks can replay offline. A local status read is not a remote sync, and a test capture is not a settlement. Keep credentials off pending approved sandbox setup and provider evidence for T02/T03.

## S17 — Post-S16 audit and external readiness · 2026-12-13

**E18 · 2026-12-13T08:58:15.504Z · Engineering / QA · PASS (local audit); release BLOCKED.** [S17: exact 23 paths, results, hashes and blockers](tracking/S17.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus working changes. `npm run test:rollback` and unfiltered `npm run verify:local`: 302 pytest + 122 Node = 424 passed, 0 failed, 0 skipped, 18 NOT_VERIFIED (442 tracked). No hosted run or staging access used. Next: release lead to obtain an approved isolated deployment and coordinate the [18 gate procedures](RELEASE_RUNBOOK.md#staging-handoff).

Local configuration is not deployment approval. Keep live charges and delivery off. The local factory now requires `PRECURE_LOCAL_PROVIDER_TESTS=1` before loading opt-in Google or sandbox Cashfree adapters. Preserve pending drafts without matching confirmation and reconcile duplicate captures rather than resubmitting. Do not remove gates without reviewed evidence and inventory policy changes.
