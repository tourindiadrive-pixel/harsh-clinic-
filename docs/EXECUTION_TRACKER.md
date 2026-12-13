# PRECURE Healthcare — Execution Tracker

**Current status:** [08 — Development tracker](08_TRACKER.md) · 2026-12-13 · Release BLOCKED.

Git checkout `27cacba96f53e838f45608de44a80529c89ccdf4` plus working changes. React, local FastAPI and disposable PostgreSQL are connected in S2–S5 tests. S6–S10 verify refund, POS, clinical and dry-run messaging commands through HTTP and SQL, not the portal. S11 connects two synthetic agent tools to the same backend. S12 verifies a disposable cold copy and loopback workload. S13 wires protected worklists, desk, CRM, finance, clinical and recovery to the local API and exercises seven local reliability scenarios. S14 verifies local streaming, normalized synthetic archive migration/rollback, intercepted reconciliation, encrypted downloads and production boot refusal. S15 connects local sandbox enrollment, family consent, signed queue passes, cashier shifts, credits, PDFs, employer billing and campaign simulation. S16 hardens the intercepted Cashfree sandbox flow and capture proof. [S17](tracking/S17.md) verifies local regressions and documents all 18 external gates. No deployed backend, native PATHLAB baseline or real provider is verified. Historical notes below reflect their original environments; use the current tracker for readiness.

---

