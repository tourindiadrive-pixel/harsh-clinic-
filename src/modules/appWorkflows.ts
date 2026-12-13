import type { PublicConsultation } from './publicCatalogue';
import { apiClient, ApiClientResult } from '../api/apiClient';
import { createCorrelationId, createStructuredError } from '../core/errors';
import {
  AppointmentStatus,
  BranchId,
  PaymentAllocationMode,
  UserRole,
} from '../types/domain';
import { bookingResources, CentralCatalogueItem } from './centralCatalogue';
import {
  evaluateDoctorUnavailableAction,
  evaluatePatientCancellation,
  PolicyEvaluationResult,
} from './policyEngine';

/**
 * Single centralized application workflow & reservation orchestrator.
 * Bridges Public Web, Manual Staff Walk-In Desk, Patient Portal, Doctor Workspace,
 * Laboratory, POS, and CRM without creating duplicate booking engines.
 */

export interface UnifiedReservationRequest {
  channel: 'PUBLIC_WEB' | 'STAFF_PORTAL' | 'PATIENT_PORTAL';
  actorRole: UserRole;
  branchId: BranchId;
  assignedBranchId: BranchId;
  item: CentralCatalogueItem | PublicConsultation;
  resourceId: string;
  patientId: string;
  slotStartUtcIso: string;
  durationMinutes: number;
  paymentMode: PaymentAllocationMode;
  rebookingAfter30DaysConsent: boolean;
  idempotencyKey?: string;
  holdId?: string;
  sessionRef?:string;
}

export async function reserveSlotViaUnifiedEngine(
  request: UnifiedReservationRequest
): Promise<ApiClientResult<unknown>> {
  const correlationId = createCorrelationId('uni_res');
  if (request.item.availabilityStatus === 'UNVERIFIED_AVAILABILITY') {
    return {
      ok: false,
      error: createStructuredError({
        code: 'CONFLICT_CAPACITY_EXHAUSTED',
        httpStatus: 409,
        safeMessage: `${request.item.title} has unverified equipment/branch availability and cannot be booked until confirmed.`,
        retryable: false,
        correlationId,
        context: { itemId: request.item.id, branchId: request.branchId },
      }),
    };
  }

  const item = request.item;
  const matches = 'resourceId' in item
    ? item.branch === request.branchId && item.resourceId === request.resourceId &&
      item.slotUtcIso === request.slotStartUtcIso && !!request.holdId
    : bookingResources(item, request.branchId).some(r => r.id === request.resourceId);
  if (!matches) {
    return { ok: false, error: createStructuredError({
      code: 'VALIDATION_ERROR', httpStatus: 422, retryable: false, correlationId,
      safeMessage: 'Choose an available service and matching resource at the same branch.',
    }) };
  }

  if (request.durationMinutes !== 30) {
    return {
      ok: false,
      error: createStructuredError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        safeMessage: 'All appointments and lab collection holds enforce a strict 30-minute capacity window.',
        retryable: false,
        correlationId,
        context: { durationMinutes: request.durationMinutes, branchId: request.branchId },
      }),
    };
  }

  const context = {
    orgId: 'org-precure-healthcare' as const,
    branchId: request.branchId,
    assignedBranchId: request.assignedBranchId,
    channel: (request.channel === 'STAFF_PORTAL' ? 'STAFF_PORTAL' : 'PUBLIC_WEB') as
      | 'PUBLIC_WEB'
      | 'STAFF_PORTAL',
    actorRole: request.actorRole,
    idempotencyKey:
      request.idempotencyKey ?? createCorrelationId(request.channel === 'STAFF_PORTAL' ? 'stf_res' : 'pub_res'),
  };

  if (request.item.stream === 'DIAGNOSTIC_LAB') {
    return apiClient.submitDiagnosticOrder({
      context,
      patientId: request.patientId,
      labResourceId: request.resourceId,
      panelCodes: [request.item.id],
      holdId: request.holdId,
      collectionWindowIso: request.slotStartUtcIso,
      durationMinutes: 30,
      paymentMode: request.paymentMode,
    });
  }

  return apiClient.submitAppointment({
    context,
    serviceId: request.item.id,
    holdId: request.holdId,
    patientId: request.patientId,
    practitionerId: request.resourceId,
    slotStartIso: request.slotStartUtcIso,
    durationMinutes: 30,
    paymentMode: request.paymentMode,
    rebookingAfter30DaysConsent: request.rebookingAfter30DaysConsent,
  },request.sessionRef);
}

