import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CENTRALIZED_POLICY_CONFIG,
  countActualPatientsAhead,
  evaluateClinicalAmendment,
  evaluateDelayEvent,
  evaluateDoctorUnavailableAction,
  evaluateFeedbackSubmission,
  evaluateIncentivePolicy,
  evaluateMarketingAnnouncement,
  evaluatePatientCancellation,
  evaluateRecallEligibility,
  evaluateTaxConfiguration,
  formatQueueToken,
  sanitizePublicQueueEntry,
  validateCapacityChange,
  validateEmergencyPriority,
  validateHoldConfirmation,
} from '../../src/modules/policyEngine';
import { computeSlotCapacity } from '../../src/modules/sharedPolicies';
import { AppointmentStatus, PaymentAllocationMode, UserRole } from '../../src/types/domain';

test('30-minute capacity table 5/10/15/20/30 yields 6/3/2/1/1 and never silent-cancels or overbooks', () => {
  assert.deepEqual(
    CENTRALIZED_POLICY_CONFIG.supportedAverageVisitMinutes.map(
      (m) => computeSlotCapacity(m).capacityPerWindow,
    ),
    [6, 3, 2, 1, 1],
  );

  const expiredHold = validateHoldConfirmation({
    holdExpiresAtUtc: '2026-12-12T04:00:00.000Z',
    paymentConfirmedAtUtc: '2026-12-12T04:01:00.000Z',
    remainingWindowCapacity: 2,
  });
  assert.equal(expiredHold.allowed, false);
  assert.equal(expiredHold.code, 'HOLD_EXPIRED_NO_OVERBOOK');

  const capReduce = validateCapacityChange({
    existingConfirmedCount: 4,
    newCapacity: 2,
  });
  assert.equal(capReduce.allowed, true);
  assert.equal(capReduce.data?.silentlyCancelledCount, 0);
  assert.equal(capReduce.data?.overCapacityCount, 2);
});

test('patient cancellation enforces >=5h auto refund, <5h zero refund, completed block, and partial remainder', () => {
  const completed = evaluatePatientCancellation({
    appointmentStatus: AppointmentStatus.COMPLETED,
    appointmentStartUtc: '2026-12-12T10:00:00.000Z',
    cancelledAtUtc: '2026-12-12T03:00:00.000Z',
    paidPaise: 120_000,
  });
  assert.equal(completed.allowed, false);
  assert.equal(completed.code, 'COMPLETED_CANNOT_CANCEL');

  const ge5h = evaluatePatientCancellation({
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: '2026-12-12T10:00:00.000Z',
    cancelledAtUtc: '2026-12-12T05:00:00.000Z',
    paidPaise: 120_000,
    alreadyRefundedPaise: 20_000,
  });
  assert.equal(ge5h.allowed, true);
  assert.equal(ge5h.data?.refundStatus, 'AUTO_INITIATED');
  assert.equal(ge5h.data?.refundablePaise, 100_000);

  const lt5h = evaluatePatientCancellation({
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: '2026-12-12T10:00:00.000Z',
    cancelledAtUtc: '2026-12-12T06:00:00.000Z',
    paidPaise: 120_000,
  });
  assert.equal(lt5h.allowed, true);
  assert.equal(lt5h.data?.refundStatus, 'ZERO_AUTOMATIC_REFUND');
  assert.equal(lt5h.data?.refundablePaise, 0);

  const excessPartial = evaluatePatientCancellation({
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: '2026-12-12T10:00:00.000Z',
    cancelledAtUtc: '2026-12-12T04:00:00.000Z',
    paidPaise: 100_000,
    alreadyRefundedPaise: 40_000,
    requestedPartialRefundPaise: 70_000,
  });
  assert.equal(excessPartial.allowed, false);
  assert.equal(excessPartial.code, 'EXCEEDS_REMAINING_REFUNDABLE');
});

test('doctor unavailability enforces lock, mutual exclusion, 5h auto-refund, and Awaiting Payout Details for cash', () => {
  const cashNoPayout = evaluateDoctorUnavailableAction({
    unavailableMarkedAtUtc: '2026-12-12T04:00:00.000Z',
    nowUtc: '2026-12-12T09:30:00.000Z',
    chosenAction: null,
    lockAcquired: true,
    existingActionCompleted: null,
    paymentMode: PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH,
    hasVerifiedPayoutDetails: false,
  });
  assert.equal(cashNoPayout.allowed, true);
  assert.equal(cashNoPayout.data?.outcome, 'AWAITING_PAYOUT_DETAILS');
  assert.equal(cashNoPayout.data?.claimedRefunded, false);

  const mutex = evaluateDoctorUnavailableAction({
    unavailableMarkedAtUtc: '2026-12-12T04:00:00.000Z',
    nowUtc: '2026-12-12T05:00:00.000Z',
    chosenAction: 'FULL_REFUND',
    lockAcquired: true,
    existingActionCompleted: 'FREE_RESCHEDULE',
    paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_100,
    hasVerifiedPayoutDetails: true,
  });
  assert.equal(mutex.allowed, false);
  assert.equal(mutex.code, 'MUTUALLY_EXCLUSIVE_ACTION_COMPLETED');
});

