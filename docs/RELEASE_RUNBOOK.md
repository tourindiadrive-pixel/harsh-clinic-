# PRECURE Healthcare — Release Runbook & Deployment Guide

**Target Branch:** `arena/7e8b9ef9-harsh-clinic`  
**Pull Request:** PR #1  
**Target Stack:** FastAPI + PostgreSQL/Supabase + Redis + Alembic + Cashfree + Brevo + Render

---

## 1. Pre-Merge Staging Deployment Steps
1. **Branch & PR Review:**
   - Verify PR #1 from branch `arena/7e8b9ef9-harsh-clinic` contains all frontend components, core engines, test suites, and backend contracts.
   - Run `npm test` and `tsc --noEmit` to ensure 100% green build status.
2. **Environment Variable Provisioning:**
   - Configure staging environment variables in Render / deployment runner matching `.env.example`:
     - `POSTGRES_DSN`, `REDIS_URL`, `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET`, `BREVO_API_KEY`, `JWT_SECRET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.
3. **Database Migration & Seeding:**
   - Execute Alembic migrations:
     ```bash
     alembic upgrade head
     ```
   - Verify branch and catalogue seed data are correctly loaded into PostgreSQL.

---

## 2. Staging Smoke Tests & Reconciliation Checks
1. **Health & Readiness Check:**
   - `curl https://staging.precure.healthcare/healthz` (expects `200 OK`).
2. **Slot Reservation & Concurrency Test (T01):**
   - Run concurrency harness `pytest backend/tests/test_pessimistic_lock.py` to verify 20 parallel requests against capacity 1 yield exactly 1 reservation and 19 conflicts (409).
3. **Webhook & Payment Reconciliation Check (T02, T03):**
   - Test Cashfree webhook signature verification and ledger reconciliation idempotency.
4. **Report Download IDOR Guard (T10):**
   - Verify unauthorized cross-patient diagnostic report downloads return `403 Forbidden`.

---

## 3. Database Backup / Restore & Load Testing Drill
1. **Backup Drill:**
   ```bash
   pg_dump -U precure precure_staging > precure_backup_$(date +%Y%m%d).sql
   ```
2. **Restore Drill:**
   ```bash
   psql -U precure precure_staging_restore < precure_backup_$(date +%Y%m%d).sql
   ```
3. **Load Test (LOAD gate):**
   ```bash
   locust -f load_tests/locustfile.py --headless -u 100 -r 10 --run-time 5m
   ```

---

## 4. Production Release-Owner Sign-Off Checklist
- [ ] All 18 verification gates in `tests/not-verified.json` explicitly signed off by authorized technical owner.
- [ ] Live PostgreSQL connection pool and Redis cache tested under staging load.
- [ ] Cashfree production webhook endpoint and Brevo SMS/WhatsApp API templates approved by providers.
- [ ] Accountant tax approval recorded for invoice GST calculations.
- [ ] Final sign-off recorded in project memory before production DNS cutover.