// -----------------------------------------------------------------------------
// Live Queue Transition & Atomic Call Next Selection (03_APPFLOW.md)
// -----------------------------------------------------------------------------

export type QueueWorkflowState =
  | 'WAITING'
  | 'CHECKED_IN'
  | 'CALLED'
  | 'IN_CONSULT'
  | 'HELD'
  | 'SKIPPED'
  | 'COMPLETED'
  | 'NO_SHOW'
  | 'CANCELLED';

const ALLOWED_QUEUE_TRANSITIONS: Record<QueueWorkflowState, readonly QueueWorkflowState[]> = {
  WAITING: ['CHECKED_IN', 'CALLED', 'HELD', 'SKIPPED', 'NO_SHOW', 'CANCELLED'],
  CHECKED_IN: ['CALLED', 'IN_CONSULT', 'HELD', 'SKIPPED', 'NO_SHOW', 'CANCELLED'],
  CALLED: ['IN_CONSULT', 'HELD', 'SKIPPED', 'NO_SHOW', 'CANCELLED'],
  IN_CONSULT: ['COMPLETED', 'HELD'],
  HELD: ['CHECKED_IN', 'CALLED', 'IN_CONSULT', 'SKIPPED', 'CANCELLED'],
  SKIPPED: ['WAITING', 'CHECKED_IN', 'CANCELLED'],
  COMPLETED: [],
  NO_SHOW: [],
  CANCELLED: [],
};

const QUEUE_TRANSITIONS_REQUIRING_REASON: ReadonlySet<QueueWorkflowState> = new Set([
  'HELD',
  'SKIPPED',
  'NO_SHOW',
  'CANCELLED',
]);

export function evaluateQueueTransition(params: {
  fromState: QueueWorkflowState;
  toState: QueueWorkflowState;
  actorRole: UserRole;
  auditReason?: string;
}): PolicyEvaluationResult<{ outboxEvent: string; sseTopic: string }> {
  if (
    params.actorRole !== UserRole.STAFF &&
    params.actorRole !== UserRole.DOCTOR &&
    params.actorRole !== UserRole.ADMIN &&
    params.actorRole !== UserRole.SUPER_ADMIN
  ) {
    return {
      allowed: false,
      code: 'QUEUE_TRANSITION_UNAUTHORIZED',
      reason: 'Only authorized Staff, Doctor, Admin, or Super Admin can mutate queue states.',
    };
  }

  const allowedTargets = ALLOWED_QUEUE_TRANSITIONS[params.fromState] ?? [];
  if (!allowedTargets.includes(params.toState)) {
    return {
      allowed: false,
      code: 'QUEUE_INVALID_TRANSITION',
      reason: `Cannot transition queue token directly from ${params.fromState} to ${params.toState}.`,
    };
  }

  if (
    QUEUE_TRANSITIONS_REQUIRING_REASON.has(params.toState) &&
    (!params.auditReason || params.auditReason.trim().length < 4)
  ) {
    return {
      allowed: false,
      code: 'QUEUE_AUDIT_REASON_REQUIRED',
      reason: `Transitioning to ${params.toState} requires an explicit audit reason (4+ chars).`,
    };
  }

  return {
    allowed: true,
    code: 'QUEUE_TRANSITION_VALID',
    reason: `Audited transition ${params.fromState} -> ${params.toState} prepared for outbox + SSE broadcast.`,
    data: {
      outboxEvent: `queue.token.${params.toState.toLowerCase()}`,
      sseTopic: 'branch.live_queue',
    },
  };
}

export function selectNextEligibleQueuePatient<
  T extends { id: string; queueSequence: number; state: QueueWorkflowState }
>(items: readonly T[]): T | null {
  const checkedIn = items
    .filter((item) => item.state === 'CHECKED_IN')
    .sort((a, b) => a.queueSequence - b.queueSequence);
  if (checkedIn.length > 0) return checkedIn[0];

  const waiting = items
    .filter((item) => item.state === 'WAITING')
    .sort((a, b) => a.queueSequence - b.queueSequence);
  return waiting[0] ?? null;
}

// -----------------------------------------------------------------------------
// Reschedule / Refund Mutual Exclusion & Doctor Unavailability Gate
// -----------------------------------------------------------------------------