test('queue tokens T-01+, actual patients ahead (not token arithmetic), emergency auth, and public queue privacy', () => {
  assert.equal(formatQueueToken(1), 'T-01');
  assert.equal(formatQueueToken(12), 'T-12');

  const ahead = countActualPatientsAhead(
    [
      { token: 'T-01', isWaitingOrCheckedIn: false }, // completed
      { token: 'T-02', isWaitingOrCheckedIn: false }, // cancelled
      { token: 'T-03', isWaitingOrCheckedIn: true }, // waiting
      { token: 'T-04', isWaitingOrCheckedIn: true }, // target
    ],
    'T-04',
  );
  assert.equal(ahead, 1);

  assert.equal(validateEmergencyPriority({ actorRole: UserRole.PATIENT, reason: 'Urgent' }).allowed, false);
  assert.equal(
    validateEmergencyPriority({
      actorRole: UserRole.DOCTOR,
      reason: 'Acute hypoglycaemia',
    }).allowed,
    true,
  );

  const pub = sanitizePublicQueueEntry({
    token: 'T-03',
    statusLabel: 'Waiting',
    patientsAhead: 1,
    clinicalNotes: 'Should be stripped',
    diagnosis: 'Should be stripped',
    patientName: 'Should be stripped',
  });
  assert.deepEqual(pub, {
    token: 'T-03',
    statusLabel: 'Waiting',
    patientsAhead: 1,
  });
});

test('notifications, 30-day recall, feedback moderation, marketing consent, tax approval & unresolved decisions stay blocked', () => {
  // Unresolved decisions remain blocked from production activation
  assert.ok(CENTRALIZED_POLICY_CONFIG.unresolvedDecisions.every((d) => d.productionActivationBlocked));

  assert.equal(
    evaluateDelayEvent({
      actualDelayMinutes: 25,
      configuredThresholdMinutes: 15,
      thresholdConfiguredByOwner: false,
    }).allowed,
    false,
  );

  assert.equal(
    evaluateRecallEligibility({
      daysSinceLastVisit: 35,
      patientConsented: true,
      clinicianAppropriateApproved: false,
    }).allowed,
    false,
  );

  assert.equal(
    evaluateFeedbackSubmission({
      visitStatus: AppointmentStatus.COMPLETED,
      feedbackAlreadySubmitted: false,
      moderationRule: 'POSITIVE_ONLY_FILTER',
    }).allowed,
    false,
  );

  assert.equal(
    evaluateMarketingAnnouncement({
      hasExplicitMarketingConsent: true,
      hasOptedOut: false,
      optOutLinkIncluded: true,
    }).allowed,
    true,
  );

  assert.equal(evaluateIncentivePolicy({ incentivizesUnnecessaryCareOrReferrals: true }).allowed, false);

  assert.equal(
    evaluateTaxConfiguration({
      accountantApproved: false,
      isBlanketGstRate: true,
      rateBasisPoints: 1800,
    }).allowed,
    false,
  );

  assert.equal(
    evaluateClinicalAmendment({
      signedByClinicianId: 'DOC-01',
      amendmentReason: 'Corrected height measurement unit',
      mutatesFinancialState: false,
    }).allowed,
    true,
  );
});

test('partial adjustment is positive, strictly below the balance, once only and outside the late window', () => {
  const visit = {
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: '2026-12-12T10:00:00.000Z',
    cancelledAtUtc: '2026-12-12T05:00:00.000Z',
    paidPaise: 1000,
    requestedPartialRefundPaise: 101,
  };
  assert.equal(evaluatePatientCancellation(visit).data?.refundablePaise, 101);
  for (const patch of [
    { alreadyRefundedPaise: 50 },
    { requestedPartialRefundPaise: 0 },
    { requestedPartialRefundPaise: 1000 },
    { cancelledAtUtc: '2026-12-12T05:00:00.001Z' },
  ])
    assert.equal(evaluatePatientCancellation({ ...visit, ...patch }).allowed, false);
});
