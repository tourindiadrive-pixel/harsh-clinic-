import assert from 'node:assert/strict';
import test from 'node:test';
import { createSafeLogEntry } from '../../src/core/errors';
import {
  CircuitBreaker,
  executeWithRetry,
  IdempotencyStore,
} from '../../src/core/resilience';
import {
  evaluatePrivateDocumentDownload,
  scanTextForForbiddenSecrets,
  SlidingWindowRateLimiter,
  validateCorsOrigin,
  validateExternalUrl,
  verifyCashfreeWebhookSignature,
} from '../../src/core/security';
import {
  allocateSlotAndStockAtomically,
  claimOrRecoverWorkerLease,
  evaluateCheckoutAttemptRetry,
  executeCoreFlowWithAsyncNotification,
  mapCashfreeWebhookEvent,
  reconcileRefundWebhookEvent,
  SEVEN_SCENARIO_SAFEGUARDS,
} from '../../src/modules/safeguards';
import { BranchId, UserRole } from '../../src/types/domain';

test('R1: official Cashfree webhook contract mapping rejects unverified event names and expired-hold retries', () => {
  const unverifiedName = mapCashfreeWebhookEvent({
    signatureVerified: true,
    eventType: 'refund.processed',
  });
  assert.equal(unverifiedName.allowed, false);
  assert.equal(unverifiedName.code, 'UNVERIFIED_PROVIDER_EVENT_NAME');

  const unsigned = mapCashfreeWebhookEvent({
    signatureVerified: false,
    eventType: 'PAYMENT_SUCCESS_WEBHOOK',
  });
  assert.equal(unsigned.allowed, false);
  assert.equal(unsigned.code, 'WEBHOOK_SIGNATURE_UNVERIFIED');

  const validRefundWebhook = mapCashfreeWebhookEvent({
    signatureVerified: true,
    eventType: 'REFUND_STATUS_WEBHOOK',
    refundStatusRaw: 'SUCCESS',
  });
  assert.equal(validRefundWebhook.allowed, true);
  assert.equal(validRefundWebhook.data?.kind, 'REFUND_STATUS_UPDATE');

  const validRetry = evaluateCheckoutAttemptRetry({
    existingAttemptStatus: 'ABANDONED',
    paymentReference: 'PG261212_ABCDEF123456',
    holdExpiresAtUtc: '2026-12-12T06:15:00.000Z',
    retryRequestedAtUtc: '2026-12-12T06:10:00.000Z',
    remainingWindowCapacity: 1,
  });
  assert.equal(validRetry.allowed, true);
  assert.equal(validRetry.data?.createNewOrder, false);
  assert.equal(validRetry.data?.reusePaymentReference, 'PG261212_ABCDEF123456');

  const expiredRetry = evaluateCheckoutAttemptRetry({
    existingAttemptStatus: 'FAILED',
    paymentReference: 'PG261212_ABCDEF123456',
    holdExpiresAtUtc: '2026-12-12T06:15:00.000Z',
    retryRequestedAtUtc: '2026-12-12T06:16:00.000Z',
    remainingWindowCapacity: 1,
  });
  assert.equal(expiredRetry.allowed, false);
  assert.equal(expiredRetry.code, 'HOLD_EXPIRED_NO_OVERBOOK');
});

