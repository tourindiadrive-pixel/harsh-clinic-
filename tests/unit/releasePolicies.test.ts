import assert from 'node:assert/strict';
import test from 'node:test';
import { AppointmentStatus } from '../../src/types/domain';
import {
  evaluatePatientCancellation,
  evaluateRecallEligibility,
  evaluateDelayEvent,
  evaluateMarketingAnnouncement,
  evaluateFeedbackSubmission,
} from '../../src/modules/policyEngine';
import { buildSafeCsv } from '../../src/core/errors';

test('T04 full paid refund at exactly 5h, none at 4h59m', () => {
  for (const [minute, amount] of [
    ['00', 13501],
    ['01', 0],
  ] as const) {
    const res = evaluatePatientCancellation({
      appointmentStatus: AppointmentStatus.CONFIRMED,
      appointmentStartUtc: '2027-01-10T10:00:00Z',
      cancelledAtUtc: `2027-01-10T05:${minute}:00Z`,
      paidPaise: 13501,
    });
    assert.ok(res.allowed);
    assert.equal(res.data?.refundablePaise, amount);
    assert.equal(res.data.refundStatus, amount ? 'AUTO_INITIATED' : 'ZERO_AUTOMATIC_REFUND');
  }
});

test('T12 CSV escaping and VIP opt-out take precedence over prior consent', () => {
  const csv = buildSafeCsv(['ref'], [['=1+2'], ['+1'], ['@test'], ['-2'], ['a,"b"']]);
  assert.equal(csv, `"ref"\r\n"'=1+2"\r\n"'+1"\r\n"'@test"\r\n"'-2"\r\n"a,""b"""`);
  assert.equal(
    evaluateMarketingAnnouncement({
      hasExplicitMarketingConsent: true,
      hasOptedOut: true,
      optOutLinkIncluded: true,
    }).allowed,
    false
  );
});

test('T13 reviews require a completed visit and block duplicates', () => {
  for (const visitStatus of Object.values(AppointmentStatus))
    for (const feedbackAlreadySubmitted of [true, false]) {
      assert.equal(
        evaluateFeedbackSubmission({
          visitStatus,
          feedbackAlreadySubmitted,
          moderationRule: 'PRIVACY_AND_ABUSE_ONLY',
        }).allowed,
        visitStatus === AppointmentStatus.COMPLETED && !feedbackAlreadySubmitted
      );
    }
});

test('T20 exact delay boundary and 30-day recall require owner, clinician and patient gates', () => {
  for (const thresholdConfiguredByOwner of [true, false])
    for (const actualDelayMinutes of [14, 15, 16]) {
      assert.equal(
        evaluateDelayEvent({ actualDelayMinutes, configuredThresholdMinutes: 15, thresholdConfiguredByOwner })
          .data?.shouldEmitDelayEvent,
        thresholdConfiguredByOwner && actualDelayMinutes > 15
      );
    }
  for (const patientConsented of [true, false])
    for (const clinicianAppropriateApproved of [true, false]) {
      assert.equal(
        evaluateRecallEligibility({ daysSinceLastVisit: 30, patientConsented, clinicianAppropriateApproved })
          .allowed,
        patientConsented && clinicianAppropriateApproved
      );
    }
});
