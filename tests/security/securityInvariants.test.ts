import assert from 'node:assert/strict';
import test from 'node:test';
import { apiClient } from '../../src/api/apiClient';
import { resolveAllowedBranchScope } from '../../src/core/auth';
import {
  evaluateFeatureFlags,
  validateClientRuntimeConfig,
} from '../../src/core/config';
import { buildSafeCsv, createStructuredError, sanitizeCsvCell } from '../../src/core/errors';
import { BranchId, PaymentAllocationMode, UserRole } from '../../src/types/domain';

test('feature flags fail closed when FastAPI URL is unconfigured', () => {
  const cfg = validateClientRuntimeConfig({ VITE_APP_ENV: 'development' });
  assert.equal(cfg.backendConfigured, false);
  const flags = evaluateFeatureFlags(cfg, { VITE_FF_CASHFREE_CHECKOUT: 'true' });
  assert.equal(flags.cashfreeCheckout.enabled, false);
  assert.equal(flags.cashfreeCheckout.reason, 'UNCONFIGURED_BACKEND_FAIL_CLOSED');
});

test('environment validation flags forbidden browser-exposed secret keys', () => {
  const cfg = validateClientRuntimeConfig({
    VITE_FASTAPI_BASE_URL: 'https://api.example.invalid',
    VITE_CASHFREE_WEBHOOK_SECRET: 'should_never_exist',
  });
  assert.ok(
    cfg.validationIssues.some((issue) =>
      issue.includes('Forbidden browser-exposed secret pattern')
    )
  );
});

test('structured errors scrub PII, tokens, and clinical fields', () => {
  const err = createStructuredError({
    code: 'VALIDATION_ERROR',
    httpStatus: 400,
    safeMessage: 'Invalid request',
    retryable: false,
    context: {
      branchId: BranchId.JHOTWARA,
      patientName: 'Synthetic Sensitive Name',
      clinicalNotes: 'Sensitive note',
      apiKey: 'secret-value',
    },
  });
  assert.equal(err.scrubbedContext?.branchId, BranchId.JHOTWARA);
  assert.equal(err.scrubbedContext?.patientName, '[REDACTED]');
  assert.equal(err.scrubbedContext?.clinicalNotes, '[REDACTED]');
  assert.equal(err.scrubbedContext?.apiKey, '[REDACTED]');
});

test('CSV export neutralizes spreadsheet formula injection', () => {
  assert.equal(sanitizeCsvCell('=CMD|"/C calc"!A0'), '"\'=CMD|""/C calc""!A0"');
  assert.equal(sanitizeCsvCell('+1234'), '"\'+1234"');
  const csv = buildSafeCsv(['Col'], [['@SUM(A1:A2)']]);
  assert.ok(csv.includes('"\'@SUM(A1:A2)"'));
});

test('branch-scoped roles cannot hold ALL branch scope and apiClient fails closed after passing validation', async () => {
  assert.equal(resolveAllowedBranchScope(UserRole.DOCTOR, 'ALL'), BranchId.JHOTWARA);
  assert.equal(resolveAllowedBranchScope(UserRole.STAFF, 'ALL'), BranchId.JHOTWARA);

  const res = await apiClient.submitAppointment({
    context: {
      orgId: 'org-precure-healthcare',
      branchId: BranchId.JHOTWARA,
      channel: 'PUBLIC_WEB',
      actorRole: UserRole.PATIENT,
      idempotencyKey: 'idem_sec_test_001',
    },
    patientId: 'SYN-PAT-TEST',
    practitionerId: 'res-syn-01',
    slotStartIso: '2026-12-12T06:00:00.000Z',
    durationMinutes: 30,
    paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_30,
    rebookingAfter30DaysConsent: true,
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.error.code, 'BACKEND_NOT_CONFIGURED');
  }
});

