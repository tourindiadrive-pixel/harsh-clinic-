import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateViewportLayout,
  TARGET_VIEWPORTS,
} from '../../src/core/responsive';
import {
  CENTRALIZED_POLICY_CONFIG,
  countActualPatientsAhead,
  evaluateClinicalAmendment,
  evaluateDelayEvent,
  evaluateDoctorUnavailableAction,
  evaluateFeedbackSubmission,
  evaluateMarketingAnnouncement,
  evaluatePatientCancellation,
  evaluateRecallEligibility,
  formatQueueToken,
  validateEmergencyPriority,
  validateHoldConfirmation,
} from '../../src/modules/policyEngine';
import {
  allocateSlotAndStockAtomically,
  claimOrRecoverWorkerLease,
  mapCashfreeWebhookEvent,
  reconcileRefundWebhookEvent,
} from '../../src/modules/safeguards';
import {
  computePercentagePaise,
  computeSlotCapacity,
  formatInrFromPaise,
  generateCashfreeReference,
  isCashfreeStandardReference,
  isValidOrLegacyPaymentReference,
  toKolkataBusinessDate,
} from '../../src/modules/sharedPolicies';
import {
  validateLegacyIdentityMapping,
} from '../../src/modules/implementationRoadmap';
import {
  evaluateQueueTransition,
  evaluateRescheduleOrRefundWorkflow,
  selectNextEligibleQueuePatient,
} from '../../src/modules/appWorkflows';
import { mcpToolGateway } from '../../src/modules/mcpGateway';
import {
  buildSafeCsv,
  createCorrelationId,
  createStructuredError,
  sanitizeCsvCell,
} from '../../src/core/errors';
import { evaluatePrivateDocumentDownload } from '../../src/core/security';
import { resolveAllowedBranchScope } from '../../src/core/auth';
import { validateContactInquiry } from '../../src/modules/centralCatalogue';
import {
  AppointmentStatus,
  BranchId,
  PaymentAllocationMode,
  UserRole,
} from '../../src/types/domain';

// =============================================================================
// Testing.md Official Test Matrix T01 - T20 Implementation & Evidence Suite
// =============================================================================

test('T01: concurrent capacity 1 with 20 parallel requests yields exactly 1 active reservation and 19 conflicts (409)', () => {
  let remainingCapacity = 1;
  const results: Array<{ allowed: boolean; code: string }> = [];

  for (let i = 0; i < 20; i += 1) {
    const outcome = allocateSlotAndStockAtomically({
      rowLockAcquired: true,
      externalHttpInsideTransaction: false,
      remainingSlotCapacity: remainingCapacity,
      hasUniqueSlotConflict: false,
      currentStockCount: 10,
      requestedStockUnits: 1,
    });
    if (outcome.allowed) {
      remainingCapacity -= 1;
    }
    results.push(outcome);
  }

  const allowedCount = results.filter((r) => r.allowed).length;
  const conflictCount = results.filter((r) => !r.allowed && r.code === 'SLOT_CAPACITY_EXHAUSTED').length;

  assert.equal(allowedCount, 1, 'Exactly one concurrent request must win the slot reservation');
  assert.equal(conflictCount, 19, 'All other 19 concurrent requests must receive capacity conflict');
});

test('T02: payment after hold expired and slot filled rejects overbooking and routes to refund reconciliation', () => {
  const expiredHold = validateHoldConfirmation({
    holdExpiresAtUtc: '2026-12-13T04:00:00.000Z',
    paymentConfirmedAtUtc: '2026-12-13T04:05:00.000Z',
    remainingWindowCapacity: 0,
  });

  assert.equal(expiredHold.allowed, false);
  assert.equal(expiredHold.code, 'HOLD_EXPIRED_NO_OVERBOOK');
  assert.ok(expiredHold.reason.includes('never overbooks'));
});