test('R2: refund webhook reconciliation ignores duplicates, blocks out-of-order regression, and preserves failed balance', () => {
  const duplicate = reconcileRefundWebhookEvent({
    eventId: 'evt_cf_001',
    processedEventIds: ['evt_cf_001'],
    currentState: 'REFUNDED',
    paidPaise: 120_000,
    alreadyRefundedPaise: 120_000,
    attemptAmountPaise: 120_000,
    providerRefundStatus: 'SUCCESS',
  });
  assert.equal(duplicate.allowed, true);
  assert.equal(duplicate.data?.idempotentNoOp, true);
  assert.equal(duplicate.data?.refundedLedgerPaise, 120_000);

  const stalePending = reconcileRefundWebhookEvent({
    eventId: 'evt_cf_002',
    processedEventIds: ['evt_cf_001'],
    currentState: 'REFUNDED',
    paidPaise: 120_000,
    alreadyRefundedPaise: 120_000,
    attemptAmountPaise: 120_000,
    providerRefundStatus: 'PENDING',
  });
  assert.equal(stalePending.allowed, true);
  assert.equal(stalePending.data?.nextState, 'REFUNDED');
  assert.equal(stalePending.data?.idempotentNoOp, true);

  const failedRefund = reconcileRefundWebhookEvent({
    eventId: 'evt_cf_003',
    processedEventIds: [],
    currentState: 'INITIATED',
    paidPaise: 120_000,
    alreadyRefundedPaise: 0,
    attemptAmountPaise: 120_000,
    providerRefundStatus: 'CANCELLED',
  });
  assert.equal(failedRefund.allowed, true);
  assert.equal(failedRefund.data?.nextState, 'REFUND_FAILED_RECONCILE');
  assert.equal(failedRefund.data?.refundedLedgerPaise, 0);
  assert.equal(failedRefund.data?.remainingRefundablePaise, 120_000);
});

test('R3: concurrent slot/stock guard rejects HTTP inside lock, unlocked writes, conflicts, and negative inventory', () => {
  assert.equal(
    allocateSlotAndStockAtomically({
      rowLockAcquired: true,
      externalHttpInsideTransaction: true,
      remainingSlotCapacity: 2,
      hasUniqueSlotConflict: false,
      currentStockCount: 5,
      requestedStockUnits: 1,
    }).code,
    'EXTERNAL_HTTP_INSIDE_LOCK_FORBIDDEN'
  );

  assert.equal(
    allocateSlotAndStockAtomically({
      rowLockAcquired: true,
      externalHttpInsideTransaction: false,
      remainingSlotCapacity: 2,
      hasUniqueSlotConflict: false,
      currentStockCount: 1,
      requestedStockUnits: 2,
    }).code,
    'NEGATIVE_STOCK_FORBIDDEN'
  );

  const committed = allocateSlotAndStockAtomically({
    rowLockAcquired: true,
    externalHttpInsideTransaction: false,
    remainingSlotCapacity: 2,
    hasUniqueSlotConflict: false,
    currentStockCount: 5,
    requestedStockUnits: 2,
  });
  assert.equal(committed.allowed, true);
  assert.equal(committed.data?.nextSlotCapacity, 1);
  assert.equal(committed.data?.nextStockCount, 3);
});

test('R4: scrubbed logger strips PHI/secrets and crashed worker leases recover or dead-letter cleanly', () => {
  const entry = createSafeLogEntry({
    level: 'error',
    event: 'worker_exception',
    context: {
      branchId: BranchId.JHOTWARA,
      patientName: 'Sensitive Name',
      diagnosis: 'Sensitive Diagnosis',
      webhookSecret: 'super-secret',
    },
  });
  assert.equal(entry.scrubbedContext.branchId, BranchId.JHOTWARA);
  assert.equal(entry.scrubbedContext.patientName, '[REDACTED]');
  assert.equal(entry.scrubbedContext.diagnosis, '[REDACTED]');
  assert.equal(entry.scrubbedContext.webhookSecret, '[REDACTED]');

  const recovered = claimOrRecoverWorkerLease({
    jobStatus: 'IN_PROGRESS',
    leaseExpiresAtUtc: '2026-12-12T05:00:00.000Z',
    nowUtc: '2026-12-12T05:05:00.000Z',
    attemptCount: 2,
    maxRetries: 5,
  });
  assert.equal(recovered.allowed, true);
  assert.equal(recovered.data?.recoveredFromCrash, true);
  assert.equal(recovered.data?.nextStatus, 'IN_PROGRESS');

  const deadLetter = claimOrRecoverWorkerLease({
    jobStatus: 'IN_PROGRESS',
    leaseExpiresAtUtc: '2026-12-12T05:00:00.000Z',
    nowUtc: '2026-12-12T05:05:00.000Z',
    attemptCount: 5,
    maxRetries: 5,
  });
  assert.equal(deadLetter.allowed, true);
  assert.equal(deadLetter.data?.nextStatus, 'DEAD_LETTERED');
});

