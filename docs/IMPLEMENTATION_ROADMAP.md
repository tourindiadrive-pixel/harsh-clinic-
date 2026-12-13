# PRECURE Healthcare — Actionable 9-Phase Implementation Roadmap & Persistent Checklist

**Source Contract:** `07_IMPLEMENTATIONPLAN.md`  
**Canonical TypeScript Mapping:** `src/modules/implementationRoadmap.ts` (`IMPLEMENTATION_ROADMAP_PHASES`, `validateImplementationRoadmap`)  
**Rule:** Every phase requires code, migration notes, actual test evidence, tracker updates, and a tested rollback plan—**never claim completion from documentation alone**. Prototype contract work inside AI Studio is strictly separated from real FastAPI/PostgreSQL/Alembic backend implementation.

---

## Prototype Work vs. Real Backend Separation
- **Executed Here (Isolated Frontend Prototype & Contracts):** React/TypeScript UI shell (`src/layouts/`, `src/screens/`), 5-role RBAC & branch guards (`src/core/auth.ts`), fail-closed flags/env validation (`src/core/config.ts`), scrubbed logger & crash recovery (`src/core/errors.ts`, `src/components/shared/ErrorBoundary.tsx`), resilience/idempotency/security guards (`src/core/resilience.ts`, `src/core/security.ts`), centralized policies, R1–R7 safeguards, P0–P2 backlog, versioned settings & legacy ID mapping helpers (`src/modules/`), and separated FastAPI client boundary (`src/api/apiClient.ts`).
- **Not Executed Here (Real Backend Repository Required):** FastAPI ASGI routes, PostgreSQL Row-Level Security, Alembic expand/backfill/validate/contract migrations, Redis commit-invalidated caching, real Cashfree/Brevo/Meta/Google OAuth callbacks, Render durable `SKIP LOCKED` workers, PostgreSQL concurrency tests, CI SBOM/dependency scans, and restore/rollback drills.

---

## Persistent 9-Phase Implementation Checklist

### Phase 1 — Target Repository Baseline, Branch Isolation & Scope Sign-Off (`PHASE-01` · Backlog `BL-01`)
- **Existing Prototype Files:** `docs/PRD_AND_ARCHITECTURE.md`, `docs/EXECUTION_TRACKER.md`, `docs/PROJECT_MEMORY.md`, `src/modules/moduleRegistry.ts`
- **Missing Target Modules:** PATHLAB rev 1.1 source repository & Git SHA, sanitized staging DB snapshot, isolated feature branch
- **Migrations / API:** Audit baseline Alembic sequence & sanitized rehearsal; map existing FastAPI routers, legacy IDs, and callbacks
- **Verification Gate & Rollback:** Recorded Git SHA + passing baseline + owner scope sign-off; zero DB writes so branch discard cleanly rolls back
- **Checklist:**
  - [x] Prototype baseline audit completed (`No .git` / `No PATHLAB repo` confirmed)
  - [ ] Real backend repo SHA recorded, sanitized migration dry-run passed, and owner reminder/entity/service scope resolved

### Phase 2 — Foundation: Schema, Identity Mapping, Branch RBAC, Settings & Outbox (`PHASE-02` · Backlog `BL-01`, `BL-02`)
- **Existing Prototype Files:** `src/core/auth.ts`, `src/core/config.ts`, `src/core/database.ts`, `src/core/errors.ts`, `src/core/resilience.ts`, `src/modules/sharedPolicies.ts`, `src/modules/implementationRoadmap.ts`, `src/workers/workerContracts.ts`
- **Missing Target Modules:** `alembic/versions/*_foundation_expand.py`, `app/core/db.py` + PostgreSQL RLS, `app/workers/outbox.py` + `webhook_inbox`
- **Migrations / API:** Additive `branches`, `branch_memberships`, `legacy_identity_mappings`, `versioned_branch_settings`, `immutable_audit_logs`, `outbox_events`, `webhook_inbox`, `idempotency_keys`; `API-01` (`/api/v1/identity/session`)
- **Verification Gate & Rollback:** Prototype helpers & guards verified; real backend requires legacy regression + RLS tests; rollback via feature flags + additive table downgrade
- **Checklist:**
  - [x] **Supported in Sandbox:** Role/branch scope (`auth.ts`), `PG{YYMMDD}_{12 HEX}` + legacy IDs (`sharedPolicies.ts`, `implementationRoadmap.ts`), `VersionedBranchSettings` (`implementationRoadmap.ts`), `IdempotencyStore` (`resilience.ts`), outbox/inbox contracts (`workerContracts.ts`) implemented & unit-tested
  - [ ] **Real Backend:** Execute additive Alembic migration, PostgreSQL RLS, and legacy PATHLAB regression suite

