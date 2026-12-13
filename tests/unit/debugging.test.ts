import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canMutateBranchScope, resolveAllowedBranchScope } from '../../src/core/auth';
import { AppointmentStatus, BranchId, UserRole } from '../../src/types/domain';
import { patientsAhead } from '../../src/modules/queueSnapshot';
import { SYNTHETIC_APPOINTMENTS } from '../../src/modules/moduleRegistry';
import { evaluateDelayEvent } from '../../src/modules/policyEngine';
import { upcomingClinicDates } from '../../src/modules/sharedPolicies';

test('branch assignment is required for staff and cannot be replaced by a selected filter', () => {
  for (const actorRole of [UserRole.DOCTOR, UserRole.STAFF]) {
    assert.equal(canMutateBranchScope({ actorRole, targetBranchId: BranchId.JHOTWARA }), false);
    assert.equal(
      resolveAllowedBranchScope(actorRole, BranchId.JHOTWARA, BranchId.VAISHALI_NAGAR),
      BranchId.VAISHALI_NAGAR,
    );
  }
});

test('patients ahead counts priority and sequence in exactly one practitioner, date and branch', () => {
  const target = { ...SYNTHETIC_APPOINTMENTS[0], queueSequence: 5 };
  const earlier = { ...target, id: 'a', queueSequence: 1 };
  const rows = [
    target,
    earlier,
    { ...earlier, id: 'b', branchId: BranchId.VAISHALI_NAGAR },
    { ...earlier, id: 'c', practitionerId: 'other' },
    { ...earlier, id: 'd', kolkataBusinessDate: '2027-02-01' },
    { ...target, id: 'e', queueSequence: 7, status: AppointmentStatus.CHECKED_IN },
  ];
  assert.equal(patientsAhead(rows, target, {}), 2);
  assert.equal(patientsAhead(rows, target, { a: 'CALLED', e: 'COMPLETED' }), 0);
  assert.equal(patientsAhead(rows, target, { [target.id]: 'CHECKED_IN' }), 0);
});

test('invalid delay cannot trigger a notification or claim delivery', () => {
  for (const actualDelayMinutes of [-1, 0.5, NaN, 181]) {
    const result = evaluateDelayEvent({
      actualDelayMinutes,
      thresholdConfiguredByOwner: true,
      configuredThresholdMinutes: 15,
    });
    assert.equal(result.allowed, false);
    assert.equal(result.data?.shouldEmitDelayEvent, false);
  }
});

test('tomorrow advances at Kolkata midnight, including the year boundary', () => {
  assert.equal(upcomingClinicDates(Date.parse('2026-12-30T18:29:59Z'))[0].datePrefix, '2026-12-31');
  assert.equal(upcomingClinicDates(Date.parse('2026-12-30T18:30:00Z'))[0].datePrefix, '2027-01-01');
});
