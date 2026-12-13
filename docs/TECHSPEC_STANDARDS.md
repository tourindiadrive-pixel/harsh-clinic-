# PRECURE Healthcare — Technical Standards (04_TECHSPEC.md)

**Document Status:** Proposed Technical Standards & Prototype Implementation (Production SLOs Unmeasured)  
**Source Contract:** `public/assets/aistudio/04_TECHSPEC_a09ab0a8.md`  
**Companion Contracts:** `docs/PRD_AND_ARCHITECTURE.md`, `docs/ARCHITECTURE.md`

---

## 1. Runtime & Persistence Standards
- **Backend Target:** Python / FastAPI, Pydantic validation, SQLAlchemy (or existing query layer), Alembic migrations, PostgreSQL constraints & Row-Level Security (RLS).
- **Frontend Strategy:** Baseline HTML/CSS/JS progressively enhanced; in AI Studio, isolated React + TypeScript prototype shell without silent framework/backend rewrites.
- **Migrations Policy:** `expand -> backfill -> validate -> contract` only after review; no destructive migration without approval.

## 2. Money, Timezone & Payment Reference Invariants
- **Money:** All monetary amounts stored and computed in **integer paise** (`100 paise = ₹1.00`) or `Decimal` with explicit rounding—never IEEE-754 floating-point rupee arithmetic. Display formatted as INR (`en-IN`).
- **Price & Tax Snapshots:** Server-side snapshots captured at checkout/order creation; diagnostic and consultation invoices remain strictly separate.
- **Timestamps & Business Dates:** All timestamps stored in **UTC**; clinical slots, queue sequences, and daily reports derive business dates in **`Asia/Kolkata`** (`IST`, `YYYY-MM-DD`).
- **Cashfree References:** Generated as `PG{YYMMDD}_{12 uppercase hex}` (using `Asia/Kolkata` date), unique per logical payment intent and reused across logical retries. Legacy PATHLAB payment references resolve unchanged.

## 3. Slots, Capacity & Queue Sequence
- **Capacity Formula:** `floor(30 / average_minutes)` per 30-minute window; longer visits require explicit consecutive window allocation.
- **Atomicity:** Slot booking executes in an atomic PostgreSQL transaction with row-level locks (`FOR UPDATE`) and capacity checks.
- **Queue Sequence:** Monotonic per `(doctor_id, asia_kolkata_business_date)` and **never reused after cancellation**.

## 4. Provider Timeouts, Retries, Circuit Breakers & Durable Jobs
- **Bounded HTTP Calls:** Every external provider HTTP call enforces configurable connect/read timeouts, bounded jittered retries strictly for safe/idempotent operations, and a circuit breaker.
- **Unknown Outcome Handling:** Never hold a PostgreSQL transaction open across provider HTTP; reconcile unknown provider outcomes asynchronously.
- **Outbox & Webhook Inbox:** Unique `event_key` per record with `scheduled_at`, `attempts`, `lease_until`, `next_attempt_at`, and `dead_letter` states. Provider acceptance is tracked separately from final delivery/settlement.

## 5. Private Documents, CSV Safety, Feature Flags & Observability
- **Private PDFs:** Generated server-side with escaped templates and **remote asset fetch disabled by default**; downloads use short-lived signed URLs authorized on every request.
- **CSV Export Security:** Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r` prefixes escaped).
- **Feature Flags:** Fail closed (`false`) whenever an integration is unconfigured or unreviewed.
- **Structured Errors & Scrubbing:** Every error returns a structured envelope with `correlation_id`; logs and error payloads scrub PII, tokens, secrets, and clinical data.

## 6. Proposed SLO Targets (Unmeasured — Not Production Claims)
- **Read p95 Latency Target:** `< 500 ms`
- **Mutation p95 Latency Target (excluding provider checkout):** `< 1,000 ms`
- **Availability Target:** `99.9%` monthly
- **Recovery Targets:** `RPO 24h` / `RTO 4h` subject to managed backup and restore validation.
- *Compliance note: None of these SLOs may be claimed as achieved until measured in production.*
