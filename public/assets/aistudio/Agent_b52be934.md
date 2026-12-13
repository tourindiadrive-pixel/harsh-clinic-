# AI chat and voice agents
Administrative assistant only: Hindi, Hinglish, English. Support web chat, optional browser push-to-talk voice, final-phase WhatsApp conversational automation; telephony optional only after provider approval. Pipeline: consent → speech-to-text → intent classification → allowlisted tool → validated backend response → text-to-speech → confirmation/handoff. Prefer deterministic menus and local speech where appropriate; browser support varies. Never send identifiable health information to unapproved free-tier AI. Do not store audio by default. No independent diagnosis, prescriptions, medical interpretation, arbitrary SQL, or emergency triage beyond directing urgent cases to emergency care/human support.
| Tool | Contract |
|---|---|
| check_availability | branch/service/practitioner/date; public slots only |
| book_appointment | verified actor, patient grant, slot hold, explicit confirmation, payment link if needed |
| reschedule_appointment | verified actor, appointment ID, target slot, current version, confirmed intent |
| cancel_appointment | policy preview, actual refund amount, explicit confirmation, revalidate |
| send_reminder | authorized staff/system only, approved channel/purpose, dedupe |
| queue_status | authorized appointment, actual token and estimated wait |
| payment_status/report_link | verified ownership, extra verification for reports, secure links |
Tool output is source of truth; do not say booked/refunded/delivered unless backend confirms. Multiple matches ask which; stale confirmation expires; prompt injection treated as data. Limit tool calls, timeouts, per-user quotas, audit sanitized intent and result. Human handoff for ambiguous clinical requests, payment disputes and provider outage. Test noisy Hindi speech, wrong patient, replay, injection, timeout, cancellation boundary and fallback text UI.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
