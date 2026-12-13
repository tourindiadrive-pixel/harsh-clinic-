# Engineering practices and seven-scenario audit
Audit frontend, API, DB/migrations, worker and third-party integrations for every scenario. Record actual file:line, severity, reproduction, fix, regression test, commit and evidence. No app repo supplied, therefore all findings currently NOT VERIFIED.
| ID | Scenario | Required control / proof |
|---|---|---|
| R1 | Payment failed/pending/abandoned | close browser during checkout; signed webhook or polling reconciles, retry same logical attempt, expired hold handled without overbooking |
| R2 | Refund/cancellation | partial/full, five-hour boundary, duplicate/out-of-order refund events, failed refund and ledger balance, cash payout missing details |
| R3 | Race/slot/stock | parallel online/walk-in/agent requests, DB row lock/conditional allocation, unique constraint, inventory cannot go negative |
| R4 | Runtime crash | exception middleware, safe errors, unhandled promise checks, frontend recovery boundary or equivalent, worker crash/restart recovery |
| R5 | API timeouts | simulate slow Cashfree/email/WhatsApp/AI, explicit connect/read timeout, backoff/circuit breaker, core flow not blocked by notification |
| R6 | Idempotency | double-click UI and repeated HTTP/webhooks, body hash mismatch rejected, no duplicate booking/charge/refund/order |
| R7 | Security/abuse | role/branch/family RLS, IDOR, XSS/SQLi, CSRF/CORS, secrets scan, rate limit, bot controls, signed webhooks and private downloads |

Cashfree event names must match its current official contract; user-provided refund.processed/refund.failed examples are not assumed literal Cashfree names. Test actual provider event mapping. Use transaction boundaries, no external HTTP inside lock, durable jobs, dead-letter and reconciliation. Code review for all migrations and financial changes. CI lint/type checks where applicable, unit, integration, real PostgreSQL concurrency, E2E, security and load tests. Pin dependencies/actions, SBOM, dependency scan, protected branches. Backups and restore drill, rollback rehearsal and sanitized evidence. Block release for critical/high unresolved security, money or data-integrity defects and required skipped tests.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