### Phase 3 — Login & Public Storefront (`PHASE-03` · Backlog `BL-04`)
- **Existing Prototype Files:** `src/layouts/WorkspaceLayout.tsx`, `src/layouts/Sidebar.tsx`, `src/layouts/TopBar.tsx`, `src/screens/OverviewScreen.tsx`
- **Missing Target Modules:** Responsive branch storefront templates, Google OAuth + 2-device/30d session manager, Redis catalogue cache
- **Migrations / API:** Expand `auth_sessions`, `branch_catalogue_items`, `public_inquiries`; `API-02` (`GET catalogue`), **OTP label-only until Phase 8**
- **Verification Gate & Rollback:** 2-device cap test, Redis commit-invalidation test, zero unverified claims/photos/map links; disable storefront flag & flush Redis keys
- **Checklist:**
  - [x] Prototype branch selector & unpublished-claims guard active
  - [ ] Real Google login, 2-device sessions, responsive storefront, and commit-invalidated Redis catalogue

### Phase 4 — Patient Portal, Family Grants, Capacity Booking & Cashfree (`PHASE-04` · Backlog `BL-03`)
- **Existing Prototype Files:** `src/api/apiClient.ts`, `src/modules/apiContracts.ts`, `src/modules/policyEngine.ts`, `src/screens/OperationsScreen.tsx`
- **Missing Target Modules:** FastAPI booking capacity service, Cashfree checkout & webhook verifier, family grant service
- **Migrations / API:** Expand `family_access_grants`, `appointment_slot_holds`, `bookings`, `payment_attempts`; `API-03`, `API-05`, QR & manual booking routes
- **Verification Gate & Rollback:** Real PostgreSQL concurrent lock tests & abandoned payment recovery drills; toggle `cashfreeCheckout=false` & reconcile pending holds
- **Checklist:**
  - [x] Prototype capacity, hold expiry, and fail-closed `apiClient` contracts verified
  - [ ] Real PostgreSQL concurrency locks, family grants, QR check-in, and Cashfree recovery

### Phase 5 — Queue & Recovery (`PHASE-05` · Backlog `BL-05`)
- **Existing Prototype Files:** `src/modules/policyEngine.ts`, `src/modules/safeguards.ts`, `src/workers/workerContracts.ts`
- **Missing Target Modules:** SSE queue streamer (`Last-Event-ID`), 5h refund reconciliation service, Render scheduler (doctor-unavailable timer & reminders)
- **Migrations / API:** Expand `queue_tokens`, `queue_events`, `refund_requests`, `payout_details_pending`; `API-06`, `API-07`, Call Next & doctor-unavailable routes
- **Verification Gate & Rollback:** 5h cutoff & mutual exclusion lock tests, zero PHI in public queue, worker crash-recovery drill; disable SSE/auto-jobs & poll manually
- **Checklist:**
  - [x] Prototype `T-01+` token, 5h refund, `Awaiting Payout Details`, and worker lease recovery verified
  - [ ] Live SSE `Last-Event-ID`, Call Next UI, and 5-hour background timer jobs