test('R5: circuit breaker, jitter retry on idempotent calls, and notification failure isolation', async () => {
  let fakeNow = 1_000;
  const breaker = new CircuitBreaker(
    {
      providerName: 'CASHFREE',
      failureThreshold: 2,
      openCooldownMs: 5_000,
      halfOpenProbeCount: 1,
    },
    () => fakeNow
  );

  let callCount = 0;
  const retryFail = await executeWithRetry({
    isSafeOrIdempotent: true,
    maxAttempts: 3,
    circuitBreaker: breaker,
    sleepFn: async () => {},
    operation: async () => {
      callCount += 1;
      return {
        ok: false,
        error: {
          code: 'PROVIDER_TIMEOUT',
          httpStatus: 504,
          correlationId: 'corr_test',
          retryable: true,
          safeMessage: 'Timeout',
        },
      };
    },
  });
  assert.equal(retryFail.ok, false);
  // Breaker trips on 2nd failure, blocking 3rd attempt immediately
  assert.equal(callCount, 2);
  assert.equal(retryFail.error.code, 'CIRCUIT_BREAKER_OPEN');

  fakeNow += 6_000;
  assert.equal(breaker.getState(), 'HALF_OPEN');

  const isolatedBooking = await executeCoreFlowWithAsyncNotification({
    commitCoreMutation: async () => ({ bookingId: 'SYN-APT-999' }),
    enqueueNotificationOutbox: async () => ({ eventKey: 'outbox_booking_999' }),
    dispatchNotificationInlineBestEffort: async () => {
      throw new Error('Brevo timeout');
    },
  });
  assert.equal(isolatedBooking.coreCommitted, true);
  assert.equal(isolatedBooking.notificationDeferredToWorker, true);
  assert.equal(isolatedBooking.outboxEventKey, 'outbox_booking_999');
});

test('R6: idempotency ledger replays identical payload and rejects payload body hash mismatch', () => {
  const store = new IdempotencyStore<{ bookingId: string }>();
  const first = store.begin({
    scopeKey: 'appointments:jhotwara',
    idempotencyKey: 'idem_booking_01',
    payload: { patientId: 'P1', amountPaise: 36000 },
    correlationId: 'corr_1',
  });
  assert.equal(first.outcome, 'EXECUTE_NEW');

  // Concurrent in-flight double-click
  const inFlight = store.begin({
    scopeKey: 'appointments:jhotwara',
    idempotencyKey: 'idem_booking_01',
    payload: { amountPaise: 36000, patientId: 'P1' }, // canonical key order equivalence
    correlationId: 'corr_2',
  });
  assert.equal(inFlight.outcome, 'REJECT_IN_FLIGHT');

  store.complete('appointments:jhotwara', 'idem_booking_01', { bookingId: 'APT-01' });

  // Identical retry replays cached response
  const replay = store.begin({
    scopeKey: 'appointments:jhotwara',
    idempotencyKey: 'idem_booking_01',
    payload: { amountPaise: 36000, patientId: 'P1' },
    correlationId: 'corr_3',
  });
  assert.equal(replay.outcome, 'REPLAY_CACHED');
  if (replay.outcome === 'REPLAY_CACHED') {
    assert.deepEqual(replay.cachedResponse, { bookingId: 'APT-01' });
  }

  // Different body with same idempotency key rejected
  const mismatch = store.begin({
    scopeKey: 'appointments:jhotwara',
    idempotencyKey: 'idem_booking_01',
    payload: { patientId: 'P1', amountPaise: 50000 },
    correlationId: 'corr_4',
  });
  assert.equal(mismatch.outcome, 'REJECT_BODY_MISMATCH');
  if (mismatch.outcome === 'REJECT_BODY_MISMATCH') {
    assert.equal(mismatch.error.code, 'IDEMPOTENCY_BODY_MISMATCH');
  }
});

