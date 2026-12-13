import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateDoctorDiagnosticReferral,
  evaluateLabStageTransition,
  evaluateQueueTransition,
  evaluateRescheduleOrRefundWorkflow,
  reserveSlotViaUnifiedEngine,
  selectNextEligibleQueuePatient,
} from '../../src/modules/appWorkflows';
import { CENTRAL_CATALOGUE_ITEMS } from '../../src/modules/centralCatalogue';
import {
  AppointmentStatus,
  BranchId,
  PaymentAllocationMode,
  UserRole,
} from '../../src/types/domain';

test('unified reservation engine blocks unverified PFT and fails closed without fake confirmation across public and staff channels', async () => {
  const pft = CENTRAL_CATALOGUE_ITEMS.find(
    (c) => c.availabilityStatus === 'UNVERIFIED_AVAILABILITY'
  )!;
  assert.ok(pft);

  const blockedPft = await reserveSlotViaUnifiedEngine({
    channel: 'PUBLIC_WEB',
    actorRole: UserRole.PATIENT,
    branchId: BranchId.VAISHALI_NAGAR,
    assignedBranchId: BranchId.VAISHALI_NAGAR,
    item: pft,
    resourceId: 'res-syn-04',
    patientId: 'SYN-PAT-0101',
    slotStartUtcIso: '2026-12-13T04:00:00.000Z',
    durationMinutes: 30,
    paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_30,
    rebookingAfter30DaysConsent: false,
  });
  assert.equal(blockedPft.ok, false);
  if (!blockedPft.ok) {
    assert.equal(blockedPft.error.code, 'CONFLICT_CAPACITY_EXHAUSTED');
  }

  const diet = CENTRAL_CATALOGUE_ITEMS.find((c) => c.id === 'SRV-DIET-01')!;
  const walkIn = await reserveSlotViaUnifiedEngine({
    channel: 'STAFF_PORTAL',
    actorRole: UserRole.STAFF,
    branchId: BranchId.JHOTWARA,
    assignedBranchId: BranchId.JHOTWARA,
    item: diet,
    resourceId: 'res-syn-01',
    patientId: 'SYN-PAT-DESK-01',
    slotStartUtcIso: '2026-12-13T04:00:00.000Z',
    durationMinutes: 30,
    paymentMode: PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH,
    rebookingAfter30DaysConsent: true,
  });
  assert.equal(walkIn.ok, false);
  if (!walkIn.ok) {
    assert.equal(walkIn.error.code, 'BACKEND_NOT_CONFIGURED');
  }
});

test('queue state machine enforces audited transitions and atomic Call Next selection', () => {
  const missingReason = evaluateQueueTransition({
    fromState: 'WAITING',
    toState: 'SKIPPED',
    actorRole: UserRole.STAFF,
    auditReason: '',
  });
  assert.equal(missingReason.allowed, false);
  assert.equal(missingReason.code, 'QUEUE_AUDIT_REASON_REQUIRED');

  const validSkip = evaluateQueueTransition({
    fromState: 'CHECKED_IN',
    toState: 'SKIPPED',
    actorRole: UserRole.STAFF,
    auditReason: 'Patient stepped out for sample collection',
  });
  assert.equal(validSkip.allowed, true);
  assert.equal(validSkip.data?.outboxEvent, 'queue.token.skipped');

  const terminalBlock = evaluateQueueTransition({
    fromState: 'COMPLETED',
    toState: 'CHECKED_IN',
    actorRole: UserRole.STAFF,
  });
  assert.equal(terminalBlock.allowed, false);
  assert.equal(terminalBlock.code, 'QUEUE_INVALID_TRANSITION');

  const next = selectNextEligibleQueuePatient([
    { id: 'A1', queueSequence: 1, state: 'SKIPPED' },
    { id: 'A2', queueSequence: 2, state: 'WAITING' },
    { id: 'A3', queueSequence: 3, state: 'CHECKED_IN' },
  ]);
  assert.equal(next?.id, 'A3');
});

