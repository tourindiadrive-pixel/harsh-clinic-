# PRECURE Healthcare — Dependency-Based Delivery Backlog (`Plan.md`)

**Source Contract:** `Plan_d7f439f0.md` (governed by `00_MASTER.md` & `PRD.md`)  
**Canonical Code Source:** `src/modules/deliveryBacklog.ts` (`DELIVERY_BACKLOG`, `DELIVERY_MEASUREMENT_AND_COST_POLICY`, `validateDeliveryBacklog`)  
**Status:** Proposed dependency-ordered backlog; implementation in target FastAPI/PostgreSQL repo remains **NOT VERIFIED** (no backend repository supplied).

---

## Dependency Progression
`Actual Repository & Baseline` → `Identity / Data` → `Booking / Payment` → `Queue / Recovery` → `Clinical / Lab` → `Finance / CRM` → `Final Integrations (P2)` → `Release Gate`  
*(Parallel Safe Track: Public Storefront & Branch Catalogue UI `BL-04` may proceed against approved contracts in parallel, withholding unverified media/claims and gating live checkout on `BL-03`.)*

---

## Prioritized Backlog (`P0` → `P1` → `P2`)

### P0 — Legacy Data, Security, Identity, Booking, Payments, Clinical Reports & Release Reliability
1. **`BL-01` (Stage 1: Repo & Baseline · Modules: `MOD-04`, `MOD-07` · Depends on: `None`)**
   - **Acceptance Criteria:** Locate actual FastAPI + PATHLAB rev 1.1 repository, record baseline Git SHA, verify baseline tests, follow additive expand/backfill/validate/contract Alembic migrations, confirm Vaishali Nagar legal entity & service availability.
2. **`BL-02` (Stage 2: Identity & Data · Modules: `MOD-02`, `MOD-08` · Depends on: `BL-01`)**
   - **Acceptance Criteria:** Enforce 5 primary roles (`Super Admin`, `Admin`, `Staff`, `Doctor` + scoped Dietitian, `Patient`), PostgreSQL RLS branch/patient isolation (zero IDOR), 2-active-device cap, 30-day inactivity timeout, immutable audit log, zero secrets/PHI in logs.
3. **`BL-03` (Stage 3: Booking & Payment · Modules: `MOD-01`, `MOD-05` · Depends on: `BL-02` · Flag: `cashfreeCheckout`)**
   - **Acceptance Criteria:** Atomic `floor(30/avg)` slot locking (expired holds never overbook), Cashfree 30%/100%/busy-slot advance (`PG{YYMMDD}_{12 HEX}` + legacy refs), signed webhook inbox + abandoned checkout reconciliation, body-hash idempotency (`409` on mismatch).
4. **`BL-05` (Stage 4: Queue & Recovery · Modules: `MOD-02`, `MOD-07` · Depends on: `BL-03` · Flag: `sseLiveQueue`)**
   - **Acceptance Criteria:** Per-practitioner/IST-day `T-01+` tokens, actual waiting count (zero PHI on public boards), SSE `Last-Event-ID` reconnect, 5-hour refund cutoff & doctor-unavailability mutual exclusion under lock, `Awaiting Payout Details` cash gate, durable worker lease recovery.
5. **`BL-06` (Stage 5: Clinical & Lab · Modules: `MOD-03`, `MOD-04` · Depends on: `BL-02`, `BL-05` · Flag: `privatePdfDownloads`)**
   - **Acceptance Criteria:** Reuse existing PATHLAB diagnostic lab workflows separately from appointments, enforce scope-limited Dietitian prescribing boundary and signed amendments independent of billing, serve private report/invoice PDFs from outside public static dirs via authorized short-TTL URLs.
6. **`BL-07` (Stage 6: Finance & POS · Modules: `MOD-05`, `MOD-07` · Depends on: `BL-03`, `BL-06`)**
   - **Acceptance Criteria:** Manual booking, check-in, split payments, and offline staff cash logged with staff identity; strictly separate branded Consultation vs. Diagnostic PDF invoices with integer-paise snapshots and accountant-verified tax rules (no blanket GST); corporate billing reconciliation.
7. **`BL-12` (Stage 8: Release Gate · Modules: `MOD-01`–`MOD-08` · Depends on: `BL-01`, `BL-02`, `BL-03`, `BL-05`, `BL-06`, `BL-07`)**
   - **Acceptance Criteria:** Pass R1–R7 reliability audit on live PostgreSQL/FastAPI staging with zero skipped required tests, pass CI lint/type/SBOM/dependency scans, complete backup/restore & rollback drills, obtain owner sign-off on spend/tax/claims/reminder conflict/rollout.

### P1 — Public Storefront, CRM, Feedback, CSV, Analytics & Approved Notifications
8. **`BL-04` (Parallel Track · Module: `MOD-01` · Depends on: `None` against approved contracts; checkout gated on `BL-03`)**
   - **Acceptance Criteria:** Public Jhotwara & Vaishali Nagar catalogue/prices served via commit-invalidated Redis cache (zero health/finance caching), unverified photos/ratings/credentials/map link withheld until verified.
9. **`BL-08` (Stage 6: CRM & Analytics · Modules: `MOD-02`, `MOD-06` · Depends on: `BL-06`, `BL-07`)**
   - **Acceptance Criteria:** 1 feedback per completed visit (privacy/abuse moderation only), explicit marketing consent/opt-out, >30-day recall gated on patient consent + clinician appropriateness, RFC-4180 formula-safe CSV restricted to authorized roles, branch KPIs without unconsented patient-level marketing analytics.
10. **`BL-09` (Stage 6: Notifications · Module: `MOD-08` · Depends on: `BL-05`, `BL-08` · Flag: `brevoNotifications` · Owner Approval Required)**
    - **Acceptance Criteria:** Durable outbox isolates Brevo Email/WhatsApp/SMS timeouts from bookings; 60m reminder vs 30m queue resolution & delay threshold require owner approval; delivery tracked separately from acceptance.

### P2 — Optional & AI Integrations (Strictly Behind Fail-Closed Feature Flags)
11. **`BL-10` (Stage 7: Conversational WhatsApp & AI Voice · Module: `MOD-08` · Depends on: `BL-05`, `BL-09` · Flag: `aiToolGateway`)**
    - **Acceptance Criteria:** Fail closed behind `VITE_FF_AI_TOOL_GATEWAY=false`; uses Authorized Tool Gateway over shared FastAPI services (zero direct DB access, zero diagnosis/Rx, zero PHI in free-tier AI requests).
12. **`BL-11` (Stage 7: Optional Clinical, Inventory & Staff Targets · Modules: `MOD-03`, `MOD-05`, `MOD-06` · Depends on: `BL-06`, `BL-07` · Flag: `optionalClinicalModules`)**
    - **Acceptance Criteria:** Fail closed behind `VITE_FF_OPTIONAL_CLINICAL_MODULES=false` until clinical review & owner sign-off; non-negative stock checks; lawful targets/tips never incentivize unnecessary care or referrals.

---

## Cost Strategy, Owner Approval Gates & Measurement Metrics
- **Cost & Infrastructure Reuse:** Reuse existing PATHLAB infrastructure first; free tiers allowed for development only where suitable; production budgets scale with verified volume and healthcare privacy obligations.
- **Owner Approval Gates:** Provider spend, tax configuration, verified medical/service claims, 60-minute vs. 30-minute reminder conflict resolution, and production rollout require explicit owner sign-off.
- **Measured Metrics:** Booking conversion, actual IST wait time, notification delivery rate, payment/refund reconciliation accuracy, and structured error rate—with **zero patient-level marketing analytics without explicit consent**.
