# PRECURE × DR.HARSH — Master execution contract
Build an enterprise upgrade of PATHLAB for a single organization with two branches, not a salon clone or a SaaS marketplace. Preserve existing lab registration, Cashfree, corporate billing, reports, refunds, email, AI and audit functionality. Discover actual repository, branch, migrations, deployment and baseline tests before editing; the free-for-dev repository is a resource directory, not the application repository.

## Authority and decisions
- PATHLAB Enterprise Development Specification rev 1.1 (12 Dec 2026) is the baseline. User additions extend it. Do not silently replace existing features.
- Replace stylist with qualified practitioner, dietitian, doctor or lab resource; appointments and diagnostic orders are distinct.
- Reminder conflict: baseline specifies 30 minutes, user requests 1 hour. Proposed configuration: 60-minute appointment reminder and optional distinct 30-minute live-queue update; owner approval before production. Rebooking after 30 days only with consent and clinician-approved appropriateness.
- Keep Cashfree; online 30% or 100% payment, configurable eligible busy-slot advance, offline authorized cash. No assumed payment provider switch.
- Preserve single organization, branch-scoped access, five roles, 30-minute capacity windows, five-hour refund rules, two active devices, 30-day inactivity. No IPD/ICU/ward or multi-tenant SaaS.
- Do not publish accreditation, practitioner credentials, clinical claims, Google ratings or photos without verification and rights. No AI diagnosis/prescription.

## Execution
Read PRD, architecture, schema, relations, API, rules, screens, design and phase prompts. Establish baseline in isolated branch; implement vertical slices, test each, update tracker and memory. Never invent provider success. No production deployment, destructive migration, or merge without approval. Seven-scenario reliability audit is a release blocker. Report actual commands, SHA, tests, failures, blocked external integrations and rollback. All docs are proposed requirements, not evidence of implementation.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