test('reschedule/refund workflow enforces intent confirmation, mutual exclusion, and 5-hour refund rules', () => {
  const unconfirmed = evaluateRescheduleOrRefundWorkflow({
    action: 'RESCHEDULE',
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: '2026-12-13T10:00:00.000Z',
    actionAtUtc: '2026-12-13T03:00:00.000Z',
    paidPaise: 30000,
    currentSlotUtc: '2026-12-13T10:00:00.000Z',
    targetSlotUtc: '2026-12-14T05:00:00.000Z',
    intentConfirmed: false,
  });
  assert.equal(unconfirmed.allowed, false);
  assert.equal(unconfirmed.code, 'INTENT_CONFIRMATION_REQUIRED');

  const excluded = evaluateRescheduleOrRefundWorkflow({
    action: 'REFUND',
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: '2026-12-13T10:00:00.000Z',
    actionAtUtc: '2026-12-13T03:00:00.000Z',
    paidPaise: 30000,
    currentSlotUtc: '2026-12-13T10:00:00.000Z',
    intentConfirmed: true,
    existingResolution: 'RESCHEDULED',
  });
  assert.equal(excluded.allowed, false);
  assert.equal(excluded.code, 'MUTUAL_EXCLUSION_ALREADY_RESOLVED');

  const validReschedule = evaluateRescheduleOrRefundWorkflow({
    action: 'RESCHEDULE',
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: '2026-12-13T10:00:00.000Z',
    actionAtUtc: '2026-12-13T03:00:00.000Z',
    paidPaise: 30000,
    currentSlotUtc: '2026-12-13T10:00:00.000Z',
    targetSlotUtc: '2026-12-14T05:00:00.000Z',
    intentConfirmed: true,
  });
  assert.equal(validReschedule.allowed, true);
  assert.equal(validReschedule.data?.refundablePaise, 0);
});

test('clinical diagnostic referral and sequential lab workflow keep collection independent of payment and block external internal-orders', () => {
  const externalOnly = evaluateDoctorDiagnosticReferral({
    selectedTestIds: ['LAB-HBA1C-05'],
    patientAcceptedInternalLab: false,
    prescriptionSigned: true,
  });
  assert.equal(externalOnly.allowed, false);
  assert.equal(externalOnly.code, 'EXTERNAL_REFERRAL_NO_INTERNAL_ORDER');
  assert.equal(externalOnly.data?.createsPayableInternalOrder, false);

  const internalAccepted = evaluateDoctorDiagnosticReferral({
    selectedTestIds: ['LAB-HBA1C-05', 'LAB-THYROID-04'],
    patientAcceptedInternalLab: true,
    prescriptionSigned: true,
  });
  assert.equal(internalAccepted.allowed, true);
  assert.equal(internalAccepted.data?.createsPayableInternalOrder, true);
  assert.equal(internalAccepted.data?.panelCount, 2);

  const staffCannotVerify = evaluateLabStageTransition({
    currentStage: 'PROCESSING',
    targetStage: 'VERIFIED',
    actorRole: UserRole.STAFF,
    barcodeAssigned: true,
    paymentCollectedOrWaived: false,
  });
  assert.equal(staffCannotVerify.allowed, false);
  assert.equal(staffCannotVerify.code, 'CLINICAL_VERIFICATION_ROLE_REQUIRED');

  const independentProcess = evaluateLabStageTransition({
    currentStage: 'BARCODE_COLLECTED',
    targetStage: 'PROCESSING',
    actorRole: UserRole.STAFF,
    barcodeAssigned: true,
    paymentCollectedOrWaived: false,
  });
  assert.equal(independentProcess.allowed, true);
  assert.equal(independentProcess.data?.paymentAndCollectionIndependent, true);
});

test('clinical preview denies patient stage changes and ambiguous referral panels', () => {
  for (const selectedTestIds of [['A', 'A'], [' '], Array.from({ length: 13 }, (_, i) => `S${i}`)]) {
    assert.equal(evaluateDoctorDiagnosticReferral({
      selectedTestIds, patientAcceptedInternalLab: true, prescriptionSigned: true,
    }).allowed, false);
  }
  assert.equal(evaluateLabStageTransition({
    actorRole: UserRole.PATIENT, currentStage: 'ORDERED', targetStage: 'BARCODE_COLLECTED',
    barcodeAssigned: true, paymentCollectedOrWaived: true,
  }).allowed, false);
});