export function evaluateRescheduleOrRefundWorkflow(params: {
  action: 'RESCHEDULE' | 'REFUND';
  appointmentStatus: AppointmentStatus;
  appointmentStartUtc: string;
  actionAtUtc: string;
  paidPaise: number;
  currentSlotUtc: string;
  targetSlotUtc?: string;
  intentConfirmed: boolean;
  existingResolution?: 'RESCHEDULED' | 'REFUNDED' | null;
  doctorUnavailableMode?: boolean;
  paymentMode?: PaymentAllocationMode;
  hasVerifiedPayoutDetails?: boolean;
}): PolicyEvaluationResult<{
  mutuallyExclusiveLocked: true;
  refundablePaise: number;
  cashPayoutGate?: string;
}> {
  if (!params.intentConfirmed) {
    return {
      allowed: false,
      code: 'INTENT_CONFIRMATION_REQUIRED',
      reason: 'Confirm policy and paid amount summary before submitting reschedule or refund.',
    };
  }

  if (params.existingResolution) {
    return {
      allowed: false,
      code: 'MUTUAL_EXCLUSION_ALREADY_RESOLVED',
      reason: `Booking already resolved via ${params.existingResolution}; reschedule and refund cannot both occur.`,
    };
  }

  if (params.action === 'RESCHEDULE') {
    if (params.appointmentStatus === AppointmentStatus.COMPLETED || params.appointmentStatus === AppointmentStatus.CANCELLED) {
      return {
        allowed: false,
        code: 'STATUS_BLOCKS_RESCHEDULE',
        reason: `Appointment with status ${params.appointmentStatus} cannot be rescheduled.`,
      };
    }
    if (!params.targetSlotUtc || params.targetSlotUtc === params.currentSlotUtc) {
      return {
        allowed: false,
        code: 'RESCHEDULE_TARGET_SLOT_REQUIRED',
        reason: 'Select a different 30-minute window to atomically swap reservation capacity.',
      };
    }
    return {
      allowed: true,
      code: params.doctorUnavailableMode ? 'DOCTOR_UNAVAILABLE_FREE_RESCHEDULE' : 'RESCHEDULE_VALIDATED',
      reason: 'Validated atomic capacity swap (reserve new window, release old window; no refund issued).',
      data: {
        mutuallyExclusiveLocked: true,
        refundablePaise: 0,
      },
    };
  }

  if (params.doctorUnavailableMode) {
    const docEval = evaluateDoctorUnavailableAction({
      unavailableMarkedAtUtc: params.actionAtUtc,
      nowUtc: params.actionAtUtc,
      chosenAction: 'FULL_REFUND',
      lockAcquired: true,
      existingActionCompleted: null,
      paymentMode: params.paymentMode ?? PaymentAllocationMode.CASHFREE_ONLINE_30,
      hasVerifiedPayoutDetails: params.hasVerifiedPayoutDetails ?? false,
    });
    return {
      allowed: docEval.allowed,
      code: docEval.code,
      reason: docEval.reason,
      data: {
        mutuallyExclusiveLocked: true,
        refundablePaise: docEval.allowed ? params.paidPaise : 0,
        cashPayoutGate: docEval.data?.outcome,
      },
    };
  }

  const cancelEval = evaluatePatientCancellation({
    appointmentStatus: params.appointmentStatus,
    appointmentStartUtc: params.appointmentStartUtc,
    cancelledAtUtc: params.actionAtUtc,
    paidPaise: params.paidPaise,
  });

  return {
    allowed: cancelEval.allowed,
    code: cancelEval.code,
    reason: cancelEval.reason,
    data: {
      mutuallyExclusiveLocked: true,
      refundablePaise: cancelEval.data?.refundablePaise ?? 0,
    },
  };
}

// -----------------------------------------------------------------------------
// Clinical Encounter -> Internal Diagnostic Order vs External Referral
// -----------------------------------------------------------------------------