## Completed Foundation, Architecture, TechSpec, Structure, Policy, Rules, Safeguards, Backlog, Roadmap & Phases Items
- [x] Audited workspace and confirmed absence of existing PATHLAB source code, migrations, or git history (`free-for-dev` is not target code).
- [x] Read `00_MASTER_11cb9cb0.md`, `PRD_8e81e934.md`, `02_Architecture.md`, `04_TECHSPEC_a09ab0a8.md`, `folder_structures_08606ac4.md`, `06_RULES__1__f692ef5e.md`, `rules_f10f1d3a.md`, `Engineering-Practices_38b6f6bc.md`, `Plan_d7f439f0.md`, `07_IMPLEMENTATIONPLAN.md`, `09_Phases.md`, `Design__5__c9d5b1a3.md`, `Featuring.md`, and `11_SCREENS.md` in full.
- [x] Persisted mandatory coding-agent rules in `/docs/MANDATORY_CODING_RULES.md`, project state/decisions in `/docs/PROJECT_MEMORY.md`, R1–R7 audit matrix in `/docs/SEVEN_SCENARIO_AUDIT.md`, dependency backlog in `/docs/DELIVERY_BACKLOG.md`, 9-phase checklist in `/docs/IMPLEMENTATION_ROADMAP.md`, and 8-phase workflow in `/docs/DELIVERY_PHASES_WORKFLOW.md`.
- [x] Merged both Jaipur branches (Jhotwara and Vaishali Nagar), business profile verification flags, and goals into `/docs/PRD_AND_ARCHITECTURE.md`.
- [x] Documented the target **FastAPI + PostgreSQL/Supabase + Redis + Alembic + Cashfree + Brevo + Render** modular monolith and durable worker architecture in `/docs/ARCHITECTURE.md` without substituting Firebase or Node.js.
- [x] Standardized the five primary roles (`Super Admin`, `Admin`, `Staff`, `Doctor` with scope-limited Dietitian workspace, `Patient`), Application Module Registry, and Role-Based Navigation Requirements.
- [x] Applied `04_TECHSPEC.md` standards (`/docs/TECHSPEC_STANDARDS.md`) across config, fail-closed flags, integer-paise INR, UTC/`Asia/Kolkata` business dates, `PG{YYMMDD}_{12 HEX}` + legacy refs, slot capacity, scrubbed errors, CSV safety, and timeout/idempotency/private-PDF boundaries.
- [x] Reorganized codebase cleanly into `src/layouts/`, `src/screens/`, `src/components/shared/`, `src/core/`, `src/modules/`, `src/api/`, `src/workers/`, `src/types/`, and `tests/` (`/docs/FOLDER_STRUCTURE.md`) with zero duplicate files or empty placeholder modules.
- [x] Centralized all `06_RULES.md` domain policies, production-blocked unresolved decisions, and reusable validation functions in `src/modules/policyEngine.ts` (`/docs/DOMAIN_POLICIES.md`) with zero duplicate policy definitions across screens.
- [x] Enforced 5-dimension mutation validation (actor, scope, input, state, idempotency), CSV export role/branch guards, and UI loading/error/disabled button states across all screens.
- [x] Built reusable production safeguards covering R1–R7 (`src/core/resilience.ts`, `src/core/security.ts`, `src/modules/safeguards.ts`, `src/components/shared/ErrorBoundary.tsx`, scrubbed `safeLog` & unhandled rejection handlers).
- [x] Established the dependency-ordered P0 → P1 → P2 delivery backlog (`src/modules/deliveryBacklog.ts`, `src/screens/ContractScreen.tsx`) with module acceptance criteria, fail-closed P2 feature flags, infrastructure-reuse cost rules, and consented metrics.
- [x] Converted `07_IMPLEMENTATIONPLAN.md` into the actionable 9-phase roadmap (`src/modules/implementationRoadmap.ts`, `src/screens/ArchitectureScreen.tsx`, `/docs/IMPLEMENTATION_ROADMAP.md`) separating prototype work from real backend work and executing sandbox-supported Phase 2 foundation helpers (`VersionedBranchSettings`, `LegacyIdentityMapping`).
- [x] Configured the 8-phase delivery workflow (`01 Foundation` through `08 Release`) from `09_Phases.md` in `src/modules/deliveryPhases.ts`, `src/screens/ArchitectureScreen.tsx`, and `/docs/DELIVERY_PHASES_WORKFLOW.md` with sequential dependencies, exit-gate guards, parallel UI/contract track support, fail-closed gating, and separate owner approvals for optional extensions (`Inventory`, `Payroll`, `Insurance`, `Pharmacy`, `Specialty Clinical Modules`).
- [x] Built reusable PRECURE design tokens (`#082447` Navy, `#C99A38` Gold, `#F9F7F1` Ivory, `#FFFFFF` White with WCAG AA verification), shared UI components (`PrecureLogo`, `StatusChip`, `Button`, `DevelopmentPlaceholderMedia`, `PackageDetailModal`, `BookingCheckoutModal`, `FloatingWhatsAppButton`), and unified branch-aware `centralCatalogue.ts` reused across public website (`PublicHomeScreen`), booking, front-desk POS (`OperationsScreen`), and admin governance (`OverviewScreen`) covering all 8 lab rates, `Wellness ₹1,399`, `Comprehensive Wellness ₹1,699`, `Full Body Care ₹2,499`, `Contact for Pricing` for unspecified prices, outsourced `X-Ray` / `USG` flags, and unverified-availability `PFT` blocking.
- [x] Implemented the complete 24-route application screen registry (`src/modules/screenRegistry.ts`), shared RBAC/offline/state boundary (`ScreenStateShell`), role-aware workspace & public navigation (`App.tsx`, `Sidebar`, `TopBar`, `PublicLayout`, `WorkspaceLayout`), public catalogue/branches/booking/checkout/login flows, patient/staff/doctor/lab/queue-display/support portals, and full admin/super-admin suite (`CRM`, `Campaigns`, `POS`, `Invoices`, `Staff`, `Reports`, `Settings`) failing closed for unprovisioned providers — verified **40/40** unit & security tests (`0` failed, `0` skipped), `tsc --noEmit`, and `vite build`.

## Deferred Backend & Vertical Slice Modules (Pending Target FastAPI Repo & Provisioning)
- [ ] FastAPI modular monolith (`app/api/`, `app/services/`) & Alembic migrations on PostgreSQL/Supabase
- [ ] Redis public-catalogue caching with post-commit invalidation (zero health/finance public caching)
- [ ] Authentication, 5-role RBAC + branch membership checks, 2-active-device cap, 30-day inactivity timeout
- [ ] Durable outbox & verified Cashfree webhook inbox worker (`SELECT ... FOR UPDATE SKIP LOCKED` + leases + dead-letter)
- [ ] Brevo Email/WhatsApp/SMS notifications & 60-min/30-min reminder policy (pending owner approval)
- [ ] SSE queue stream with `Last-Event-ID` reconnect & authorized snapshot
- [ ] Private object storage for diagnostic reports and separate branded PDF invoices (diagnostic vs. consultation)
- [ ] Authorized AI Tool Gateway (no direct DB access; non-diagnostic/non-prescriptive)
- [ ] Render web + worker deployment & GitHub Actions CI/CD
- [ ] Seven-scenario production repo reliability audit (`NOT VERIFIED`: live PostgreSQL concurrency locks, ASGI exception middleware, real Cashfree webhook delivery, CI SBOM/dependency scan, load tests, and restore/rollback drills)