### Phase 6 — Clinical & Unified Lab (`PHASE-06` · Backlog `BL-06`)
- **Existing Prototype Files:** `src/core/security.ts`, `src/modules/moduleRegistry.ts`, `src/screens/OperationsScreen.tsx`
- **Missing Target Modules:** Doctor/Dietitian workspace, prescriptions, PATHLAB sample bridge, outsourced lab orders, private object storage adapter
- **Migrations / API:** Expand `clinical_consultations`, `signed_clinical_amendments`, `diagnostic_orders`, `outsourced_lab_orders`, `private_document_objects`; `API-04`
- **Verification Gate & Rollback:** Cross-patient IDOR rejection, Dietitian prescribing restrictions, independent clinical/financial state; disable `privatePdfDownloads` & keep legacy PATHLAB reports
- **Checklist:**
  - [x] Prototype IDOR download check & order/consultation separation verified
  - [ ] Real PATHLAB bridge, outsourced lab workflow, Dietitian workspace, and encrypted storage

### Phase 7 — Finance, CRM & POS (`PHASE-07` · Backlog `BL-07`, `BL-08`, `BL-11`)
- **Existing Prototype Files:** `src/core/errors.ts`, `src/modules/sharedPolicies.ts`, `src/modules/policyEngine.ts`
- **Missing Target Modules:** Separate branded PDF invoice generator, POS split-tender/cash register/settlement, CRM VIP/feedback/reporting services
- **Migrations / API:** Expand `invoices` (separate consultation/diagnostic series), `split_payment_tenders`, `cash_register_shifts`, `crm_consents`, `visit_feedback`
- **Verification Gate & Rollback:** Accountant-approved tax check, invoice separation check, RFC-4180 CSV test, gated optional modules; keep optional/campaign flags off
- **Checklist:**
  - [x] Prototype INR integer paise, invoice separation, CSV safety, feedback & consent policies verified
  - [ ] Real PDF invoices, split-tender POS, cash register settlement, and CRM reporting

### Phase 8 — External Integrations (`PHASE-08` · Backlog `BL-09`, `BL-10`)
- **Existing Prototype Files:** `src/core/config.ts`, `src/core/resilience.ts`, `src/modules/apiContracts.ts`
- **Missing Target Modules:** Meta/WhatsApp/SMS Brevo adapters, Authorized AI Tool Gateway, voice assistant, Google link verification, signed provider callbacks
- **Migrations / API:** Expand `provider_webhook_callbacks`, `notification_delivery_receipts`, `ai_tool_audit_log`; `API-08` + final OTP activation
- **Verification Gate & Rollback:** Zero-DB-access AI gateway test, zero PHI to unapproved providers, owner sign-off; flip `brevoNotifications`/`aiToolGateway` flags off
- **Checklist:**
  - [x] Fail-closed flags & timeout/circuit-breaker boundaries active
  - [ ] Verified Meta/SMS callbacks, AI/voice tool gateway, OTP activation, and Google link mapping

### Phase 9 — Release Gate (`PHASE-09` · Backlog `BL-12`)
- **Existing Prototype Files:** `docs/SEVEN_SCENARIO_AUDIT.md`, `docs/DELIVERY_BACKLOG.md`, `docs/IMPLEMENTATION_ROADMAP.md`, `src/screens/ContractScreen.tsx`, `tests/unit/engineeringSafeguards.test.ts`, `tests/security/securityInvariants.test.ts`
- **Missing Target Modules:** `.github/workflows/ci_release_gate.yml` (SBOM, pinned actions), live restore/rollback drills, production monitoring
- **Migrations / API:** Finalize contract-phase Alembic cleanups after expand/backfill validation & rollback rehearsal succeed
- **Verification Gate & Rollback:** All R1–R7 live staging audits pass, zero critical/high defects, zero skipped required tests, restore drill & owner approval; revert pinned Render tag & flags
- **Checklist:**
  - [x] Prototype R1–R7 & backlog regression tests passing in sandbox
  - [ ] Live R1–R7 audit, load/security suite, restore drill, migration rehearsal, and owner production rollout approval