export function evaluateDoctorDiagnosticReferral(params: {
  selectedTestIds: readonly string[];
  patientAcceptedInternalLab: boolean;
  prescriptionSigned: boolean;
}): PolicyEvaluationResult<{ createsPayableInternalOrder: boolean; panelCount: number }> {
  if (!params.prescriptionSigned) {
    return {
      allowed: false,
      code: 'PRESCRIPTION_SIGNATURE_REQUIRED',
      reason: 'Sign the encounter summary or dietitian guidance before issuing test orders.',
    };
  }
  if (params.selectedTestIds.length === 0) {
    return {
      allowed: false,
      code: 'NO_DIAGNOSTIC_TESTS_SELECTED',
      reason: 'Select at least one verified diagnostic panel to generate a lab order or referral.',
    };
  }
  if (params.selectedTestIds.length > 12 || new Set(params.selectedTestIds).size !== params.selectedTestIds.length ||
      params.selectedTestIds.some(code => !/^[A-Za-z0-9_-]{1,64}$/.test(code))) {
    return { allowed: false, code: 'INVALID_PANEL_SELECTION', reason: 'Choose up to 12 distinct diagnostic panels.' };
  }
  if (!params.patientAcceptedInternalLab) {
    return {
      allowed: false,
      code: 'EXTERNAL_REFERRAL_NO_INTERNAL_ORDER',
      reason: 'External lab referral recorded as clinical advice only; never creates a payable internal diagnostic order.',
      data: { createsPayableInternalOrder: false, panelCount: params.selectedTestIds.length },
    };
  }
  return {
    allowed: true,
    code: 'INTERNAL_DIAGNOSTIC_ORDER_ELIGIBLE',
    reason: `Combined ${params.selectedTestIds.length} accepted panel(s) into one unified internal diagnostic order.`,
    data: { createsPayableInternalOrder: true, panelCount: params.selectedTestIds.length },
  };
}

export type LabWorkflowStage =
  | 'ORDERED'
  | 'BARCODE_COLLECTED'
  | 'PROCESSING'
  | 'VERIFIED'
  | 'RELEASED';

const NEXT_LAB_STAGE: Record<LabWorkflowStage, LabWorkflowStage | null> = {
  ORDERED: 'BARCODE_COLLECTED',
  BARCODE_COLLECTED: 'PROCESSING',
  PROCESSING: 'VERIFIED',
  VERIFIED: 'RELEASED',
  RELEASED: null,
};

export function evaluateLabStageTransition(params: {
  currentStage: LabWorkflowStage;
  targetStage: LabWorkflowStage;
  actorRole: UserRole;
  barcodeAssigned: boolean;
  paymentCollectedOrWaived: boolean;
}): PolicyEvaluationResult<{ paymentAndCollectionIndependent: true }> {
  if (![UserRole.STAFF, UserRole.DOCTOR, UserRole.ADMIN, UserRole.SUPER_ADMIN].includes(params.actorRole)) {
    return { allowed: false, code: 'LAB_ROLE_REQUIRED', reason: 'Laboratory access is required.' };
  }
  if (
    params.targetStage === 'VERIFIED' ||
    params.targetStage === 'RELEASED'
  ) {
    if (
      params.actorRole !== UserRole.DOCTOR &&
      params.actorRole !== UserRole.ADMIN &&
      params.actorRole !== UserRole.SUPER_ADMIN
    ) {
      return {
        allowed: false,
        code: 'CLINICAL_VERIFICATION_ROLE_REQUIRED',
        reason: 'Result verification & authorized PDF release requires Doctor/Pathologist, Admin, or Super Admin role.',
      };
    }
  }

  const expectedNext = NEXT_LAB_STAGE[params.currentStage];
  if (params.targetStage !== expectedNext) {
    return {
      allowed: false,
      code: 'LAB_STAGE_OUT_OF_ORDER',
      reason: `Expected next stage ${expectedNext ?? 'NONE (terminal)'} from ${params.currentStage}; received ${params.targetStage}.`,
    };
  }

  if (params.targetStage !== 'BARCODE_COLLECTED' && !params.barcodeAssigned) {
    return {
      allowed: false,
      code: 'BARCODE_REQUIRED_BEFORE_PROCESSING',
      reason: 'Sample barcode must be assigned during collection before laboratory processing.',
    };
  }

  return {
    allowed: true,
    code: 'LAB_STAGE_VALIDATED',
    reason:
      params.paymentCollectedOrWaived
        ? `Stage ${params.currentStage} -> ${params.targetStage} validated.`
        : `Stage ${params.currentStage} -> ${params.targetStage} validated (sample processing proceeds independently of pending payment settlement).`,
    data: { paymentAndCollectionIndependent: true },
  };
}
