# PRECURE Healthcare — Mandatory Coding-Agent & Development Rules

**Source Contract:** `rules.md` (`public/assets/aistudio/rules_f10f1d3a.md`)  
**Precedence:** Governed by `00_MASTER.md` (`docs/PRD_AND_ARCHITECTURE.md`)  
**Status:** Active permanent development rules for all subsequent changes in this repository.

---

## 1. Discovery, Baseline & Architecture Discipline
1. **Read Contracts Before Every Phase:** Always read `00_MASTER`, `PRD`, and relevant architecture, tech-spec, folder-structure, and business-rule contracts before starting each phase.
2. **Locate Existing Code & Record Baseline:** Always locate actual existing code, run baseline checks, and record the Git SHA before modifying behavior.
   - *Current Workspace Status:* No `.git` repository, no Git SHA, and no legacy PATHLAB rev 1.1 source code exist here. `free-for-dev` is reference only and is **not** target code. Until the real repository is supplied, work remains an implementation plan + isolated frontend/contract prototype.
3. **No Duplicate Systems or Unrelated Rewrites:** Never create duplicate modules, duplicate policy definitions, duplicate apps, or unrelated rewrites of working features. Never delete working features.

## 2. Data, Security & Privacy Integrity
4. **No Fake Data in Production / No Fake Pass / No Hidden Errors:**
   - Never use fake data as production output, never return fake success responses, and never swallow or hide errors.
   - Never weaken tests or mark skipped tests as passed.
5. **Zero Hardcoded Secrets & Strict Health Privacy:**
   - Never hardcode credentials, tokens, or API secrets.
   - Never place sensitive health details (PHI, clinical notes, diagnoses, prescriptions, PII) in logs, analytics, AI free-tier requests, or public pages.
6. **Never Bypass Auth or RLS & No Destructive SQL:**
   - Never bypass authentication, role-based access control, branch membership checks, or PostgreSQL Row-Level Security.
   - Never execute destructive SQL; use additive, backwards-compatible Alembic migrations and fail-closed feature flags.

## 3. Mutation, UI & External Provider Standards
7. **Every Mutation Validates 5 Dimensions:**
   - **Actor:** Authenticated identity and permitted role (`allowedRoles` / capability gates).
   - **Scope:** Organization ID (`org-precure-healthcare`), valid branch ID, and branch/patient ownership scope.
   - **Input:** Explicit schema, type, range, timestamp, integer-paise, and enum validation.
   - **State:** Domain state preconditions (e.g., hold expiry, lock/mutual exclusion, completed status, offline cash authorization, consent/clinician gates).
   - **Idempotency:** Non-empty, well-formed `Idempotency-Key` required on every state-changing operation.
8. **Every UI Button Has Real Action + Loading/Error States or Disabled State:**
   - Every interactive button must trigger a meaningful action with explicit loading, disabled, and structured error states—or render a clearly disabled unavailable state when permissions or prerequisites are unmet.
9. **Provider Governance & Release Gate:**
   - Consult official provider documentation and verify cost, region, quotas, privacy terms, and signed webhooks before enabling external integrations.
   - Never merge or deploy without explicit owner approval.

## 4. Tracker & Memory Maintenance
10. **Update Memory & Execution Tracker:** After every phase, including failed or blocked work, update `docs/08_TRACKER.md`, `docs/PROJECT_MEMORY.md` and `docs/EXECUTION_TRACKER.md` with the exact paths, revision, evidence, blockers and next actions required by `AGENTS.md`.