## Active Blockers
1. **Runtime & Repo Separation:** AI Studio runs a Node/Vite frontend preview; the target FastAPI + PostgreSQL/Supabase + Redis + Alembic + Render durable worker stack cannot execute natively here and awaits the actual backend repository.
2. **Legacy Codebase Missing:** Existing PATHLAB rev 1.1 source code, schema, migrations, and baseline test suite are absent from the workspace.
3. **Unverified Branch/Business Profile Items:** Confirm legal entity & branch service availability for PRECURE Diagnostic Centre at Vaishali Nagar; verify branch mapping for `https://g.co/kgs/S6xTde`; keep accreditation, credentials, ratings, and photos unpublished.
4. **External Providers & Tax Config Unprovisioned:** PostgreSQL/Supabase, Redis, Cashfree, Brevo, Private Object Storage, and verified tax rates are not configured.
5. **Owner Approval Pending:** Formal sign-off needed on the 60-minute appointment reminder + optional 30-minute live-queue update resolution and optional clinical module gating.
6. **Unsupported Sandbox Production Proofs:** Real PostgreSQL concurrent multi-connection lock tests, RLS enforcement, live Cashfree/Brevo timeout/webhook contract verification, CI SBOM/dependency scan, load tests, and backup/restore + rollback drills remain unsupported here and block production release.

## 2026-12-13 — Optional MCP adapter (disabled)

- Baseline `27cacba96f53e838f45608de44a80529c89ccdf4`: 45 tests passed. Replaced model-supplied identity and synthetic chat booking with the [trusted gateway contract](MCP_GATEWAY.md).
- Verified `npm run lint`, `npm run build` (Vite config/chunk warnings), `npx tsx --test tests/*/*.test.ts` (56 passed, 0 failed/skipped, including 12 mock gateway tests). Dependencies installed using `--legacy-peer-deps` for the existing Vite/esbuild peer conflict.
- Blocked: trusted FastAPI/session and approval bindings, durable backend idempotency, provider permissions and staging checks. No deployment or live integration.

## 2026-12-13 — Automated application regression

- `npm ci`, `npm run lint`, `npm run build`, `npm test` succeeded locally on Node 22.22.3. 87 automated passes, 0 failures, 0 skips; 17 additional release checks NOT VERIFIED. [Evidence and blockers](TESTING.md).
- Exercised disposable PostgreSQL 17.12, Chromium 158 at six widths, loopback HTTP faults and synthetic provider events. Fixed migration, RLS, session cap, layout, registration and CRM failures. No live services activated.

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

The connected test drove patient-only availability and a signed held reservation through the Node host, FastAPI and PostgreSQL. Replaying through a fresh gateway produced one pending request and one booking audit. Invalid or expired approvals, injected instructions, revoked access, wrong scope and live mode were denied. Integration and QA need approved staging identity, review UI, transport, protected audit retention and recovery tests. Release BLOCKED.


## 2026-12-13T06:04:44.998Z — S12 / 15 Security, load, restore and release · IN_PROGRESS

