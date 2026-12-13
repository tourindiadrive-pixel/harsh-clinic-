import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import test from 'node:test';
import { verifyCashfreeWebhookSignature } from '../../src/core/security';
import { validateHoldConfirmation } from '../../src/modules/policyEngine';
import {
  evaluateCheckoutAttemptRetry,
  mapCashfreeWebhookEvent,
  reconcileRefundWebhookEvent,
} from '../../src/modules/safeguards';

const webhookSecret = randomBytes(32).toString('hex');
const nowMs = Date.parse('2027-01-01T04:05:00Z');
async function callback(eventType: string, delay = 0, tamper = false) {
  const rawBody = JSON.stringify({ eventType, ref: 'SYN' });
  const timestampHeader = String(nowMs - delay);
  const signatureHeader = createHmac('sha256', webhookSecret)
    .update(timestampHeader + rawBody)
    .digest('base64');
  const result = await verifyCashfreeWebhookSignature({
    rawBody: tamper ? rawBody + ' ' : rawBody,
    webhookSecret,
    nowMs,
    timestampHeader,
    signatureHeader,
  });
  return mapCashfreeWebhookEvent({
    signatureVerified: result.verified,
    eventType,
    refundStatusRaw: 'SUCCESS',
  });
}

test('T02 signed delayed capture cannot confirm a filled slot after hold expiry', async () => {
  assert.equal((await callback('PAYMENT_SUCCESS_WEBHOOK', 120000)).data?.kind, 'PAYMENT_CAPTURED');
  const hold = validateHoldConfirmation({
    holdExpiresAtUtc: '2027-01-01T04:04:00Z',
    paymentConfirmedAtUtc: new Date(nowMs).toISOString(),
    remainingWindowCapacity: 0,
  });
  assert.equal(hold.allowed, false);
  assert.equal(hold.code, 'HOLD_EXPIRED_NO_OVERBOOK');
});

test('failed and abandoned checkout reuse the reference only within the active hold', async () => {
  for (const status of ['FAILED', 'ABANDONED'] as const) {
    assert.equal(
      (await callback(status === 'FAILED' ? 'PAYMENT_FAILED_WEBHOOK' : 'PAYMENT_USER_DROPPED_WEBHOOK')).data
        ?.kind,
      `PAYMENT_${status}`,
    );
    const attempt = {
      existingAttemptStatus: status,
      paymentReference: 'PG270101_AABBCCDDEEFF',
      holdExpiresAtUtc: '2027-01-01T04:06:00Z',
      retryRequestedAtUtc: new Date(nowMs).toISOString(),
      remainingWindowCapacity: 1,
    };
    assert.deepEqual(evaluateCheckoutAttemptRetry(attempt).data, {
      reusePaymentReference: attempt.paymentReference,
      createNewOrder: false,
    });
    assert.equal(
      evaluateCheckoutAttemptRetry({
        ...attempt,
        existingAttemptStatus: 'PAID',
      }).allowed,
      false,
    );
    assert.equal(evaluateCheckoutAttemptRetry({ ...attempt, remainingWindowCapacity: 0 }).allowed, false);
  }
});

test('T03 stale and changed signatures rejected; refund replay and delayed pending event preserve exact paise', async () => {
  for (const result of [
    await callback('REFUND_STATUS_WEBHOOK', 300001),
    await callback('REFUND_STATUS_WEBHOOK', 0, true),
  ])
    assert.equal(result.allowed, false);
  const event = await callback('REFUND_STATUS_WEBHOOK');
  assert.ok(event.data?.kind === 'REFUND_STATUS_UPDATE');
  const input = {
    eventId: 'evt1',
    processedEventIds: [],
    paidPaise: 5025,
    alreadyRefundedPaise: 0,
    attemptAmountPaise: 1011,
    currentState: 'INITIATED',
    providerRefundStatus: event.data.refundStatus,
  } as const;
  const first = reconcileRefundWebhookEvent(input);
  assert.equal(first.data?.refundedLedgerPaise, 1011);
  for (const replay of [
    { eventId: 'evt1', providerRefundStatus: 'SUCCESS' },
    { eventId: 'evt2', providerRefundStatus: 'PENDING' },
    { eventId: 'evt3', providerRefundStatus: 'SUCCESS' },
    { eventId: 'evt4', providerRefundStatus: 'FAILED' },
  ] as const) {
    const next = reconcileRefundWebhookEvent({
      ...input,
      ...replay,
      currentState: first.data.nextState,
      alreadyRefundedPaise: first.data.refundedLedgerPaise,
      processedEventIds: ['evt1'],
    });
    assert.deepEqual(next.data, {
      nextState: 'REFUNDED',
      refundedLedgerPaise: 1011,
      remainingRefundablePaise: 4014,
      idempotentNoOp: true,
    });
  }
});

test('sandbox checkout UI distinguishes confirmed test payments from incomplete and late captures', async () => {
  const { sandboxNotice, runSandboxCheckout } = await import('../../src/api/sandboxCheckout');
  assert.match(sandboxNotice('SUCCESS', 'CONFIRMED'), /No live charge/);
  assert.match(sandboxNotice('SUCCESS', 'PENDING_PAYMENT'), /not confirmed/);
  assert.match(sandboxNotice('REFUND_REQUIRED', 'EXPIRED'), /Refund review required/);
  await assert.rejects(runSandboxCheckout('PG270101_AABBCCDDEEFF', 'test-key'), /Sandbox disabled/);
});

test('refund failure preserves the balance and a cash wait cannot post provider success', () => {
  const input = {
    eventId: 'evt',
    processedEventIds: [],
    paidPaise: 500,
    alreadyRefundedPaise: 0,
    attemptAmountPaise: 500,
  };
  const failed = reconcileRefundWebhookEvent({
    ...input,
    currentState: 'INITIATED',
    providerRefundStatus: 'FAILED',
  });
  assert.equal(failed.data?.nextState, 'REFUND_FAILED_RECONCILE');
  assert.equal(failed.data?.remainingRefundablePaise, 500);
  for (const currentState of ['NONE', 'AWAITING_PAYOUT_DETAILS'] as const) {
    assert.equal(
      reconcileRefundWebhookEvent({
        ...input,
        currentState,
        providerRefundStatus: 'SUCCESS',
      }).allowed,
      false,
    );
  }
});

test('Cashfree signature uses canonical decimal timestamps, raw bytes and bounded replay tolerance', async () => {
  const rawBody = '{"order_amount":30.00}';
  const sign = (timestampHeader: string) => ({
    timestampHeader, rawBody, nowMs, webhookSecret,
    signatureHeader: createHmac('sha256', webhookSecret).update(timestampHeader + rawBody).digest('base64'),
  });
  const signed = sign(String(nowMs));
  assert.equal((await verifyCashfreeWebhookSignature(signed)).verified, true);
  for (const bad of [
    sign(` ${nowMs}`), sign(`${nowMs}.0`), sign(`${nowMs}e0`), sign(String(nowMs + 300001)),
    { ...signed, rawBody: JSON.stringify(JSON.parse(rawBody)) },
    { ...signed, signatureHeader: signed.signatureHeader + ' ' },
    { ...signed, nowMs: Number.NaN }, { ...signed, maxSkewSeconds: Infinity },
  ]) assert.equal((await verifyCashfreeWebhookSignature(bad)).verified, false);
});
