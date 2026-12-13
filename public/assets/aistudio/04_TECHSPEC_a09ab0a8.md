# Technical specification
- Backend Python/FastAPI, Pydantic validation, SQLAlchemy or existing query layer, Alembic migrations, PostgreSQL constraints/RLS. Existing frontend HTML/CSS/JS; progressively enhance, no framework rewrite without approval.
- Money integer paise or Decimal with explicit rounding; INR display, UTC storage and Asia/Kolkata business dates. Server-side price/tax snapshots. Cashfree reference PG{YYMMDD}_{12 uppercase hex}, unique and reused for logical retry. Legacy references resolve unchanged.
- Slots capacity floor(30 / average minutes), longer visits explicit windows; atomic transaction with row lock and capacity checks. Queue sequence per doctor/business date; no reuse after cancellation.
- HTTP provider calls bounded by configurable connect/read timeout, retry only safe operations with jitter, circuit breaker, reconciliation on unknown outcomes. Never hold DB transaction across provider HTTP.
- Outbox and inbox unique event keys; scheduled_at, attempts, lease_until, next_attempt_at, dead-letter. Provider acceptance distinct from delivery.
- Private PDFs generated server-side, escape templates, no remote asset fetch by default; signed short-lived downloads authorized on each request. CSV protects against formula injection.
- Proposed SLOs for validation: p95 read <500 ms and mutation <1 s excluding provider checkout, 99.9% monthly availability target, RPO 24h/RTO 4h initial targets subject to backup and restore validation. No claims until measured.
- Feature flags fail closed for unconfigured integrations, migrations expand/backfill/validate/contract only after review. Structured errors and correlation IDs; scrub PII, tokens, clinical data.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