Engineering / QA / Release · `arena/7e8b9ef9-harsh-clinic` · `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. [Exact 18 paths](tracking/S12.md#exact-s12-delta) · [Audit, commands, artifacts and blockers](tracking/S12.md) · [Release runbook](RELEASE_RUNBOOK.md).

Local PASS: `npm run verify:local` ran 235/235 backend tests (11 new) and 119/119 Node tests, static checks, inventory generation and disposable PostgreSQL restore. TOTAL 372 = PASS 354 + FAIL 0 + SKIPPED 0 + NOT_VERIFIED 18. RELEASE explicitly tracks hosted verification and approvals. No hosted run, staging access, real backup, external provider or deployment.

`npm run test:drill` passed 13 focused tests, not counted twice. Full-run loopback smoke: 40 reads and 16 authenticated holds with four workers, p95 61.04 and 96.0 ms respectively, no errors. Synthetic cold copy matched 49 tables and 13 invoices totaling 130012 paise. QA/Data need approved staging traffic, legacy data and object inventory; Release needs hosted and security review evidence and owner sign-off. Release BLOCKED.

## S13 — Connected workflows and fault checks · 2026-12-13

**E14 · 2026-12-13T06:31:50.448Z · Engineering / QA · PASS (local checks only), release BLOCKED.** [S13: 33 paths, audit, commands, results and blockers](tracking/S13.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. `npm run verify:local`: 257 backend and 119 Node passes; 0 failed, 0 skipped, 18 NOT_VERIFIED. No hosted run, deployment or live provider traffic.

`npm ci` and baseline 76 checks passed. Fixed the client-list SQL ambiguity and synchronized the auth audit test with the new read. Repeated the full verification after final route and cutoff changes. PostgreSQL cold-copy and 56-request workload passed; local artifact hashes and the exact 12 added / 21 modified files are in S13. Next: QA and Operations to review scope, run staging R1–R7, and verify external gates before release.

## S14 — Queue stream, recovery, private reports and release controls · 2026-12-13

**E15 · 2026-12-13T07:08:31.783Z · Engineering / QA / Data · PASS (S14 local contracts); release BLOCKED.** [S14: exact 33 paths, tests, hashes and next actions](tracking/S14.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. `npm ci`, `npm run test:rollback`, `npm run verify:local`: 271 backend + 119 Node passes; 0 failed, 0 skipped, 18 NOT_VERIFIED. No hosted URL, live provider traffic or deployment.

The first full attempt hit cross-case loopback quota interference. Isolated each fixture budget without raising limits. Corrected embedded-font CSP after a focused width failure and reduced idle HTTP reuse after a separate transport error during concurrent POS settlement. Final evidence: 55 tables reconciled, 56 loopback tasks, 62.55s control sweep versus 311.87s at S13. See S14 for intermediate results, artifacts and the 11 added / 22 modified files. Next: QA/Platform to test proxy, saturation, provider restart and release candidate; Data/Privacy to approve actual mappings, object and key recovery.

## S15 — Local business workflows and consumer audit · 2026-12-13

**E16 · 2026-12-13T07:40:13.966Z · Engineering / QA / Data · PASS (S15 local contracts); release BLOCKED.** [S15: exact 42 paths, tests, hashes and next actions](tracking/S15.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus uncommitted changes. `npm ci`, `npm run test:rollback`, `npm run verify:local`: 285 backend + 119 Node passes; 0 failed, 0 skipped, 18 NOT_VERIFIED. No hosted URL, live provider traffic or deployment.

Migration search path and registration trigger lookup corrected during focused checks. The 69-operation consumer inventory and 14 S15 tests include four new connected browser scenarios. Final 404 automated passes out of 422 tracked, with no skip. Cold restore reconciled 65 tables and retained the extension restrictions. [S15](tracking/S15.md) records the 8 added and 34 edited paths, evidence hashes, commands and exclusions. Next: QA to repeat field and provider cases after Privacy, Identity and Finance approve the scopes.

## S16 — Module 05 payment verification · 2026-12-13

**E17 · 2026-12-13T07:51:23.746Z · Payments / QA · PASS (local Module 05); release BLOCKED.** [S16: exact 16 paths, audit, evidence and next actions](tracking/S16.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus working changes. `npm run verify:local`: 296 backend + 120 Node = 416 passes, 0 failed, 0 skipped, 18 NOT_VERIFIED (434 tracked). No hosted run, real provider calls, charges or deployment.

Reviewed booking, S2 and the existing sandbox implementation. Corrected missing capture evidence, bounded the transport, unified current status reads and bound checkout to the session. Focused checks: 53 backend, 6 integration and one repeated Chromium case, already included in full evidence. See [S16](tracking/S16.md) for the exact paths and hashes. Payments/QA must verify the actual merchant, HTTPS callback, restart and settlement.

## S17 — Post-S16 audit and external readiness · 2026-12-13

**E18 · 2026-12-13T08:58:15.504Z · Engineering / QA · PASS (local audit); release BLOCKED.** [S17: exact 23 paths, results, hashes and blockers](tracking/S17.md). HEAD `27cacba96f53e838f45608de44a80529c89ccdf4` plus working changes. `npm run test:rollback` and unfiltered `npm run verify:local`: 302 pytest + 122 Node = 424 passed, 0 failed, 0 skipped, 18 NOT_VERIFIED (442 tracked). No hosted run or staging access used. Next: release lead to obtain an approved isolated deployment and coordinate the [18 gate procedures](RELEASE_RUNBOOK.md#staging-handoff).

Audited API, worker and browser flows. Repaired idle session renewal, invitation and scan races, duplicate capture handling, stale checkout and workspace states. The first focused run exposed duplicate test fixture identity; corrected and reran (7 passed). Standalone rollback passed (1), followed by the complete gate including synthetic cold restore.
