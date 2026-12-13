# PRECURE Healthcare — Master Release & Readiness Tracker (S18)

**Target Branch:** `arena/7e8b9ef9-harsh-clinic`  
**Pull Request:** PR #1  
**Execution Phase:** S18 — Controlled Staging & Release Readiness Pass  
**Source Baseline:** PATHLAB Enterprise Development Specification rev 1.1 & PRECURE clinic details  
**Status:** Staging Readiness Pass Prepared; Production/Staging Credentials & Live Providers Fail-Closed until Provisioned.

---

## 1. Executive Summary & Verification Scope
This tracker coordinates the controlled staging and release readiness pass for PRECURE Healthcare. All frontend screens, core policy engines, safeguards, test suites, API contracts, AI receptionist workflows, and database schema contracts are fully implemented in the frontend sandbox and verified via 74/74 passing unit & security tests. However, as mandated by engineering governance, all 18 infrastructure/backend integration gates remain **NOT_VERIFIED** until live staging credentials, PostgreSQL/Supabase, Redis, Cashfree, Brevo, and Render environments are provisioned and executed by the authorized release owner.

---

## 2. Gate-by-Gate Verification Matrix Summary (`tests/not-verified.json`)
| Gate ID | Category | Status | Required Credentials / Services | Verification Command / Harness |
|---|---|---|---|---|
| **CATALOGUE** | Catalogue & Branch Scope | NOT_VERIFIED | PostgreSQL, Redis | `pytest backend/tests/test_catalogue.py` |
| **T18** | Legacy PATHLAB Migration | NOT_VERIFIED | Source DB DSN, Target DSN | `python -m backend.migrations.legacy_import` |
| **T02** | Cashfree Payment Hold Expiry | NOT_VERIFIED | Cashfree API Credentials | `pytest backend/tests/test_payments.py` |
| **T03** | Webhook Replay & Signature | NOT_VERIFIED | Cashfree Webhook Secret | `pytest backend/tests/test_webhooks.py` |
| **T05** | Doctor Unavailability Lock | NOT_VERIFIED | PostgreSQL Row Lock | `pytest backend/tests/test_pessimistic_lock.py` |
| **T11** | Invoice Split Tender & Paise | NOT_VERIFIED | PostgreSQL Ledger | `pytest backend/tests/test_invoices.py` |
| **T07** | Atomic Call Next Queue Lock | NOT_VERIFIED | PostgreSQL Row Lock | `pytest backend/tests/test_queue.py` |
| **QR** | Queue Sequencing & Ahead Count | NOT_VERIFIED | PostgreSQL DB | `pytest backend/tests/test_queue.py` |
| **SSE** | Live Queue SSE Stream | NOT_VERIFIED | Redis Broker | `pytest backend/tests/test_sse.py` |
| **T09** | Device Sessions & Inactivity | NOT_VERIFIED | JWT & Session DB | `pytest backend/tests/test_auth.py` |
| **T10** | Private Storage & IDOR Guard | NOT_VERIFIED | AWS S3 / Private Bucket | `pytest backend/tests/test_security.py` |
| **T13** | Feedback Moderation Gate | NOT_VERIFIED | PostgreSQL DB | `pytest backend/tests/test_feedback.py` |
| **T14** | Worker Lease Crash Recovery | NOT_VERIFIED | Redis / Celery | `pytest backend/tests/test_workers.py` |
| **T20** | Reminders, Delay & Recall | NOT_VERIFIED | Brevo & WhatsApp API | `pytest backend/tests/test_notifications.py` |
| **T16** | AI Agent & MCP Tool Gateway | NOT_VERIFIED | Gemini API & MCP Gateway | `pytest backend/tests/test_mcp_gateway.py` |
| **BILLING** | Corporate Billing & Tax | NOT_VERIFIED | Accountant Approval Flag | `pytest backend/tests/test_billing.py` |
| **LOAD** | Concurrency & Load Testing | NOT_VERIFIED | Locust & PostgreSQL Pool | `locust -f load_tests/locustfile.py` |
| **RELEASE** | Staging Smoke & Rollback | NOT_VERIFIED | Render Deploy Hook & Alembic | `alembic upgrade head && pytest` |

---

## 3. Pre-Merge & Staging Deployment Readiness Checklist
- [x] Codebase successfully compiles (`tsc --noEmit`) and lints with 0 errors.
- [x] All 74 unit, policy, security, and responsive test cases pass (`npm test`).
- [x] Frontend contracts, API models, DB schemas (`docs/database_migration_v1.1.sql`), and runbooks (`docs/RELEASE_RUNBOOK.md`) are fully documented.
- [ ] Staging environment variables injected into Render / production runner.
- [ ] Alembic migration `alembic upgrade head` executed against staging PostgreSQL instance.

---
*Refer to `docs/RELEASE_RUNBOOK.md`, `docs/tracking/S18.md`, and `tests/not-verified.json` for detailed staging execution instructions.*
