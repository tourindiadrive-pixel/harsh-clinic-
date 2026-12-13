# Entity relationships
```mermaid
erDiagram
 ORGANIZATION ||--o{ BRANCH : contains
 ACCOUNT ||--o{ MEMBERSHIP : grants
 BRANCH ||--o{ MEMBERSHIP : scopes
 ACCOUNT ||--o{ FAMILY_GRANT : authorizes
 PATIENT ||--o{ FAMILY_GRANT : subject
 BRANCH ||--o{ SLOT : hosts
 PRACTITIONER ||--o{ SLOT : serves
 SLOT ||--o{ APPOINTMENT : reserves
 PATIENT ||--o{ APPOINTMENT : books
 APPOINTMENT ||--o{ QUEUE_ENTRY : versions
 APPOINTMENT ||--o| ENCOUNTER : produces
 ENCOUNTER ||--o{ PRESCRIPTION : signs
 PATIENT ||--o{ DIAGNOSTIC_ORDER : owns
 DIAGNOSTIC_ORDER ||--o{ ORDER_ITEM : contains
 DIAGNOSTIC_ORDER ||--o{ SAMPLE : collects
 SAMPLE ||--o{ RESULT : yields
 DIAGNOSTIC_ORDER ||--o{ REPORT_VERSION : releases
 INVOICE ||--o{ INVOICE_ITEM : contains
 INVOICE ||--o{ TENDER : allocates
 PAYMENT_ATTEMPT ||--o{ TENDER : funds
 PAYMENT_ATTEMPT ||--o{ REFUND : returns
 APPOINTMENT ||--o| REVIEW : receives
 CAMPAIGN ||--o{ CAMPAIGN_RECIPIENT : targets
```
An invoice references exactly one supported billable aggregate (consultation or diagnostic order) using explicit foreign keys and check constraint; adjustments via credit notes. One account may manage multiple patients only via valid grants. Shared phone never implies ownership. A rescheduled appointment keeps its ID and creates new queue entry; retain historical token. Payment allocations and ledger reconcile independently of clinical state. Branch isolation applies to staff; authorized cross-branch patient history requires explicit scope. No cascade deletion of financial, signed clinical or audit records.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
