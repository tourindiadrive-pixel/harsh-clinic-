# PRECURE Healthcare — Execution Tracker

**Phase:** 13 — Complete 24-Route Application Screen Registry (`11_SCREENS.md`)  
**Last Updated:** 2026-12-12  
**Workspace Mode:** Isolated Frontend Prototype + Backend API/Policy Contracts (Synthetic Data Only; No Git SHA / No Legacy PATHLAB Repo)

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