test('mutations enforce actor, branch scope, input, state, and idempotency before dispatch', async () => {
  const missingIdempotency = await apiClient.submitAppointment({
    context: {
      orgId: 'org-precure-healthcare',
      branchId: BranchId.JHOTWARA,
      channel: 'PUBLIC_WEB',
      actorRole: UserRole.PATIENT,
    },
    patientId: 'SYN-PAT-TEST',
    practitionerId: 'res-syn-01',
    slotStartIso: '2026-12-12T06:00:00.000Z',
    durationMinutes: 30,
    paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_30,
    rebookingAfter30DaysConsent: true,
  });
  assert.equal(missingIdempotency.ok, false);
  if (!missingIdempotency.ok) {
    assert.equal(missingIdempotency.error.code, 'VALIDATION_ERROR');
  }

  const doctorBookingBlocked = await apiClient.submitAppointment({
    context: {
      orgId: 'org-precure-healthcare',
      branchId: BranchId.JHOTWARA,
      assignedBranchId: BranchId.JHOTWARA,
      channel: 'STAFF_PORTAL',
      actorRole: UserRole.DOCTOR,
      idempotencyKey: 'idem_doc_blocked_01',
    },
    patientId: 'SYN-PAT-TEST',
    practitionerId: 'res-syn-01',
    slotStartIso: '2026-12-12T06:00:00.000Z',
    durationMinutes: 30,
    paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_30,
    rebookingAfter30DaysConsent: true,
  });
  assert.equal(doctorBookingBlocked.ok, false);
  if (!doctorBookingBlocked.ok) {
    assert.equal(doctorBookingBlocked.error.code, 'UNAUTHORIZED');
  }

  const wrongBranchStaff = await apiClient.submitAppointment({
    context: {
      orgId: 'org-precure-healthcare',
      branchId: BranchId.VAISHALI_NAGAR,
      assignedBranchId: BranchId.JHOTWARA,
      channel: 'STAFF_PORTAL',
      actorRole: UserRole.STAFF,
      idempotencyKey: 'idem_staff_scope_01',
    },
    patientId: 'SYN-PAT-TEST',
    practitionerId: 'res-syn-01',
    slotStartIso: '2026-12-12T06:00:00.000Z',
    durationMinutes: 30,
    paymentMode: PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH,
    rebookingAfter30DaysConsent: true,
  });
  assert.equal(wrongBranchStaff.ok, false);
  if (!wrongBranchStaff.ok) {
    assert.equal(wrongBranchStaff.error.code, 'FORBIDDEN_BRANCH_SCOPE');
  }

  const patientOfflineCashBlocked = await apiClient.submitDiagnosticOrder({
    context: {
      orgId: 'org-precure-healthcare',
      branchId: BranchId.VAISHALI_NAGAR,
      channel: 'PUBLIC_WEB',
      actorRole: UserRole.PATIENT,
      idempotencyKey: 'idem_ord_cash_01',
    },
    patientId: 'SYN-PAT-TEST',
    labResourceId: 'res-lab-01',
    panelCodes: ['CBC'],
    collectionWindowIso: '2026-12-12T06:00:00.000Z',
    durationMinutes: 30,
    paymentMode: PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH,
  });
  assert.equal(patientOfflineCashBlocked.ok, false);
  if (!patientOfflineCashBlocked.ok) {
    assert.equal(patientOfflineCashBlocked.error.code, 'UNAUTHORIZED');
  }

  const recallUnapproved = await apiClient.submitAppointment({
    context: {
      assignedBranchId: BranchId.JHOTWARA, // reach the recall gate with valid staff scope
      orgId: 'org-precure-healthcare',
      branchId: BranchId.JHOTWARA,
      channel: 'STAFF_PORTAL',
      actorRole: UserRole.STAFF,
      idempotencyKey: 'idem_recall_gate_01',
    },
    patientId: 'SYN-PAT-TEST',
    practitionerId: 'res-syn-01',
    slotStartIso: '2026-12-12T06:00:00.000Z',
    durationMinutes: 30,
    paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_30,
    rebookingAfter30DaysConsent: true,
    daysSinceLastVisit: 45,
    clinicianApprovedAppropriate: false,
  });
  assert.equal(recallUnapproved.ok, false);
  if (!recallUnapproved.ok) {
    assert.equal(recallUnapproved.error.code, 'VALIDATION_ERROR');
  }
});

test('CSV ledger exports enforce role permissions and branch scope', () => {
  const patientCsv = apiClient.exportSafeSyntheticLedgerCsv(
    BranchId.JHOTWARA,
    UserRole.PATIENT
  );
  assert.equal(patientCsv.ok, false);
  if (!patientCsv.ok) {
    assert.equal(patientCsv.error.code, 'UNAUTHORIZED');
  }

  const staffAllBranchesCsv = apiClient.exportSafeSyntheticLedgerCsv('ALL', UserRole.STAFF);
  assert.equal(staffAllBranchesCsv.ok, false);
  if (!staffAllBranchesCsv.ok) {
    assert.equal(staffAllBranchesCsv.error.code, 'FORBIDDEN_BRANCH_SCOPE');
  }

  const staffSingleBranchCsv = apiClient.exportSafeSyntheticLedgerCsv(
    BranchId.JHOTWARA,
    UserRole.STAFF
  );
  assert.equal(staffSingleBranchCsv.ok, true);
  if (staffSingleBranchCsv.ok) {
    assert.ok(staffSingleBranchCsv.data.includes('"EntityType"'));
  }
});


test('local FastAPI proxy cannot activate external providers even if frontend flags are set', () => {
  const cfg = validateClientRuntimeConfig({ VITE_FASTAPI_BASE_URL: '/local-api' });
  assert.equal(cfg.backendConfigured, true);
  const flags = evaluateFeatureFlags(cfg, {
    VITE_FF_CASHFREE_CHECKOUT: 'true', VITE_FF_BREVO_NOTIFICATIONS: 'true',
    VITE_FF_AI_TOOL_GATEWAY: 'true', VITE_FF_PRIVATE_PDF_DOWNLOADS: 'true',
    VITE_FF_SSE_LIVE_QUEUE: 'true', VITE_FF_OPTIONAL_CLINICAL_MODULES: 'true',
  });
  assert.ok(Object.values(flags).every(flag => !flag.enabled));
});

test('invalid configuration stops backend traffic without reflecting supplied values', () => {
  for (const [env, url] of [['bad-mode', '/local-api'], ['staging', '/local-api'],
    ['production', 'http://example.invalid'], ['development', 'https://example.invalid/?q=bad-mode']]) {
    const cfg = validateClientRuntimeConfig({ VITE_APP_ENV: env, VITE_FASTAPI_BASE_URL: url });
    assert.equal(cfg.backendConfigured, false);
    assert.equal(cfg.fastApiBaseUrl, null);
    assert.ok(!JSON.stringify(cfg).includes('bad-mode'));
  }
});

test('a configured API and public toggles do not constitute release approval', () => {
  const cfg = validateClientRuntimeConfig({ VITE_APP_ENV: 'production', VITE_FASTAPI_BASE_URL: 'https://example.invalid' });
  assert.equal(cfg.backendConfigured, true);
  const requested = Object.fromEntries(Object.values(evaluateFeatureFlags(cfg, {})).map(f => [f.envVarName, 'true']));
  assert.ok(Object.values(evaluateFeatureFlags(cfg, requested)).every(f => !f.enabled));
});
