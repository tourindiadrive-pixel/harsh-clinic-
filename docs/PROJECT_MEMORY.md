# PRECURE Healthcare — Project Memory

**Last Verified:** 2026-12-12  
**Workspace Mode:** Isolated Frontend Prototype & Backend Contract Blueprint (Node v22 / Vite / React 19 / TypeScript)  
**Git SHA / Legacy Repo Status:** Not a git repository (`git status` fails); no existing PATHLAB rev 1.1 codebase or database migrations exist in this workspace. `free-for-dev` is not target code.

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
