# PRECURE Healthcare — Centralized Domain Policies (06_RULES.md)

**Document Status:** Centralized Policy Contract & Validation Suite (Production-Blocked Decisions Gated)  
**Source Contract:** `public/assets/aistudio/06_RULES__1__f692ef5e.md`  
**Single Source Implementation:** `src/modules/policyEngine.ts` + `src/modules/sharedPolicies.ts`

---

## 1. Appointment Capacity & Hold Protection
- **30-Minute Windows:** Average visit durations of `5 / 10 / 15 / 20 / 30` minutes yield `6 / 3 / 2 / 1 / 1` capacity (`floor(30 / avg)`). Longer consultations require explicit longer window allocation.
- **Hold Expiry:** Holds expire after timeout; late payments **never overbook** (`validateHoldConfirmation`).
- **Capacity Edits:** Reducing capacity applies to future bookings only and **never silently cancels confirmed appointments** (`validateCapacityChange`).

## 2. Advance Payments, Cash & Server Reconciliation
- Online payment supports **30% advance** or **100% full**; staff cash is accepted with receipt.
- Busy-slot advance policy is configurable and snapshotted at booking time.
- Pending/abandoned payment attempts are reconciled server-side; failed holds are released.

## 3. Patient Cancellation & Five-Hour Refund Rules
- **Completed consultations cannot cancel.**
- **>= 5 hours before start:** Full actual paid (remaining refundable) amount automatically initiated.
- **< 5 hours before start:** Zero automatic refund with explicit patient confirmation; authorized late exceptions require an explicit audit reason.
- **Partial Refunds:** One partial refund followed by remaining refundable amount only (`paidPaise - alreadyRefundedPaise`).

## 4. Doctor Unavailability & Rescheduling
- Patient options: **free reschedule** or **full refund**, enforced as **mutually exclusive under pessimistic lock**.
- If no patient action is taken within **5 hours** of the doctor-unavailable event, full refund is automatically initiated.
- **Cash without verified payout details** transitions to **`Awaiting Payout Details`** and **never claims refunded before confirmation**.

## 5. Queue Tokens & Patient Privacy
- Tokens run **`T-01` onward** per practitioner per `Asia/Kolkata` business day (`formatQueueToken`).
- **Actual Patients Ahead:** Computed by counting actual waiting/checked-in patients ahead—never token subtraction arithmetic (`countActualPatientsAhead`).
- **Emergency Priority:** Requires authorized staff/clinician role and non-empty audit reason (`validateEmergencyPriority`).
- **Public Queue Privacy:** Zero medical, diagnosis, or clinical details in public queue displays (`sanitizePublicQueueEntry`).

## 6. Notifications, Delay Events, Feedback, Marketing & Tax
- **Reminder Conflict (Blocked):** Proposed **60-minute appointment reminder** + optional **30-minute live-queue update** remains configurable and blocked from production activation pending owner approval.
- **Delay Threshold (Blocked):** Delay events fire only when exceeding configured owner-approved threshold (`evaluateDelayEvent`).
- **30-Day Recall:** Allowed only with patient consent and clinician-approved appropriateness (`evaluateRecallEligibility`).
- **Feedback & Marketing:** Feedback allowed once per completed visit with privacy/abuse moderation only (never positive-only filtering). VIP/bulk announcements require explicit marketing consent and opt-out. Loyalty, tips, and targets cannot incentivize unnecessary care or referrals.
- **Tax, Amendments & Independence:** No blanket GST rate; tax rules blocked from production until accountant approval (`evaluateTaxConfiguration`). Clinical record amendments must be signed and audited, and clinical and financial states remain independent (`evaluateClinicalAmendment`).
