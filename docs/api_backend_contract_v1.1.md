# =============================================================================
# PRECURE Diagnostic Centre & Dr. Harsh Diet & Nutri Clinic
# FastAPI Shared /api/v1 Backend Contract Specification (Api.md)
# =============================================================================

## 1. Core Architecture & Protocol Standards
- **Base Route Prefix:** `/api/v1`
- **Error Response Format:** `{ "code": "STRING", "message": "STRING", "request_id": "UUID" }`
- **Standard HTTP Status Codes:**
  - `401 Unauthorized`: Missing or invalid session token / authentication header.
  - `403 Forbidden`: Authenticated user lacks branch or role permissions for the endpoint.
  - `409 Conflict`: Stale optimistic version, concurrent slot exhaustion, or idempotency key collision (same key with different request body).
  - `422 Unprocessable Entity`: Request body schema validation failure.
  - `429 Too Many Requests`: Rate limiter quota exceeded.
  - `503 Service Unavailable`: Feature disabled or isolated backend sandbox fail-closed boundary.

- **Idempotency & Replay Protection:**
  - All state-mutating requests (`POST`, `PATCH`, `DELETE`) require an `Idempotency-Key` header and compute a SHA-256 request body hash.
  - Replaying an exact key and body hash returns the cached response; replaying the same key with a modified body results in `409 Conflict`.

---

## 2. API Endpoint Registry (/api/v1)

### Public & Catalogue Routes (No PHI Exposed)
1. `GET /api/v1/branches` — Returns list of active Jaipur clinics (Jhotwara & Vaishali Nagar) with capacity window metadata.
2. `GET /api/v1/branches/{branch_id}/catalogue` — Serves sanitized central catalogue items, flyer rates, and availability flags (cached in Redis, invalidated on DB commit).
3. `GET /api/v1/branches/{branch_id}/availability` — Returns available 30-minute slot windows `{ slot_id, start_at, end_at, remaining_capacity, version }`.

### Booking & Reservation Workflow
4. `POST /api/v1/booking-holds` — Atomically reserves a 30-minute slot hold with expiry timestamp and price-tax snapshot `{ hold_id, expires_at, price_snapshot }`.
5. `POST /api/v1/branches/{branch_id}/appointments` — Validates hold, patient identity, and payment policy before confirming consultation appointment.
6. `GET /api/v1/appointments/{appointment_id}` — Retrieves appointment details for authorized owner, staff, or doctor.
7. `POST /api/v1/appointments/{appointment_id}/reschedule` — Atomically swaps reservation window to new slot, verifying capacity without issuing a refund.
8. `POST /api/v1/appointments/{appointment_id}/cancel` — Evaluates 5-hour cancellation cutoff rule and initiates refund workflow or zero-refund state.
9. `POST /api/v1/appointments/{appointment_id}/check-in` — Transitions waiting booking to checked-in queue status.

### Queue Management & Live Operations
10. `POST /api/v1/staff/queue/{appointment_id}/transition` — Audited state transition (`WAITING -> CHECKED_IN -> CALLED -> IN_CONSULT -> HELD -> SKIPPED -> COMPLETED -> NO_SHOW`) requiring audit reason for exceptions.
11. `GET /api/v1/branches/{branch_id}/queue/stream` — SSE live queue stream supporting `Last-Event-ID` reconnection and authorized state snapshot.
12. `POST /api/v1/staff/practitioners/unavailable` — Locks practitioner schedule, starts 5-hour auto-refund timer, and notifies affected patients.

### Payments, Webhooks & Financial Reconciliation
13. `POST /api/v1/payments/attempts` — Initiates server-computed Cashfree payment order reference.
14. `GET /api/v1/payments/{payment_ref}/reconcile` — Inspects reconciled payment state from webhook ledger.
15. `POST /api/v1/payments/cashfree/webhook-inbox` — Receives raw body Cashfree signature webhook, persists to durable inbox, and triggers fast acknowledgment.
16. `POST /api/v1/payments/refunds` — Processes authorized refund under pessimistic row lock enforcing the 5-hour policy rule.

### Clinical, Laboratory & Reporting Workflow
17. `POST /api/v1/clinical/encounters` — Clinician-scoped signed consultation encounter and diet plan version.
18. `POST /api/v1/branches/{branch_id}/diagnostic-orders` — Creates unified internal laboratory test order (separate from appointments).
19. `POST /api/v1/lab/orders/{order_id}/{stage}` — Sequential laboratory progression (`BARCODE_COLLECTED -> PROCESSING -> VERIFIED -> RELEASED`), operating independently of payment settlement.
20. `GET /api/v1/reports/{report_id}/download` — Issues short-TTL signed URL for private PDF access with strict IDOR and authorization checks.

### Billing, CRM & Support
21. `POST /api/v1/pos/settle` — Records split tender allocations and issues consultation or diagnostic invoice.
22. `POST /api/v1/pos/registers/close` — Closes register shift and performs end-of-day reconciliation.
23. `GET /api/v1/crm/patients` — Scoped admin/staff patient directory with pagination and safe CSV export.
24. `POST /api/v1/patient/feedback` — Submits 1–5 star rating and review comment for completed visit, queuing for privacy/abuse moderation.
25. `POST /api/v1/support/inquiries` — Validates public inquiry form with anti-abuse controls and durable persistence.
