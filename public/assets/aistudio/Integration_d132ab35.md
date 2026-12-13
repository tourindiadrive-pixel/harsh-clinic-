# Integration and free-tier strategy
Reference reviewed: https://github.com/ripienaar/free-for-dev/blob/master/README.md via GitHub connector. It is a discovery list, not a guarantee of current quotas or healthcare suitability. Retain baseline providers first.
| Need | Preferred / candidate | Gate |
|---|---|---|
| Database/auth/storage | existing Supabase/PostgreSQL | RLS, backup, region and privacy review |
| Hosting | existing Render | durable worker, no sleeping critical production service |
| Cache | existing Redis; Upstash candidate | no PHI unless approved; DB authority |
| Email | existing Brevo; Resend alternative | domain verification, consent, delivery webhooks |
| WhatsApp | official Meta WhatsApp Business API | verified business, templates, opt-in, charges |
| SMS/OTP | approved India-compatible provider | sender/template approvals, applicable DLT and cost review |
| Payments | existing Cashfree | UPI Intent, webhooks, refunds, Payouts/Cashgram approval |
| AI | Google AI Studio/Gemini or OpenRouter candidate for synthetic dev data | production privacy contract, model quality, quota, no PHI by default |
| Voice | browser speech APIs or local STT/TTS; approved provider for calls | consent, device support, language tests, cost |
| Edge security | Cloudflare | TLS, WAF/rate limits, avoid caching private data |
| Observability | Sentry or Grafana Cloud | scrub PII/PHI, alert delivery and retention |
| PDFs | local server renderer | private, deterministic, no third-party upload |
| CI | GitHub Actions | pinned actions, least privilege, protected deployment |
| Maps/reviews | supplied Google Maps link; official Places/Business Profile APIs if eligible | verify branch, permissions, billing and attribution; no scraping |

Provider adapters expose typed send/verify/status methods; timeouts, safe retries, signatures, idempotency and reconciliation. Keep credentials in server secret store. Use test credentials in staging. Verify live callbacks, actual delivery and quota alarms before enabling. Free tiers cannot be assumed to cover SMS, WhatsApp, payments, phone calls or production uptime; do not activate paid resources without approval.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
