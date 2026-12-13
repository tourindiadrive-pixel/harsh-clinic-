# Domain policies
- 30-minute windows: 5/10/15/20/30 minute average yields 6/3/2/1/1 capacity. Longer consultation explicit longer window. Holds expire; late payment never overbooks. Capacity changes cannot silently cancel confirmed appointments.
- Online payment 30% advance or full; staff cash accepted with receipt. Busy-slot advance policy configured and snapshotted. Pending/abandoned attempts reconciled server-side; failed holds released.
- Patient cancellation >=5 hours before start: full actual paid amount automatically initiated; <5 hours: zero automatic refund with confirmation. Authorized late exception requires reason. Completed consultation cannot cancel. One partial refund then remaining refundable amount only, preserve existing rule.
- Doctor unavailable: free reschedule or full refund; after five hours from event initiate refund if no action. Cash without verified payout details becomes Awaiting Payout Details; never claim refunded before confirmation. Refund/reschedule mutually exclusive under lock.
- Queue tokens T-01 onward per practitioner/day, actual patients ahead not token arithmetic. Emergency priority reason and authorization. No medical details in public queue.
- Proposed reminder 60 minutes plus optional 30-minute queue update (baseline conflict pending approval). Delay event when configured threshold exceeded; recall after 30 days only consented and appropriate.
- Feedback once per completed visit, moderation for privacy/abuse not positive-only filtering. VIP announcements require explicit marketing consent and opt-out. Loyalty/tips/targets cannot incentivize unnecessary care or referrals.
- Tax rules configurable after accountant approval; no blanket GST rate. Clinical record amendments signed and audited. Clinical/financial states independent.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
