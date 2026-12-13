# Proposed REST API contract
Version /api/v1; adapt paths to existing routes. JSON errors {code,message,request_id}; 401 unauthenticated, 403 forbidden, 409 stale/conflict, 422 validation, 429 rate limit, 503 unavailable. Mutations use Idempotency-Key and body hash; same key different body -> 409. Scope derived from session, not trusted client role.
| Method/path | Purpose / actor |
|---|---|
| GET /branches, /services, /availability | public sanitized branch catalogue and windows |
| POST /booking-holds | patient/staff; atomic hold, expiry |
| POST /appointments | patient/staff; hold + patient + payment policy |
| GET /appointments/{id} | authorized owner/staff/doctor |
| POST /appointments/{id}/reschedule | new slot, confirmation, version |
| POST /appointments/{id}/cancel | policy preview then confirmed action |
| POST /appointments/{id}/check-in | authorized staff/patient per policy |
| POST /queues/{id}/call-next | authorized practitioner/staff; atomic |
| GET /queues/{id}/events | authorized SSE, replay/snapshot |
| POST /practitioners/{id}/unavailability | authorized, recovery event |
| POST /payments/attempts | server computed amount, Cashfree reference |
| GET /payments/{id} | authorized reconciled state |
| POST /webhooks/cashfree | raw body signature, durable inbox, fast ack |
| POST /refunds | authorized policy, locked refundable amount |
| POST /encounters, /prescriptions | clinician scoped; signed versions |
| POST /diagnostic-orders, /samples | authorized clinical/lab workflow |
| POST /reports/{id}/release | authorized verifier/releaser |
| GET /reports/{id}/download | private short-lived URL |
| POST /invoices, /registers/{id}/close | billing/finance permissions |
| GET /crm/patients, /crm/export | scoped admin/staff; pagination/safe CSV |
| POST /campaigns, /campaigns/{id}/approve | consented VIP audience, preview and approval |
| POST /reviews | completed visit owner; 1–5 stars |
| POST /inquiries | validated public form, anti-abuse, durable success |
| POST /reminders | authorized internal scheduler, deduped |
| POST /webhooks/whatsapp | verified provider callback |

Example availability response: {slot_id,start_at,end_at,remaining,version}; create hold returns {hold_id,expires_at,price_snapshot}. No medical data on public routes. Payment verification uses provider IDs, amount, currency, order mapping; webhook raw payload restricted/encrypted with retention. API contract tests cover schema, role, invalid inputs, stale versions, replay and timeout.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