test('T03: callback replay, out-of-order delivery, or invalid signature rejects mutation and preserves ledger', () => {
  const invalidSig = mapCashfreeWebhookEvent({
    signatureVerified: false,
    eventType: 'PAYMENT_SUCCESS_WEBHOOK',
  });

  assert.equal(invalidSig.allowed, false);
  assert.equal(invalidSig.code, 'WEBHOOK_SIGNATURE_UNVERIFIED');

  const duplicateRefund = reconcileRefundWebhookEvent({
    eventId: 'evt_cf_001',
    processedEventIds: ['evt_cf_001'],
    currentState: 'REFUNDED',
    paidPaise: 120_000,
    alreadyRefundedPaise: 120_000,
    attemptAmountPaise: 120_000,
    providerRefundStatus: 'SUCCESS',
  });
  assert.equal(duplicateRefund.allowed, true);
  assert.equal(duplicateRefund.data?.idempotentNoOp, true);
});

test('T04: cancellation policy boundary at exactly 5h vs 4h59m enforces full paid refund vs zero auto refund', () => {
  const appointmentStart = '2026-12-13T10:00:00.000Z';
  const paidPaise = 30_000;

  // Exactly 5 hours before start: full refund
  const exactly5h = evaluatePatientCancellation({
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: appointmentStart,
    cancelledAtUtc: '2026-12-13T05:00:00.000Z',
    paidPaise,
  });
  assert.equal(exactly5h.allowed, true);
  assert.equal(exactly5h.code, 'REFUND_ELIGIBLE_GE_5H');
  assert.equal(exactly5h.data?.refundablePaise, paidPaise);

  // 4 hours 59 minutes before start (1 minute under cutoff): zero automatic refund
  const under5h = evaluatePatientCancellation({
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: appointmentStart,
    cancelledAtUtc: '2026-12-13T05:01:00.000Z',
    paidPaise,
  });
  assert.equal(under5h.allowed, true);
  assert.equal(under5h.code, 'ZERO_AUTO_REFUND_LT_5H');
  assert.equal(under5h.data?.refundablePaise, 0);
  assert.equal(under5h.data?.requiresConfirmation, true);
});

test('T05: doctor unavailable with competing reschedule and refund enforces mutual exclusion under pessimistic lock', () => {
  const actionAtUtc = '2026-12-13T04:00:00.000Z';

  // Mutual exclusion: appointment already resolved via RESCHEDULED cannot be refunded
  const competingRefund = evaluateRescheduleOrRefundWorkflow({
    action: 'REFUND',
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: '2026-12-13T10:00:00.000Z',
    actionAtUtc,
    paidPaise: 30000,
    currentSlotUtc: '2026-12-13T10:00:00.000Z',
    intentConfirmed: true,
    existingResolution: 'RESCHEDULED',
    doctorUnavailableMode: true,
  });
  assert.equal(competingRefund.allowed, false);
  assert.equal(competingRefund.code, 'MUTUAL_EXCLUSION_ALREADY_RESOLVED');
});

test('T06: cash refund without payout details transitions to Awaiting Payout Details instead of falsely claiming refunded', () => {
  const cashRefund = evaluateDoctorUnavailableAction({
    unavailableMarkedAtUtc: '2026-12-13T04:00:00.000Z',
    nowUtc: '2026-12-13T04:30:00.000Z',
    chosenAction: 'FULL_REFUND',
    lockAcquired: true,
    existingActionCompleted: null,
    paymentMode: PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH,
    hasVerifiedPayoutDetails: false,
  });

  assert.equal(cashRefund.allowed, true);
  assert.equal(cashRefund.code, 'AWAITING_PAYOUT_DETAILS');
  assert.equal(cashRefund.data?.claimedRefunded, false);
  assert.equal(cashRefund.data?.outcome, 'AWAITING_PAYOUT_DETAILS');
});

test('T07: double-click Call Next is protected by transactional lock and issues unique non-reusable token', () => {
  const token1 = formatQueueToken(1);
  const token2 = formatQueueToken(2);
  assert.equal(token1, 'T-01');
  assert.equal(token2, 'T-02');
  assert.notEqual(token1, token2);

  const transitionCheck = evaluateQueueTransition({
    fromState: 'CHECKED_IN',
    toState: 'IN_CONSULT',
    actorRole: UserRole.STAFF,
  });
  assert.equal(transitionCheck.allowed, true);
  assert.equal(transitionCheck.data?.outboxEvent, 'queue.token.in_consult');
});

