# PRECURE Healthcare — Modular Application Architecture (02_Architecture.md)

**Document Status:** Proposed Target Architecture & AI Studio Runtime Separation Contract (Implementation Not Verified)  
**Source Contract:** `02_Architecture.md` + `00_MASTER_11cb9cb0.md` + `PRD_8e81e934.md`  
**AI Studio Runtime Status:** This preview environment runs a Vite/React TypeScript frontend only. The target **FastAPI + PostgreSQL/Supabase + Redis + Alembic + Durable Worker** backend cannot run inside this Node/Vite sandbox and is **not** replaced with Firebase or Node.js/Express.

---

## 1. Architectural Decisions & Non-Negotiable Principles

1. **Target Stack Preserved:**
   - **Frontend:** Baseline HTML/CSS/JS (represented here as a clearly separated React/TypeScript prototype shell; React component names requested by user are logical UI modules).
   - **Backend Modular Monolith:** **FastAPI** (Python) exposing shared domain services (`api/services/*`).
   - **Authoritative Database & Migrations:** **PostgreSQL / Supabase** managed via **Alembic** schema migrations.
   - **Cache & Short-Lived Coordination:** **Redis** used strictly for public catalogue caching (invalidated immediately after DB commit) and short-lived coordination—**never** as the sole booking lock. Health and financial records are **never** public-cached.
   - **Payments & Private Storage:** **Cashfree** (with server-side verification & verified webhook inbox) and **Private Object Storage** (diagnostic reports, branded PDF invoices).
   - **Notifications & Real-Time:** **Brevo** (Email / WhatsApp / SMS via durable outbox worker) and **SSE (`Server-Sent Events`)** queue updates supporting `Last-Event-ID` reconnect and authorized snapshots.
   - **Deployment & CI/CD:** **Render** (separate Web Service and Durable Background Worker), managed DB backups, private storage, TLS, separate development/staging/production credentials, and **GitHub Actions**.
2. **Single Organization, Shared Domain Services (Zero Duplicate Business Logic):**
   - Public/Patient storefront, Staff/Doctor/Admin portals, Voice, and WhatsApp channels **all call the same FastAPI shared domain services**.
   - Every operational record carries `branch_id` (`jhotwara-clinic` or `vaishali-nagar-centre`) under the single organization (`org-precure-healthcare`), with membership and role checks enforced on every operation.
3. **AI Isolation via Authorized Tool Gateway:**
   - AI chat/voice agents **never** access PostgreSQL directly; they invoke FastAPI shared services strictly through an **Authorized Tool Gateway** enforcing user permissions, audit logging, and non-diagnostic/non-prescriptive rules.
4. **Durable Background Execution:**
   - The background worker claims jobs using leases and PostgreSQL `SELECT ... FOR UPDATE SKIP LOCKED`, processes a transactional **outbox** (Brevo notifications, Cashfree follow-ups) and verified **webhook inbox** (Cashfree events), and enforces bounded retries with dead-letter queues.
5. **Strict Runtime Separation in AI Studio:**
   - Because this AI Studio environment is Node/Vite-based, all FastAPI endpoints, PostgreSQL/Alembic repositories, Redis coordination, Cashfree webhooks, and worker loops are captured as **explicit TypeScript API & layer contracts** (`src/contracts/apiContracts.ts`, `src/contracts/architectureLayers.ts`) and an isolated **Frontend Service Gateway** (`src/services/apiGateway.ts`) using synthetic data—never silently substituting Node.js/Express or Firebase.

---

## 2. Modular Layer Separation

```text
[Frontend Prototype / HTML-CSS-JS]  ──HTTP/JSON + SSE──▶  [FastAPI Modular Monolith]
  • src/components/* (UI Modules)                           ├── auth/       (JWT/Session, 5 Roles, 2-Device Cap, 30d Inactivity)
  • src/services/apiGateway.ts                              ├── services/   (Shared Domain Logic: Appointments ≠ Diagnostic Orders)
  • src/contracts/apiContracts.ts                           ├── db/         (PostgreSQL/Supabase SQLAlchemy + Alembic Migrations)
                                                            ├── cache/      (Redis Public Catalogue Cache + Commit Invalidation)
                                                            ├── payments/   (Cashfree Checkout, Split POS, 5h Refunds, Webhook Inbox)
                                                            ├── clinical/   (Doctor & Scope-Limited Dietitian, Reused PATHLAB Orders)
                                                            ├── storage/    (Private Object Storage for Reports & Branded PDFs)
                                                            ├── sse/        (SSE Queue Updates with Last-Event-ID + Snapshot)
                                                            └── ai_gateway/ (Authorized Tool Gateway; Zero Direct DB Access)
                                                                   │
                                                                   ▼ (Transactional Outbox + Webhook Inbox in PostgreSQL)
                                                            [Render Durable Worker]
                                                              ├── Lease + SKIP LOCKED Job Claimer
                                                              ├── Brevo Dispatcher (Email / WhatsApp / SMS)
                                                              └── Retry & Dead-Letter Handler
```

### Layer Responsibilities
| Layer | Target Module Path (Python/FastAPI Repo) | Responsibility | Strict Boundary |
| :--- | :--- | :--- | :--- |
| **1. Frontend** | `frontend/` (AI Studio: `src/components/`, `src/services/`) | Presentation, client validation, branch/role UX, SSE consumption | Never contains authoritative pricing, tax, lock, or payment truth |
| **2. API Services** | `app/api/routes/` + `app/services/` | Single shared business-logic layer for Web, Staff, Voice, WhatsApp | Zero duplicate booking/billing/refund logic across channels |
| **3. Authentication** | `app/auth/` | 5-role RBAC, branch membership checks, 2-device limit, 30-day inactivity | Enforced on every API route, SSE stream, and AI tool call |
| **4. Database Access** | `app/db/` + `alembic/` | Authoritative PostgreSQL/Supabase state, row locks, outbox/inbox tables | Only layer permitted to mutate state; AI cannot bypass this layer |
| **5. Payments** | `app/payments/` | Cashfree orders (30%/100%/busy-slot), offline cash auth, 5h refunds, separate invoices | Webhook inbox verifies Cashfree signatures before state transition |
| **6. Clinical Operations** | `app/clinical/` | 30-min practitioner slots, Dietitian scoping, reused PATHLAB lab orders/reports | Diagnostic orders & appointments separate; no AI diagnosis/Rx |
| **7. Notifications** | `app/notifications/` | Transactional outbox intents for Brevo (Email/WhatsApp/SMS) & reminders | Delivery status reflects real Brevo callbacks; 60m vs 30m gated |
| **8. Background Workers** | `app/workers/` (Render Worker) | Lease-based `SKIP LOCKED` job execution, retries, dead-lettering | Runs in dedicated Render worker process, separate from web API |
| **9. AI Tool Gateway** | `app/ai_gateway/` | Scoped, audited tool invocation delegating to `app/services/` | Zero direct DB access; strictly non-clinical assistance |
