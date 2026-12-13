# Proposed repository layout
Adapt existing files rather than moving everything blindly.
```text
app/
  main.py
  core/           # auth, config, errors, audit, DB
  modules/
    identity/ branches/ catalogue/ appointments/ queue/
    clinical/ laboratory/ payments/ refunds/ billing/
    crm/ campaigns/ feedback/ staff/ finance/ inventory/
    notifications/ agents/ integrations/
  workers/        # outbox, reconciliation, scheduler
  templates/      # existing HTML, invoice/report templates
  static/         # CSS, JS, icons
alembic/versions/
tests/unit/
tests/integration/
tests/e2e/
tests/security/
docs/             # these Markdown contracts
.github/workflows/
.env.example      # names only, no secrets
```
Each module owns routes, schemas, services and repository adapters where useful. Shared booking/payment policies imported, not duplicated. Provider adapters separate from business rules. Migration filenames follow existing sequence. Test fixtures synthetic. Private reports outside public static directory. Preserve existing routes, deployment files and frontend stack; use compatibility adapters where necessary.

---
Document status: proposed development contract; implementation not verified. Source baseline: PATHLAB Enterprise Development Specification rev 1.1 and user-provided clinic details/flyers. See 00_MASTER.md for precedence and decisions.