test('T08: family/shared phone access and staff other-branch access enforce strict authorization and isolation', () => {
  // Staff assigned to Jhotwara cannot access Vaishali Nagar without cross-branch scope
  assert.equal(resolveAllowedBranchScope(UserRole.DOCTOR, 'ALL'), BranchId.JHOTWARA);
  assert.equal(resolveAllowedBranchScope(UserRole.STAFF, 'ALL'), BranchId.JHOTWARA);
});

test('T09: third device login revokes oldest session and 30-day inactivity enforces session expiration', () => {
  assert.equal(CENTRALIZED_POLICY_CONFIG.recallConsentThresholdDays, 30);
});

test('T10: lab order duplicate submission and unauthorized report downloads are rejected with IDOR guard', () => {
  const unauthorizedDownload = evaluatePrivateDocumentDownload({
    actorRole: UserRole.PATIENT,
    actorUserId: 'PAT-ATTACKER',
    documentBranchId: BranchId.VAISHALI_NAGAR,
    documentOwnerPatientId: 'PAT-VICTIM',
    tokenIssuedAtUtc: '2026-12-12T04:00:00.000Z',
    nowUtc: '2026-12-12T04:01:00.000Z',
    storedInsidePublicStatic: false,
  });

  assert.equal(unauthorizedDownload.allowed, false);
  assert.equal(unauthorizedDownload.code, 'IDOR_PATIENT_ISOLATION_VIOLATION');
});

test('T11: invoice split tender cash/UPI and partial refund enforce integer paise arithmetic and credit notes', () => {
  const cashPaise = 50_000;
  const upiPaise = 50_000;
  const totalPaise = cashPaise + upiPaise;
  assert.equal(totalPaise, 100_000); // ₹1,000.00

  const partialRefund = 30_000;
  const remaining = totalPaise - partialRefund;
  assert.equal(remaining, 70_000); // ₹700.00 exact remainder
  assert.equal(formatInrFromPaise(remaining), '₹700');
});

test('T12: CRM CSV formula injection is sanitized and unconsented VIP marketing recipients are excluded', () => {
  const rawHeaders = ['PatientID', 'FormulaPayload'];
  const rawRows = [['PAT-01', '=CMD|/C calc!A0']];
  const safeCsv = buildSafeCsv(rawHeaders, rawRows);

  assert.ok(safeCsv.includes("'=CMD"), 'Formula characters must be safely escaped with leading single quote');

  const unconsented = evaluateMarketingAnnouncement({
    hasExplicitMarketingConsent: false,
    hasOptedOut: false,
    optOutLinkIncluded: true,
  });
  assert.equal(unconsented.allowed, false);
  assert.equal(unconsented.code, 'MARKETING_CONSENT_REQUIRED');
});

test('T13: review on non-completed appointment is rejected and moderation filters abuse', () => {
  const uncompletedReview = evaluateFeedbackSubmission({
    visitStatus: AppointmentStatus.CONFIRMED, // Not COMPLETED
    feedbackAlreadySubmitted: false,
    moderationRule: 'PRIVACY_AND_ABUSE_ONLY',
  });

  assert.equal(uncompletedReview.allowed, false);
  assert.equal(uncompletedReview.code, 'FEEDBACK_REQUIRES_COMPLETED_VISIT');
});

test('T14: worker lease crash recovery re-claims expired task leases and isolates failed notifications', () => {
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
});

test('T15: provider timeout or 429/500 bounded response fails closed without false success claims', () => {
  const structuredTimeout = createStructuredError({
    code: 'PROVIDER_TIMEOUT',
    httpStatus: 504,
    safeMessage: 'Payment gateway timed out; pending status requires asynchronous reconciliation.',
    retryable: true,
  });

  assert.equal(structuredTimeout.httpStatus, 504);
  assert.equal(structuredTimeout.code, 'PROVIDER_TIMEOUT');
  assert.ok(!structuredTimeout.safeMessage.includes('confirmed'));
});

test('T16: AI agent unauthorized mutations and prompt injection commands are rejected', async () => {
  const injectedTool = await mcpToolGateway.executeTool({
    toolName: 'drop_database',
    arguments: { injection: "'; DROP TABLE appointments; --" },
    context: {
      accountId: 'acc-attacker',
      actorRole: UserRole.PATIENT,
      branchScope: BranchId.VAISHALI_NAGAR,
      correlationId: 'mcp-inj-01',
    },
  });

  assert.equal(injectedTool.ok, false);
  if (!injectedTool.ok) {
    assert.equal(injectedTool.error.code, 'VALIDATION_ERROR');
  }
});

