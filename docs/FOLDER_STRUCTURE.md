# PRECURE Healthcare — Repository & Runtime Folder Structure

**Document Status:** Runtime-Adapted Layout Mapping `folder_structures.md` (No Empty Placeholders)  
**Source Contract:** `public/assets/aistudio/folder_structures_08606ac4.md`

---

## 1. Adaptation Principle
Per `folder_structures.md`, existing files are adapted to the actual runtime rather than creating empty Python/Alembic placeholder stubs inside a Vite/TypeScript sandbox. Every directory in this repository contains active, verified code, tests, or contracts.

---

## 2. Active AI Studio Runtime Layout ↔ Target FastAPI Repository Mapping

| Responsibility Boundary | Active AI Studio Runtime Path | Target FastAPI + Render Repo Path | Purpose & Invariant |
| :--- | :--- | :--- | :--- |
| **Layouts** | `src/layouts/` (`WorkspaceLayout.tsx`, `Sidebar.tsx`, `TopBar.tsx`) | `app/templates/` + frontend shell | Application shell, branch scope selector, role preview |
| **Screens** | `src/screens/` (`OverviewScreen.tsx`, `ArchitectureScreen.tsx`, `OperationsScreen.tsx`, `ContractScreen.tsx`) | `app/templates/` / progressive JS views | Distinct functional screens consuming shared modules |
| **Shared Components** | `src/components/shared/` (`TableCard.tsx`) | `app/templates/partials/` / shared UI | Reusable single-elevation components |
| **Core: Config, Auth, Errors, DB** | `src/core/` (`config.ts`, `auth.ts`, `errors.ts`, `database.ts`) | `app/core/` + `alembic/versions/` | Env validation, fail-closed flags, 5-role RBAC, scrubbing, Alembic contract |
| **Business Modules & Contracts** | `src/modules/` (`sharedPolicies.ts`, `moduleRegistry.ts`, `apiContracts.ts`) | `app/modules/` (`identity/`, `branches/`, `catalogue/`, `appointments/`, `queue/`, `clinical/`, `laboratory/`, `payments/`, `refunds/`, `billing/`, `crm/`, `campaigns/`, `feedback/`, `staff/`, `finance/`, `inventory/`, `notifications/`, `agents/`, `integrations/`) | Shared booking/payment/date policies imported once, never duplicated |
| **API Clients** | `src/api/` (`apiClient.ts`) | Frontend HTTP/SSE gateway | Bounded timeouts, `Idempotency-Key`, correlation IDs, fail-closed boundary |
| **Workers & Integrations** | `src/workers/` (`workerContracts.ts`) | `app/workers/` (`outbox`, `reconciliation`, `scheduler`) + `app/modules/integrations/` | `SKIP LOCKED` + lease contracts; Cashfree/Brevo/Storage adapters separate from rules |
| **Domain Types** | `src/types/` (`domain.ts`) | Pydantic schemas per `app/modules/*/schemas.py` | Strictly typed single-org two-branch contracts |
| **Tests** | `tests/unit/`, `tests/security/` | `tests/unit/`, `tests/integration/`, `tests/e2e/`, `tests/security/` | Synthetic fixture unit & security invariant suites |
| **Docs & Env** | `docs/`, `.env.example` | `docs/`, `.github/workflows/`, `.env.example` | Markdown contracts and non-secret env variable names |

---

## 3. Rules Preserved Without Duplication
- **Zero Duplicate Logic:** `src/modules/sharedPolicies.ts` is the single source for integer-paise INR formatting, UTC/`Asia/Kolkata` business dates, `floor(30 / avg)` capacity, and `PG{YYMMDD}_{12 HEX}` / legacy reference validation.
- **Provider Isolation:** External adapters (`CASHFREE_ADAPTER`, `BREVO_ADAPTER`, `PRIVATE_STORAGE_ADAPTER`) remain separated from domain business rules in `src/workers/workerContracts.ts`.
- **Private Reports Outside Public Static:** `PRIVATE_DOCUMENT_POLICY` and `DATABASE_MIGRATION_CONTRACT` enforce private object storage outside `public/` static directories with per-request authorized short-lived signed URLs.
