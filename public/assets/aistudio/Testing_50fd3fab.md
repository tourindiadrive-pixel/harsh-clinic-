# Test matrix
Use synthetic records, disposable PostgreSQL with actual constraints/RLS, provider sandbox and mocked faults. Record command, environment, SHA, expected/actual and artifact. Never call production refund or send real patient messages in tests.
| Test | Expected |
|---|---|
| T01 concurrent capacity 1, 20 parallel requests | only one active reservation; others 409 |
| T02 payment after hold expired and slot filled | no overbooking; reconciliation/refund workflow |
| T03 callback replay/out-of-order/invalid signature | one ledger effect; invalid rejected |
| T04 cancel exactly 5h vs 4h59m | full eligible paid refund vs zero auto |
| T05 doctor unavailable, competing reschedule/refund | one outcome; timer survives restart |
| T06 cash refund without payout details | awaiting details, not refunded |
| T07 double click Call Next | one transition, unique token |
| T08 family/shared phone and staff other branch | unauthorized access denied |
| T09 third device and 30-day inactivity | oldest revoked, expired session denied |
| T10 lab order duplicate and report unauthorized | one order, private report |
| T11 invoice split cash/UPI, partial refund | exact paise reconciliation and credit note |
| T12 CRM CSV formula text and VIP opt-out | safe CSV, excluded recipients |
| T13 review non-completed/duplicate/abusive | reject or moderation; accurate aggregate |
| T14 worker kill during send | lease recovery; no duplicate logical notification |
| T15 provider timeout/429/500 | bounded response, retry/fallback, no false success |
| T16 agent injection/wrong patient/stale confirmation | reject, no mutation |
| T17 mobile widths/keyboard | no clipping, usable forms and clear focus |
| T18 legacy migration/restore | matching counts, totals, IDs/URLs |
| T19 inquiry validation and toast | durable record, accurate success or error |
| T20 60/30 minute reminders, delay and 30-day recall | correct policy, consent, no duplicate |
Run baseline regression for registration, corporate billing, QR, refunds, existing reports, AI, notifications and accounts. Load test peak capacity and queue reconnect. Release gates: all required cases pass or explicit documented non-release scope; no fake skip. External approvals and live sandbox callback evidence separate.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