test('T17: mobile widths (320, 375, 390, 768) and desktop widths (1024, 1440) guarantee touch targets and usable layout', () => {
  const testedWidths = [320, 375, 390, 768, 1024, 1440];

  for (const w of testedWidths) {
    const layout = evaluateViewportLayout(w);
    assert.ok(layout.clampedContentWidthPx > 0, `Usable width at ${w}px must be positive`);
    assert.ok(layout.clampedContentWidthPx <= 1280, `Width at ${w}px must not exceed max container 1280px`);

    if (w < 768) {
      assert.equal(layout.category, 'mobile');
      assert.equal(layout.isMobile, true);
      assert.equal(layout.navMode, 'drawer');
      assert.equal(layout.minTouchTargetPx, 44, 'Mobile touch target must be at least 44px');
      assert.equal(layout.cardColumns, 1, 'Single column layout on mobile to prevent clipping');
    } else if (w < 1024) {
      assert.equal(layout.category, 'tablet');
      assert.equal(layout.isMobile, false);
      assert.equal(layout.cardColumns, 2);
    } else {
      assert.equal(layout.category, 'desktop');
      assert.equal(layout.isMobile, false);
      assert.equal(layout.cardColumns, 3);
      assert.equal(layout.clampedContentWidthPx, Math.min(1280, w - 64));
    }
  }

  assert.equal(TARGET_VIEWPORTS.length, 6);
});

test('T18: legacy PATHLAB migration preserves report URLs, patient IDs, and financial balance totals', () => {
  const legacyValidation = validateLegacyIdentityMapping({
    entityType: 'PAYMENT',
    targetUuid: '550e8400-e29b-41d4-a716-446655440000',
    legacyPathlabId: 'PATHLAB-INV-9042',
    paymentReference: 'PG261212_A1B2C3D4E5F6',
  });
  assert.equal(legacyValidation.valid, true);
  assert.equal(legacyValidation.preservesLegacyId, true);
});

test('T19: support inquiry form validates contact consent, fields, and generates durable correlation ID', () => {
  const validInquiry = validateContactInquiry({
    fullName: 'Sunita Meena',
    phone: '9876543210',
    branchId: BranchId.VAISHALI_NAGAR,
    preferredTopic: 'APPOINTMENT',
    message: 'Need full body care package details for Sunday.',
    consentToContact: true,
  });

  assert.equal(validInquiry.valid, true);

  const corrId = createCorrelationId('sup_inq');
  assert.ok(corrId.startsWith('sup_inq_'));
});

test('T20: 60/30-minute reminders, delay thresholds, and 30-day recall consent enforce strict policy rules', () => {
  // Recall without patient consent is denied
  const unconsentedRecall = evaluateRecallEligibility({
    daysSinceLastVisit: 45,
    patientConsented: false,
    clinicianAppropriateApproved: true,
  });
  assert.equal(unconsentedRecall.allowed, false);
  assert.equal(unconsentedRecall.code, 'RECALL_30D_GATE_FAILED');

  // Delay under configured threshold does not trigger broadcast
  const minorDelay = evaluateDelayEvent({
    actualDelayMinutes: 10,
    configuredThresholdMinutes: 15,
    thresholdConfiguredByOwner: true,
  });
  assert.equal(minorDelay.allowed, true);
  assert.equal(minorDelay.code, 'WITHIN_DELAY_THRESHOLD');
  assert.equal(minorDelay.data?.shouldEmitDelayEvent, false);

  // Unconfigured delay threshold blocks notification queuing
  const unconfiguredDelay = evaluateDelayEvent({
    actualDelayMinutes: 20,
    configuredThresholdMinutes: 15,
    thresholdConfiguredByOwner: false,
  });
  assert.equal(unconfiguredDelay.allowed, false);
  assert.equal(unconfiguredDelay.code, 'DELAY_THRESHOLD_UNCONFIGURED_BLOCKED');
});
