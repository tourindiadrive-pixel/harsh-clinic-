# Phase closeout

At the end of **every development phase**, including blocked or unsuccessful work:

1. Read and update `docs/08_TRACKER.md` (current status), `docs/EXECUTION_TRACKER.md` (chronology) and `docs/PROJECT_MEMORY.md` (decisions and blockers). Follow `docs/MANDATORY_CODING_RULES.md`.
2. Update affected workstreams and registered modules, separately assessing frontend, connected backend, database and providers. Use only TODO, IN_PROGRESS, PASS, FAIL, BLOCKED, NOT_VERIFIED. UI presence, mocks or a build alone cannot pass a business workflow.
3. Append a dated evidence entry and phase-specific changed paths, including untracked files, relative to phase start. Record actual SHA and dirty state, commands, sanitized results/counts, artifact or run URL if available, owner, unresolved dependencies and next action. Preserve prior snapshots. Never attribute uncommitted work to HEAD.
4. Run relevant checks and `git diff --check`. Distinguish fresh runs from historical results. Report skipped and unverified requirements explicitly. Never store credentials, patient details or private links in evidence.
