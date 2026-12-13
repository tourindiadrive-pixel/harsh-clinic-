# PRECURE Healthcare — regression and release evidence

**S17 · 2026-12-13 08:58 UTC · local PASS; release BLOCKED.** 302 pytest + 122 Node = 424 passed, 0 failed, 0 skipped, 18 NOT_VERIFIED (442 tracked). [Exact 23 changed paths, hashes and blockers](tracking/S17.md).

**Current run:** see [S17](tracking/S17.md), [release runbook](RELEASE_RUNBOOK.md) and [local setup](LOCAL_API.md). Run `npm run verify:local` for the two complete suites, cold-copy restore and evidence verification. The older evidence below predates the FastAPI slice; T01 and T19 now pass locally.

For S17 run `PYTEST_ADDOPTS='-k "s17 or test_chromium_ignores_checkout"' npm run test:backend` (7 passed, 295 deselected), then `npm run test:rollback` (1 passed, 301 deselected), then unfiltered `npm run verify:local`. Never run these concurrently. The full gate includes both subsets, browser configuration checks, restore and an independent 18-ID inventory check. Synthetic adapters require no provider environment. See [operator acceptance procedures](RELEASE_RUNBOOK.md#staging-handoff); all external checks remain open.

For S16, `npm run test:integration` runs the TypeScript payment scenarios. `PYTEST_ADDOPTS='-k "sandbox_payments or test_s14_pending or test_s14_refund or test_workflow_refunds"' npm run test:backend` runs the focused HTTP, worker, refund and connected checkout checks. The adapter uses intercepted requests and the SDK is stubbed. A local pass does not demonstrate real provider delivery, production settlement or staging recovery. Run `npm run verify:local` last to refresh unfiltered evidence.

For S15, install the pinned `requirements-local.txt` in `.venv`, run `npm ci`, `npm run test:rollback`, then `npm run verify:local` without filters. See the [application rollback boundary](RELEASE_RUNBOOK.md). The rollback test also runs inside the complete suite; count it once. `PYTEST_ADDOPTS='-k test_s15' npm run test:backend` selects the new tests only. A focused run overwrites backend XML; always finish with the unfiltered gate. The scoped tests use synthetic numbers only and local cryptographic material, not real provider credentials.

- `tests/backend/test_s15.py` covers cooldown, attempt persistence, expiry/replay, authenticated sessions, family pairing/revocation, proxy holds, signed passes, private report revocation, non-owner PostgreSQL visibility and table privileges, cash variance, immutable adjustments, employer limits and consent filtering. Decode generated QR images independently with ZXing; parse both locally rendered PDFs with pypdf. The API inventory test compares method/template pairs to [the consumer audit](LOCAL_API.md), not payload semantics.
- Four additional 390×844 connected Chromium scenarios in `tests/backend/workspace.mjs` exercise enrollment/profile, family/proxy checkout/scan/revocation, guardian download and admin campaigns, drawer, POS, credit notes, PDF downloads and corporate billing. A scanner string is entered in Chromium; no physical device, printer or commercial SMS delivery was tested. These tests are counted under pytest, not again in the Node sweep.
- [S15 manifest and counts](tracking/S15.md) distinguish phase changes from inherited files. Historical summaries below are not the current release decision. The 18 release gates remain open; do not add separate gate counts to the combined total.

For S14, `npm run test:rollback` exercises a synthetic interchange and a bounded downgrade, not a live PATHLAB cutover. `PYTEST_ADDOPTS='-k test_s14' npm run test:backend` selects stream, worker, report and release checks. A full `npm run verify:local` includes both. Do not use partial output as complete evidence. The Chromium control sweep reports cold document loads and warm React remounts separately; the test reset event exists only in an API-free test build. The route, keyboard, clipping, label, error and control-count checks remain in the suite. See [operator boundaries](RELEASE_RUNBOOK.md).

For S13 install locked dependencies (`npm ci` and the Python environment in the runbook), then run `npm run verify:local`. For development only, `PYTEST_ADDOPTS='-k "test_workspace or test_zconnected"' npm run test:backend` exercises the new access inventory, worklists, races and connected Chromium journeys. Filtering replaces backend evidence; remove filters and rerun the full gate. [Scenario map](SEVEN_SCENARIO_AUDIT.md) includes earlier payment, clinical and worker fault tests that the focused command omits.

The connected browser runner supplies a temporary same-origin proxy, ephemeral cookies and synthetic grants on disposable PostgreSQL. It exercises mobile Chromium at 390×844. The separate six-width route sweep uses preview mode, not authorized production data. Inspect `test-results/backend.xml`, `results.json`, `load.json`, `restore.json` and `local-evidence.json` after a full run. Counts, exact paths and limits are in [S13](tracking/S13.md). No live provider account or cloud object is needed.

For S12 `npm run test:drill` runs the focused synthetic workload and restore. It **does not** replace full verification. Only `npm run verify:local` generates the combined manifest and the inventories. A green result is local evidence only. T18, LOAD, SSE and RELEASE remain NOT_VERIFIED outside this scope. Older command counts and release lists below are historical.

For S11 run `PYTEST_ADDOPTS='-k test_agents' npm run test:backend` and `npm run test:unit`. The backend suite includes `tests/backend/agent_host.ts` driving an in-process MCP handler and a synthetic voice transcript through Node, loopback HTTP and disposable PostgreSQL. The fixture generates ephemeral credentials, provisions a synthetic hold, simulates explicit approval and checks replay from a fresh gateway. The [gateway contract](MCP_GATEWAY.md) describes what remains disabled. No provider or external MCP test is performed. Run both full suites again after filtering to restore full evidence. T16 is now separately tracked for the outstanding live gate.

For S10 run `PYTEST_ADDOPTS='-k test_notifications' npm run test:backend` and `npm run test:unit`. The filter overwrites backend XML; use both full suites for release evidence. `tests/backend/test_notifications.py` uses synthetic opt-ins and review flags, dry-run PostgreSQL receipts and injected outcome recorders. A child process exits after the simulated receipt commits but before worker acknowledgement. The test forces lease expiry and verifies recovery with one receipt. No real messages, credentials, destinations or callbacks are used. T14/T20 remain NOT_VERIFIED for provider and deployment behavior.

For S8–S9 run `PYTEST_ADDOPTS='-k clinical' npm run test:backend` and `npm run test:unit`. `tests/backend/test_clinical.py` uses real local HTTP and PostgreSQL with synthetic records. The injected signer returns only non-resolving test tokens, and the PATHLAB worker adapter is an in-memory recorder. Tests include role/branch and patient isolation, consent revocation during signing, stale releases, adapter gates, duplicate orders and failed outbox rollback. S9 adds scoped referral/status reads, revoked verifier and mismatched stage checks, report revision changes during signing and PATHLAB event ordering. The filtered run overwrites the XML; rerun both full suites before closeout. No real medical document, provider connection or deployed signature was tested. T10 remains NOT_VERIFIED beyond the local contract.

For S7 run `PYTEST_ADDOPTS='-k test_pos' npm run test:backend`. The 21 cases in `tests/backend/test_pos.py` exercise scoped local HTTP, real PostgreSQL constraints, concurrent settlement, rollback, immutable invoices, cash permissions, matched synthetic UPI and advance evidence, service-specific tax review and branch-day totals. No provider or statutory tax configuration is used. The filter overwrites the backend XML; rerun both full suites before recording release evidence. T11 and BILLING remain NOT_VERIFIED outside this slice.

For the S6 refund slice run `PYTEST_ADDOPTS='-k "workflow_refunds or failed_then_expired_capture"' npm run test:backend`, `npm run test:unit` and `npm run test:integration`. The backend covers local HTTP, PostgreSQL locks, callback replay, scoped commands and worker reconnection. MockTransport intercepts sandbox HTTP. The worker test advances a stored due time, not a deployed scheduler. No credential or live transaction is required. T02, T05 and T11 remain NOT_VERIFIED beyond the local checks.

For Cashfree contract tests run `npm run test:integration` and `PYTEST_ADDOPTS='-k sandbox_payments' npm run test:backend`. The filtered run overwrites XML; run both full suites for release evidence. `tests/backend/test_sandbox_payments.py` intercepts provider HTTP with `httpx.MockTransport` while using real local FastAPI and PostgreSQL. Chromium intercepts the SDK script and blocks external traffic. No test proves merchant connectivity, live capture, settlement or a refund. T02 and T03 remain NOT_VERIFIED for external recovery and settlement.

For [S4](tracking/S4.md) catalogue-only HTTP/PG tests run `PYTEST_ADDOPTS='-k catalogue' npm run test:backend` (writes a **partial** backend XML; rerun unfiltered for release evidence). `tests/backend/test_catalogue.py` exercises publication, tenancy, price, scope, invalid input and capacity. `tests/unit/publicCatalogue.test.ts` checks response parsing and preview gates. The connected Chromium scenario in `tests/backend/browser.mjs` covers the feed, branch switching, checkout and malformed-response recovery. Real business data and Redis remain NOT_VERIFIED under CATALOGUE.

[S3](tracking/S3.md) runs `tests/backend/test_auth.py` against real loopback HTTP and disposable PG with synthetic authorization and signed identity tokens. `tests/backend/browser.mjs` exercises connected React, while `tests/unit/session.test.ts` checks session parsing and navigation. The separate `npm test` browser sweep uses the disconnected test build. **T09 is still NOT_VERIFIED for live Google, OTP, registration and deployed enforcement.** See [S2](tracking/S2.md) for earlier results.

## Historical S1 regression


**2026-12-13 · Local automated suite passed. Release verification incomplete.**

| TOTAL tracked | PASS | FAIL | SKIPPED | NOT VERIFIED |
|---:|---:|---:|---:|---:|
| 104 | 87 | 0 | 0 | 17 |

87 is the Node test runner total (0 cancelled, 0 todo). 104 includes 17 separately enumerated outstanding release checks, **not** 104 executed tests. Some release scenarios have local coverage but still lack end-to-end evidence. The counts describe this run, not production health or a coverage percentage.

## Reproduce

Linux x64, non-root user, Git, tar, Node v22.22.3 and npm. Run from the checkout root. No provider accounts, external database, Playwright browser download or production environment file required.

```sh
npm ci
npm run lint
npm run build
npm test
```

All four commands succeeded locally. The Vite build warns about `__dirname` in the config and a chunk above 500 kB. Tested at `27cacba96f53e838f45608de44a80529c89ccdf4` **plus working-tree changes**, PostgreSQL 17.12, bundled Chromium 158.0.8127.0. Baseline: 56 tests passed before adding the new suites.

`npm test` builds with the FastAPI URL unset, runs each test file in an isolated process, prints results and writes `test-results/results.json` with command, timestamp, environment, SHA, dirty flag, expected behavior, outcomes, durations and blockers. Browser failures save screenshots in `test-results/`. The GitHub Actions workflow uploads only allowlisted results on success (not screenshots); the hosted workflow itself was not run here. Failed, skipped or empty automated runs are not acceptable. A successful local run is **not a release gate approval**. Keep `tests/not-verified.json` current; remove an entry only when its missing evidence is obtained and recorded.

| Target | Passed | Scope |
|---|---:|---|
| `npm run test:unit` | 60 | 53 unit and 7 security tests including mock MCP, policy boundaries and permissions |
| `npm run test:integration` | 3 | Synthetic HMAC verification, webhook mapping, checkout retry, hold and refund reconciliation |
| `npm run test:api` | 4 | Actual HTTP client against loopback fault server: duplicate bookings, 409/429, 500, timeout, header continuity |
| `npm run test:database` | 9 | Disposable PostgreSQL, all three checked-in SQL files, non-owner RLS, constraints and concurrency |
| `npm run test:browser` | 11 | Chromium registration, login, checkout, clinical permissions, inquiry, CRM download and six viewport tests |

## Evidence against Testing.md

| Case | Expected and observed locally | Outstanding evidence |
|---|---|---|
| T01 | 20 parallel PostgreSQL transactions at capacity one: 1 booking, 19 check violations. Client handles HTTP 409. | Real endpoint mapping under contention |
| T02 | Delayed signed capture cannot confirm an expired, filled slot. | Durable reconciliation/refund |
| T03 | Changed or stale signatures rejected, replay and out-of-order events preserve balances. Inbox rejects duplicate event ID. | Provider sandbox callback through durable ledger |
| T04 | Exactly five hours refunds all 13,501 eligible paise; 4h59 refunds zero. | Policy verified |
| T05 | Lock and competing action policy reject a second outcome. | Concurrent workflow and restart-safe timer |
| T06 | Missing cash payout details produce awaiting-details, not a refund claim. | Policy verified |
| T07 | Duplicate sequence rejected; two conditional SQL updates change one row. | Call Next handler, outbox and SSE |
| T08 | Non-owner patient reads deny shared-phone, unconsented, invalid-scope, expired and unrelated access. Staff cross-branch mutation blocked. | Local RLS and policy verified, not live identity |
| T09 | Third device revokes oldest; six concurrent inserts retain two. Active-session view excludes 30-day inactivity. Invalid registration rejected. | Auth service and session middleware |
| T10 | Duplicate order number rejected; private report access policy denies unrelated readers. | Order service and signed private storage |
| T11 | Invoice source constraints and partial refund paise arithmetic checked. | Split tender reconciliation and credit note |
| T12 | Download matches filtered masked CRM clients without payment references. Formula prefixes escaped, opted-out users excluded by policy. | Local CSV and consent policy verified |
| T13 | Non-completed and duplicate reviews blocked, rating constrained, moderation pending by default. | Abuse workflow and public rating aggregate |
| T14 | Expired lease recovery and retry exhaustion policy checked. | Worker termination and logical delivery deduplication |
| T15 | Mock timeout, 429 and 500 return bounded failures or safe retries; unkeyed writes not replayed. | Fault-injection scope verified |
| T16 | Mock agent rejects injected instructions, wrong patient and expired consent; authorized retries coalesce. | Mock scope verified; MCP remains disabled |
| T17 | 26 routes × 320, 375, 390, 768, 1024 and 1440 px = 156 route/width checks, grouped into six tests. Checks headings/controls, document overflow, keyboard focus and form use. | Chromium viewport checks, not physical devices |
| T18 | Synthetic identity mapping tested only. | Actual legacy backup, restore, totals and links |
| T19 | Invalid inquiry or missing consent blocked; unconfigured backend shows error, not success. | Successful persistence and receipt |
| T20 | Delay threshold and 30-day consent/clinician gates checked, mock reminder retry deduplicated. | Scheduler and 60/30-minute delivery |

The current five checks beyond the 13 matrix gaps are production corporate billing, QR hardware and policy, peak load, release readiness and deployed queue reconnect/replay. See `tests/not-verified.json` for the exact non-release scope. No live refund, notification, external authentication or production database was used. The database tests exercise explicit test transactions against the real constraints; they are not substitutes for the absent FastAPI service. The session view must be used by trusted auth middleware, and the RLS account claim must be set transaction-locally by that middleware, never from client-supplied SQL.

## Failures corrected during verification

- Fixed invalid review foreign-key SQL, a reference to a nonexistent table, recursive patient RLS, missing grant checks, missing owner read policies and excessive session revocation.
- Fixed controls extending beyond narrow viewports in the navigation, booking, staff queue, POS and shared buttons.
- Fixed CRM export downloading the appointment ledger instead of the filtered client list. Fixed registration accepting excess digits and alphabetic suffixes.