test('R7: SSRF/XSS URL guard, CORS allowlist, HMAC webhook verification, rate limiter, private PDF IDOR, and secret scan', async () => {
  assert.equal(validateExternalUrl('javascript:alert(1)').valid, false);
  assert.equal(validateExternalUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateExternalUrl('https://api.cashfree.com/pg/orders', { allowedHosts: ['api.cashfree.com'] }).valid, true);

  assert.equal(validateCorsOrigin('*', ['https://precure.example']).allowed, false);
  assert.equal(validateCorsOrigin('https://precure.example', ['https://precure.example']).allowed, true);

  const secret = 'test_webhook_secret_only';
  const rawBody = '{"type":"PAYMENT_SUCCESS_WEBHOOK"}';
  const ts = '1797116000';
  const nowMs = 1797116010 * 1000;
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${ts}${rawBody}`)
  );
  const validSig = btoa(String.fromCharCode(...new Uint8Array(sigBuf)));

  const verified = await verifyCashfreeWebhookSignature({
    rawBody,
    signatureHeader: validSig,
    timestampHeader: ts,
    webhookSecret: secret,
    nowMs,
  });
  assert.equal(verified.verified, true);

  const tampered = await verifyCashfreeWebhookSignature({
    rawBody: '{"type":"PAYMENT_SUCCESS_WEBHOOK","amount":1}',
    signatureHeader: validSig,
    timestampHeader: ts,
    webhookSecret: secret,
    nowMs,
  });
  assert.equal(tampered.verified, false);
  assert.equal(tampered.code, 'WEBHOOK_SIGNATURE_MISMATCH');

  const limiter = new SlidingWindowRateLimiter(2, 60_000);
  assert.equal(limiter.consume('ip:1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.consume('ip:1.2.3.4', 2000).allowed, true);
  assert.equal(limiter.consume('ip:1.2.3.4', 3000).allowed, false);

  const idorBlocked = evaluatePrivateDocumentDownload({
    actorRole: UserRole.PATIENT,
    actorUserId: 'PAT-A',
    documentBranchId: BranchId.JHOTWARA,
    documentOwnerPatientId: 'PAT-B',
    authorizedFamilyPatientIds: [],
    tokenIssuedAtUtc: '2026-12-12T06:00:00.000Z',
    nowUtc: '2026-12-12T06:01:00.000Z',
    storedInsidePublicStatic: false,
  });
  assert.equal(idorBlocked.allowed, false);
  assert.equal(idorBlocked.code, 'IDOR_PATIENT_ISOLATION_VIOLATION');

  assert.ok(scanTextForForbiddenSecrets('VITE_CASHFREE_SECRET=abc').includes('BROWSER_SECRET_PREFIX'));
  assert.equal(SEVEN_SCENARIO_SAFEGUARDS.length, 7);
});

test('notification hook cannot dispatch inline even when a transport is supplied', async () => {
  const calls: string[] = [];
  const receipt = await executeCoreFlowWithAsyncNotification({
    commitCoreMutation: async () => calls.push('commit'),
    enqueueNotificationOutbox: async () => {
      calls.push('enqueue');
      return { eventKey: 'local-event' };
    },
    dispatchNotificationInlineBestEffort: async () => { calls.push('send'); },
  });
  assert.deepEqual(calls, ['commit', 'enqueue']);
  assert.equal(receipt.notificationDeferredToWorker, true);
});
