# PRECURE Healthcare — Eight-Phase Delivery Workflow (`09_Phases.md`)

**Source Contract:** `09_Phases.md` (aligned to PATHLAB rev 1.1 baseline & `00_MASTER.md`)  
**Canonical Code Source:** `src/modules/deliveryPhases.ts` (`EIGHT_PHASE_WORKFLOW`, `SEPARATELY_APPROVED_OPTIONAL_MODULES`, `evaluatePhaseExitGate`, `validateEightPhaseWorkflow`)  
**Completion Rule:** No phase may be marked complete without actual implementation and exit-gate verification. Dependencies remain sequential (`01` → `08`), while independent UI and contract-test work proceeds in parallel against typed API/domain contracts with unfinished production features disabled behind fail-closed feature flags.

---

## Eight-Phase Matrix (All Exit Gates Currently Incomplete / Blocked)

| Phase | Sequential Dependency | Deliverables | Acceptance Tests | Exit Gate | Status & Active Blockers |
|---|---|---|---|---|---|
| **01 Foundation** (`DP-01`) | None | Baseline SHA & legacy map, 2-branch model, additive Alembic migrations, domain policies, PG/legacy identifiers, outbox/inbox | Policy/identifier/error unit tests; legacy PATHLAB regression; RLS & migration rehearsal | `legacy regression + RLS + migration rehearsal` | **Incomplete** — Missing PATHLAB rev 1.1 repo, Git SHA, staging DB; Vaishali Nagar legal entity/service scope unconfirmed |
| **02 Login** (`DP-02`) | `01 Foundation` | Google sign-in, patient registration, 5-role routing, 2-device/30d session rules, OTP placeholder label only, responsive storefront shell | Parallel role-routing UI tests; identity/session E2E | `identity/session E2E` | **Incomplete** — FastAPI session/OAuth backend & Redis unavailable; unverified photos/ratings/map link withheld |
| **03 Patient & booking** (`DP-03`) | `02 Login` | Family grants, branch catalogue, QR check-in, 30m availability capacity, manual booking, Cashfree 30%/100%/busy-slot | Fail-closed `apiClient` & capacity tests; concurrent slot locks & Cashfree recovery tests | `concurrent slots and payment reconciliation` | **Incomplete** — `cashfreeCheckout` flag fail-closed; live Cashfree keys/webhooks & PostgreSQL concurrency env unavailable |
| **04 Queue & recovery** (`DP-04`) | `03 Patient & booking` | Live queue (`T-01+` SSE `Last-Event-ID`), Call Next, reminder/delay jobs, 5h cancellation/refund & doctor-unavailable timer | 5h cutoff, mutual exclusion, `Awaiting Payout Details` & queue privacy tests; crash/timer/race suite | `crash, timer and race tests` | **Incomplete** — `sseLiveQueue`/`brevoNotifications` flags fail-closed; Render worker & owner reminder approval pending |
| **05 Clinical & lab** (`DP-05`) | `04 Queue & recovery` | Doctor/Dietitian scoped workspace, credential-bounded prescriptions, diagnostic orders, PATHLAB sample/report flow, private PDFs | Private PDF IDOR & clinical/financial separation tests; clinician auth & PATHLAB regression | `clinical authorization and lab regression` | **Incomplete** — `privatePdfDownloads`/`optionalClinicalModules` flags fail-closed; legacy PATHLAB engine & private storage unprovisioned |
| **06 Finance & extensions** (`DP-06`) | `05 Clinical & lab` | POS, split tender, separate invoices, CRM, VIP, formula-safe CSV, reviews, attendance, settlement | Integer-paise, CSV formula-injection & consent gate tests; ledger & consent suite | `ledger and consent tests` | **Incomplete** — Accountant tax rates unverified; optional inventory/payroll/insurance/pharmacy/specialty separately unapproved |
| **07 Final integrations** (`DP-07`) | `06 Finance & extensions` | Two-way WhatsApp, live OTP, voice assistant, AI/MCP Authorized Tool Gateway, Google integration | Fail-closed flags, rate-limit/SSRF/HMAC & zero-PHI tests; approved provider sandbox & delivery evidence | `approved providers, sandbox and delivery evidence` | **Incomplete** — `brevoNotifications`/`aiToolGateway` flags fail-closed; Meta/Brevo/AI terms & Google link unverified |
| **08 Release** (`DP-08`) | `07 Final integrations` | R1–R7 fixes, full regression, security/load tests, backup/restore drill | R1–R7 prototype unit/security suite; live staging audit, load/security & restore/rollback evidence | `approved release decision` | **Incomplete** — Missing target repo, live PostgreSQL/Redis/Render staging, CI SBOM/dependency scan, and owner rollout sign-off |

---

## Separately Approved Optional Extensions (`SEPARATELY_APPROVED_OPTIONAL_MODULES`)
All five optional module groups remain **unapproved and inactive** (`ownerApproved: false`, `activatedInProduction: false`) until separately authorized:
- `Inventory` · `Payroll` · `Insurance` · `Pharmacy` · `Specialty Clinical Modules`

## Parallel UI Track & Production Merge Rule
- Independent UI and contract-test development (`DP-01`–`DP-07`) remains unblocked against `src/modules/apiContracts.ts`, `src/modules/moduleRegistry.ts`, and `src/api/apiClient.ts` while backend integrations are pending.
- No production merge (`productionMergeAuthorized: false`) and no unfinished production feature flag activation are permitted until all prerequisite exit gates pass and the owner authorizes rollout.
