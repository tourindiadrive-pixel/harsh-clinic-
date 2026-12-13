import { canMutateBranchScope, getRoleDefinition } from '../core/auth';
import { AppStructuredError, createStructuredError } from '../core/errors';
import { AppointmentStatus, BusinessRuleInvariant, PaymentAllocationMode, UserRole } from '../types/domain';
import {
  ApiRequestContext,
  CreateAppointmentCommand,
  CreateDiagnosticOrderCommand,
  getEndpointContract,
} from './apiContracts';
import { assertIntegerPaise, PaiseAmount } from './sharedPolicies';

export interface UnresolvedBusinessDecision {
  id: string;
  title: string;
  proposedConfiguration: string;
  approvalStatus: 'PENDING_OWNER_APPROVAL' | 'PENDING_ACCOUNTANT_APPROVAL' | 'PENDING_CLINICAL_REVIEW';
  productionActivationBlocked: true;
  blockingReason: string;
}

export interface CentralizedPolicyConfig {
  slotWindowMinutes: 30;
  supportedAverageVisitMinutes: readonly [5, 10, 15, 20, 30];
  cancellationRefundCutoffHours: 5;
  doctorUnavailableAutoRefundHours: 5;
  recallConsentThresholdDays: 30;
  paymentModes: readonly PaymentAllocationMode[];
  unresolvedDecisions: readonly UnresolvedBusinessDecision[];
}

export const CENTRALIZED_POLICY_CONFIG: CentralizedPolicyConfig = {
  slotWindowMinutes: 30,
  supportedAverageVisitMinutes: [5, 10, 15, 20, 30],
  cancellationRefundCutoffHours: 5,
  doctorUnavailableAutoRefundHours: 5,
  recallConsentThresholdDays: 30,
  paymentModes: [
    PaymentAllocationMode.CASHFREE_ONLINE_30,
    PaymentAllocationMode.CASHFREE_ONLINE_100,
    PaymentAllocationMode.CASHFREE_BUSY_SLOT_ADVANCE,
    PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH,
  ],
  unresolvedDecisions: [
    {
      id: 'DEC-01',
      title: 'Appointment Reminder & Queue Update Timing',
      proposedConfiguration: '60-minute appointment reminder + optional 30-minute live-queue update',
      approvalStatus: 'PENDING_OWNER_APPROVAL',
      productionActivationBlocked: true,
      blockingReason:
        'PATHLAB baseline specifies 30 minutes while clinic request specifies 1 hour; owner approval required before production.',
    },
    {
      id: 'DEC-02',
      title: 'Busy-Slot Advance Thresholds & Delay Alert Threshold',
      proposedConfiguration:
        'Configurable busy-slot advance snapshot + configurable delay threshold (default 15m)',
      approvalStatus: 'PENDING_OWNER_APPROVAL',
      productionActivationBlocked: true,
      blockingReason:
        'Requires owner configuration of eligible busy-slot windows and clinic delay notification threshold.',
    },
    {
      id: 'DEC-03',
      title: 'Branch & Service Tax Rates',
      proposedConfiguration: 'Configurable tax basis points per service category (no blanket GST)',
      approvalStatus: 'PENDING_ACCOUNTANT_APPROVAL',
      productionActivationBlocked: true,
      blockingReason:
        'Tax rules remain blocked until accountant approves applicable medical/diagnostic tax configuration.',
    },
    {
      id: 'DEC-04',
      title: 'Optional Clinical Modules & Vaishali Nagar Entity Scope',
      proposedConfiguration:
        'Gated optional clinical modules + confirmed Jhotwara/Vaishali Nagar service mapping',
      approvalStatus: 'PENDING_CLINICAL_REVIEW',
      productionActivationBlocked: true,
      blockingReason:
        'Optional clinical modules remain gated until reviewed; Vaishali Nagar PRECURE legal entity & availability unconfirmed.',
    },
  ],
};

export const PAYMENT_MODE_LABELS: Record<PaymentAllocationMode, string> = {
  [PaymentAllocationMode.CASHFREE_ONLINE_30]: 'Cashfree Online 30% Advance',
  [PaymentAllocationMode.CASHFREE_ONLINE_100]: 'Cashfree Online 100% Full',
  [PaymentAllocationMode.CASHFREE_BUSY_SLOT_ADVANCE]: 'Cashfree Busy-Slot Advance',
  [PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH]: 'Offline Staff Cash (Receipt)',
};

export const CENTRALIZED_DOMAIN_POLICIES: readonly BusinessRuleInvariant[] = [
  {
    id: 'POL-01',
    title: '30-Minute Capacity & Hold Protection',
    contractValue: '5/10/15/20/30m -> 6/3/2/1/1 · Holds Expire',
    category: 'SCHEDULING',
    status: 'LOCKED_IN_CONTRACT',
    detail:
      'Longer consultations use explicit longer windows. Late payment never overbooks expired holds; capacity edits never silently cancel confirmed appointments.',
  },
  {
    id: 'POL-02',
    title: 'Advance Payments & Server Reconciliation',
    contractValue: 'Online 30% / 100% · Busy-Slot Snapshot · Staff Cash',
    category: 'PAYMENTS',
    status: 'BLOCKED_EXTERNAL',
    detail:
      'Staff cash accepted with receipt; pending/abandoned attempts reconciled server-side and failed holds released. Live Cashfree credentials unconfigured.',
  },
  {
    id: 'POL-03',
    title: 'Five-Hour Patient Cancellation & Partial Refunds',
    contractValue: '>=5h Full Paid · <5h Zero Auto · 1 Partial + Remainder',
    category: 'PAYMENTS',
    status: 'LOCKED_IN_CONTRACT',
    detail:
      'Completed visits cannot cancel. <5h zero automatic refund with confirmation; authorized late exceptions require reason. Partial refund leaves remaining refundable amount only.',
  },
  {
    id: 'POL-04',
    title: 'Doctor Unavailability & Cash Payout Gate',
    contractValue: 'Free Reschedule / Full Refund (5h Auto) · Lock Mutually Exclusive',
    category: 'SCHEDULING',
    status: 'LOCKED_IN_CONTRACT',
    detail:
      'Refund and reschedule are mutually exclusive under lock. Cash without verified payout details becomes Awaiting Payout Details; never claim refunded before confirmation.',
  },
  {
    id: 'POL-05',
    title: 'Queue Tokens (T-01+) & Public Privacy',
    contractValue: 'T-01+ / Practitioner / Day · Actual Patients Ahead · No PHI',
    category: 'COMPLIANCE',
    status: 'LOCKED_IN_CONTRACT',
    detail:
      'Patients ahead counts actual waiting patients, not token arithmetic. Emergency priority requires reason & authorization. Zero medical details in public queue.',
  },
  {
    id: 'POL-06',
    title: 'Reminders, Delay Threshold & 30-Day Recall',
    contractValue: '60m Reminder + 30m Queue · Delay Threshold · Consented Recall',
    category: 'SCHEDULING',
    status: 'PENDING_OWNER_APPROVAL',
    detail:
      '60m vs 30m baseline conflict and delay threshold pending owner approval. Recall after 30 days allowed only with patient consent and clinician appropriateness.',
  },
  {
    id: 'POL-07',
    title: 'Feedback, Marketing Consent & Non-Clinical Loyalty',
    contractValue: '1 Feedback / Completed Visit · Explicit Opt-In/Out · No Clinical Incentives',
    category: 'COMPLIANCE',
    status: 'LOCKED_IN_CONTRACT',
    detail:
      'Feedback moderation filters privacy/abuse only (never positive-only). VIP announcements require explicit consent & opt-out; loyalty/tips/targets cannot incentivize unnecessary care.',
  },
  {
    id: 'POL-08',
    title: 'Accountant-Approved Tax & Independent Clinical/Financial States',
    contractValue: 'No Blanket GST · Signed Amendments · Separate Invoices',
    category: 'INVOICING',
    status: 'PENDING_OWNER_APPROVAL',
    detail:
      'Tax rules configurable only after accountant approval. Clinical record amendments are signed and audited; clinical and financial states remain independent.',
  },
];

export interface PolicyEvaluationResult<T = Record<string, unknown>> {
  allowed: boolean;
  code: string;
  reason: string;
  data?: T;
}

// -----------------------------------------------------------------------------
// 1. Hold Expiry & Capacity Protection (Never Overbook / Never Silent-Cancel)
// -----------------------------------------------------------------------------

export function validateHoldConfirmation(params: {
  holdExpiresAtUtc: string;
  paymentConfirmedAtUtc: string;
  remainingWindowCapacity: number;
}): PolicyEvaluationResult {
  const expiresMs = Date.parse(params.holdExpiresAtUtc);
  const confirmedMs = Date.parse(params.paymentConfirmedAtUtc);
  if (Number.isNaN(expiresMs) || Number.isNaN(confirmedMs)) {
    return {
      allowed: false,
      code: 'INVALID_TIMESTAMP',
      reason: 'Hold or payment timestamp is invalid.',
    };
  }
  if (confirmedMs > expiresMs) {
    return {
      allowed: false,
      code: 'HOLD_EXPIRED_NO_OVERBOOK',
      reason: 'Hold expired before payment confirmation; late payment never overbooks.',
    };
  }
  if (!Number.isInteger(params.remainingWindowCapacity) || params.remainingWindowCapacity <= 0) {
    return {
      allowed: false,
      code: 'CAPACITY_EXHAUSTED',
      reason: 'Remaining 30-minute capacity is exhausted; cannot confirm slot.',
    };
  }
  return {
    allowed: true,
    code: 'HOLD_CONFIRMED',
    reason: 'Hold valid within capacity.',
  };
}

export function validateCapacityChange(params: {
  existingConfirmedCount: number;
  newCapacity: number;
}): PolicyEvaluationResult<{
  silentlyCancelledCount: 0;
  overCapacityCount: number;
}> {
  if (!Number.isInteger(params.newCapacity) || params.newCapacity < 0) {
    return {
      allowed: false,
      code: 'INVALID_CAPACITY',
      reason: 'New capacity must be a non-negative integer.',
    };
  }
  const overCapacityCount = Math.max(0, params.existingConfirmedCount - params.newCapacity);
  return {
    allowed: true,
    code: overCapacityCount > 0 ? 'CAPACITY_REDUCED_PRESERVE_CONFIRMED' : 'CAPACITY_UPDATED',
    reason:
      overCapacityCount > 0
        ? 'Capacity updated for future bookings; confirmed appointments are never silently cancelled.'
        : 'Capacity updated cleanly.',
    data: { silentlyCancelledCount: 0, overCapacityCount },
  };
}

// -----------------------------------------------------------------------------
// 2. Patient Cancellation & 5-Hour Refund Rules (+ Partial Refund Preservation)
// -----------------------------------------------------------------------------

export interface RefundEvaluationData {
  refundStatus: 'AUTO_INITIATED' | 'ZERO_AUTOMATIC_REFUND' | 'AUTHORIZED_LATE_EXCEPTION';
  refundablePaise: PaiseAmount;
  requiresConfirmation: boolean;
}

export function evaluatePatientCancellation(params: {
  appointmentStatus: AppointmentStatus;
  appointmentStartUtc: string;
  cancelledAtUtc: string;
  paidPaise: PaiseAmount;
  alreadyRefundedPaise?: PaiseAmount;
  requestedPartialRefundPaise?: PaiseAmount;
  isLateExceptionAuthorized?: boolean;
  lateExceptionReason?: string;
}): PolicyEvaluationResult<RefundEvaluationData> {
  if (params.appointmentStatus === AppointmentStatus.COMPLETED) {
    return {
      allowed: false,
      code: 'COMPLETED_CANNOT_CANCEL',
      reason: 'Completed consultations cannot be cancelled.',
    };
  }
  if (params.appointmentStatus === AppointmentStatus.CANCELLED) {
    return {
      allowed: false,
      code: 'ALREADY_CANCELLED',
      reason: 'Appointment is already cancelled.',
    };
  }

  const paid = assertIntegerPaise(params.paidPaise, 'paidPaise');
  const refundedSoFar = assertIntegerPaise(params.alreadyRefundedPaise ?? 0, 'alreadyRefundedPaise');
  const remainingRefundable = Math.max(0, paid - refundedSoFar);

  if (params.requestedPartialRefundPaise !== undefined) {
    const partial = assertIntegerPaise(params.requestedPartialRefundPaise, 'requestedPartialRefundPaise');
    if (partial > remainingRefundable) {
      return {
        allowed: false,
        code: 'EXCEEDS_REMAINING_REFUNDABLE',
        reason: 'Partial refund exceeds remaining refundable amount.',
      };
    }
    if (refundedSoFar > 0 || partial === 0 || partial === remainingRefundable) {
      return {
        allowed: false,
        code: 'INVALID_PARTIAL_REFUND',
        reason:
          'Only one positive partial refund below the paid amount is allowed. Request the full balance otherwise.',
      };
    }
  }

  const startMs = Date.parse(params.appointmentStartUtc);
  const cancelMs = Date.parse(params.cancelledAtUtc);
  if (Number.isNaN(startMs) || Number.isNaN(cancelMs)) {
    return {
      allowed: false,
      code: 'INVALID_TIMESTAMP',
      reason: 'Invalid start or cancellation timestamp.',
    };
  }

  const cutoffMs = CENTRALIZED_POLICY_CONFIG.cancellationRefundCutoffHours * 60 * 60 * 1000;
  const timeUntilStartMs = startMs - cancelMs;

  if (timeUntilStartMs >= cutoffMs) {
    const amount = params.requestedPartialRefundPaise ?? remainingRefundable;
    return {
      allowed: true,
      code: 'REFUND_ELIGIBLE_GE_5H',
      reason: 'Cancelled >= 5 hours before start: full actual paid (remaining refundable) amount initiated.',
      data: {
        refundStatus: 'AUTO_INITIATED',
        refundablePaise: amount,
        requiresConfirmation: false,
      },
    };
  }

  if (params.requestedPartialRefundPaise !== undefined) {
    return {
      allowed: false,
      code: 'LATE_PARTIAL_BLOCKED',
      reason: 'No partial adjustment inside the cutoff.',
    };
  }

  if (params.isLateExceptionAuthorized) {
    const trimmedReason = params.lateExceptionReason?.trim() ?? '';
    if (!trimmedReason) {
      return {
        allowed: false,
        code: 'LATE_EXCEPTION_REASON_REQUIRED',
        reason: 'Authorized late cancellation exception requires an explicit audit reason.',
      };
    }
    const amount = params.requestedPartialRefundPaise ?? remainingRefundable;
    return {
      allowed: true,
      code: 'AUTHORIZED_LATE_EXCEPTION_REFUND',
      reason: 'Authorized late exception recorded with audit reason.',
      data: {
        refundStatus: 'AUTHORIZED_LATE_EXCEPTION',
        refundablePaise: amount,
        requiresConfirmation: true,
      },
    };
  }

  return {
    allowed: true,
    code: 'ZERO_AUTO_REFUND_LT_5H',
    reason:
      'Cancelled < 5 hours before start: zero automatic refund; explicit patient confirmation required.',
    data: {
      refundStatus: 'ZERO_AUTOMATIC_REFUND',
      refundablePaise: 0,
      requiresConfirmation: true,
    },
  };
}

// -----------------------------------------------------------------------------
// 3. Doctor Unavailability, Mutual Exclusion & Cash Payout Details
// -----------------------------------------------------------------------------

export type DoctorUnavailableAction = 'FREE_RESCHEDULE' | 'FULL_REFUND';

export interface DoctorUnavailableResult {
  outcome: 'FREE_RESCHEDULED' | 'REFUND_INITIATED' | 'AWAITING_PAYOUT_DETAILS' | 'PENDING_PATIENT_CHOICE';
  claimedRefunded: boolean;
}

export function evaluateDoctorUnavailableAction(params: {
  unavailableMarkedAtUtc: string;
  nowUtc: string;
  chosenAction: DoctorUnavailableAction | null;
  lockAcquired: boolean;
  existingActionCompleted: DoctorUnavailableAction | null;
  paymentMode: PaymentAllocationMode;
  hasVerifiedPayoutDetails: boolean;
}): PolicyEvaluationResult<DoctorUnavailableResult> {
  if (!params.lockAcquired) {
    return {
      allowed: false,
      code: 'LOCK_NOT_ACQUIRED',
      reason: 'Refund and reschedule decisions must execute under a pessimistic row lock.',
    };
  }
  if (params.existingActionCompleted) {
    return {
      allowed: false,
      code: 'MUTUALLY_EXCLUSIVE_ACTION_COMPLETED',
      reason: `Action already completed (${params.existingActionCompleted}); refund and reschedule are mutually exclusive.`,
    };
  }

  const markedMs = Date.parse(params.unavailableMarkedAtUtc);
  const nowMs = Date.parse(params.nowUtc);
  if (Number.isNaN(markedMs) || Number.isNaN(nowMs)) {
    return {
      allowed: false,
      code: 'INVALID_TIMESTAMP',
      reason: 'Invalid unavailability timestamp.',
    };
  }

  const autoRefundMs = CENTRALIZED_POLICY_CONFIG.doctorUnavailableAutoRefundHours * 60 * 60 * 1000;
  const elapsedMs = nowMs - markedMs;

  const effectiveAction: DoctorUnavailableAction | null =
    params.chosenAction ?? (elapsedMs >= autoRefundMs ? 'FULL_REFUND' : null);

  if (!effectiveAction) {
    return {
      allowed: true,
      code: 'AWAITING_PATIENT_ACTION',
      reason: 'Within 5-hour window; awaiting patient selection of free reschedule or full refund.',
      data: { outcome: 'PENDING_PATIENT_CHOICE', claimedRefunded: false },
    };
  }

  if (effectiveAction === 'FREE_RESCHEDULE') {
    return {
      allowed: true,
      code: 'FREE_RESCHEDULE_GRANTED',
      reason: 'Doctor unavailable: free reschedule granted with zero penalty.',
      data: { outcome: 'FREE_RESCHEDULED', claimedRefunded: false },
    };
  }

  if (
    params.paymentMode === PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH &&
    !params.hasVerifiedPayoutDetails
  ) {
    return {
      allowed: true,
      code: 'AWAITING_PAYOUT_DETAILS',
      reason:
        'Cash payment without verified payout details transitions to Awaiting Payout Details; never claim refunded before confirmation.',
      data: { outcome: 'AWAITING_PAYOUT_DETAILS', claimedRefunded: false },
    };
  }

  return {
    allowed: true,
    code: 'DOCTOR_UNAVAILABLE_REFUND_INITIATED',
    reason: 'Full refund initiated (auto-triggered after 5 hours if no action taken).',
    data: { outcome: 'REFUND_INITIATED', claimedRefunded: false },
  };
}

// -----------------------------------------------------------------------------
// 4. Queue Tokens (T-01+), Actual Patients Ahead, Emergency & Public Privacy
// -----------------------------------------------------------------------------

export function formatQueueToken(sequenceNumber: number): string {
  if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
    throw new Error('sequenceNumber must be a positive integer starting at 1.');
  }
  return `T-${String(sequenceNumber).padStart(2, '0')}`;
}

export interface WaitingQueueMember {
  token: string;
  isWaitingOrCheckedIn: boolean;
  isEmergencyPriority?: boolean;
}

/**
 * Counts actual waiting/checked-in patients ahead of targetToken—never uses token number subtraction.
 */
export function countActualPatientsAhead(
  orderedQueue: readonly WaitingQueueMember[],
  targetToken: string,
): number {
  let ahead = 0;
  for (const item of orderedQueue) {
    if (item.token === targetToken) {
      return ahead;
    }
    if (item.isWaitingOrCheckedIn) {
      ahead += 1;
    }
  }
  return -1;
}

export function validateEmergencyPriority(params: {
  actorRole: UserRole;
  reason: string;
}): PolicyEvaluationResult {
  const canAuthorize =
    params.actorRole === UserRole.DOCTOR ||
    params.actorRole === UserRole.ADMIN ||
    params.actorRole === UserRole.SUPER_ADMIN ||
    params.actorRole === UserRole.STAFF;
  if (!canAuthorize) {
    return {
      allowed: false,
      code: 'UNAUTHORIZED_EMERGENCY_PRIORITY',
      reason: 'Only authorized clinic personnel may assign emergency queue priority.',
    };
  }
  if (!params.reason || params.reason.trim().length < 5) {
    return {
      allowed: false,
      code: 'EMERGENCY_REASON_REQUIRED',
      reason: 'Emergency queue priority requires a documented authorization reason.',
    };
  }
  return {
    allowed: true,
    code: 'EMERGENCY_PRIORITY_AUTHORIZED',
    reason: 'Emergency priority authorized.',
  };
}

export interface PublicQueueDisplayItem {
  token: string;
  statusLabel: string;
  patientsAhead: number;
}

export function sanitizePublicQueueEntry(raw: {
  token: string;
  statusLabel: string;
  patientsAhead: number;
  clinicalNotes?: string;
  diagnosis?: string;
  patientName?: string;
}): PublicQueueDisplayItem {
  return {
    token: raw.token,
    statusLabel: raw.statusLabel,
    patientsAhead: Math.max(0, raw.patientsAhead),
  };
}

// -----------------------------------------------------------------------------
// 5. Notifications, Delay Threshold, 30-Day Recall, Feedback, Marketing & Tax
// -----------------------------------------------------------------------------

export function evaluateDelayEvent(params: {
  actualDelayMinutes: number;
  configuredThresholdMinutes: number;
  thresholdConfiguredByOwner: boolean;
}): PolicyEvaluationResult<{ shouldEmitDelayEvent: boolean }> {
  if (
    !Number.isSafeInteger(params.actualDelayMinutes) ||
    params.actualDelayMinutes < 0 ||
    params.actualDelayMinutes > 180
  ) {
    return {
      allowed: false,
      code: 'INVALID_DELAY',
      reason: 'Enter a whole delay from 0 to 180 minutes.',
      data: { shouldEmitDelayEvent: false },
    };
  }
  if (!params.thresholdConfiguredByOwner) {
    return {
      allowed: false,
      code: 'DELAY_THRESHOLD_UNCONFIGURED_BLOCKED',
      reason: 'Delay threshold requires owner configuration before production activation.',
      data: { shouldEmitDelayEvent: false },
    };
  }
  const exceed = params.actualDelayMinutes > params.configuredThresholdMinutes;
  return {
    allowed: true,
    code: exceed ? 'DELAY_EVENT_TRIGGERED' : 'WITHIN_DELAY_THRESHOLD',
    reason: exceed
      ? 'Delay exceeds the threshold. Delivery requires a configured notification worker.'
      : 'Delay within configured threshold.',
    data: { shouldEmitDelayEvent: exceed },
  };
}

export function evaluateRecallEligibility(params: {
  daysSinceLastVisit: number;
  patientConsented: boolean;
  clinicianAppropriateApproved: boolean;
}): PolicyEvaluationResult {
  if (params.daysSinceLastVisit >= CENTRALIZED_POLICY_CONFIG.recallConsentThresholdDays) {
    if (!params.patientConsented || !params.clinicianAppropriateApproved) {
      return {
        allowed: false,
        code: 'RECALL_30D_GATE_FAILED',
        reason:
          'Recall after 30 days requires explicit patient consent and clinician-approved appropriateness.',
      };
    }
  }
  return {
    allowed: true,
    code: 'RECALL_ELIGIBLE',
    reason: 'Recall meets consent and appropriateness rules.',
  };
}

export function evaluateFeedbackSubmission(params: {
  visitStatus: AppointmentStatus;
  feedbackAlreadySubmitted: boolean;
  moderationRule: 'PRIVACY_AND_ABUSE_ONLY' | 'POSITIVE_ONLY_FILTER';
}): PolicyEvaluationResult {
  if (params.moderationRule === 'POSITIVE_ONLY_FILTER') {
    return {
      allowed: false,
      code: 'POSITIVE_ONLY_MODERATION_FORBIDDEN',
      reason: 'Feedback moderation may filter privacy/abuse only, never positive-only filtering.',
    };
  }
  if (params.visitStatus !== AppointmentStatus.COMPLETED) {
    return {
      allowed: false,
      code: 'FEEDBACK_REQUIRES_COMPLETED_VISIT',
      reason: 'Feedback may be submitted only after a completed visit.',
    };
  }
  if (params.feedbackAlreadySubmitted) {
    return {
      allowed: false,
      code: 'FEEDBACK_ONCE_PER_VISIT',
      reason: 'Feedback is limited to once per completed visit.',
    };
  }
  return {
    allowed: true,
    code: 'FEEDBACK_ACCEPTED',
    reason: 'Feedback eligible under privacy/abuse moderation.',
  };
}

export function evaluateMarketingAnnouncement(params: {
  hasExplicitMarketingConsent: boolean;
  hasOptedOut: boolean;
  optOutLinkIncluded: boolean;
}): PolicyEvaluationResult {
  if (!params.hasExplicitMarketingConsent || params.hasOptedOut || !params.optOutLinkIncluded) {
    return {
      allowed: false,
      code: 'MARKETING_CONSENT_REQUIRED',
      reason:
        'VIP/bulk announcements require explicit marketing consent, active opt-in, and an opt-out mechanism.',
    };
  }
  return {
    allowed: true,
    code: 'ANNOUNCEMENT_ELIGIBLE',
    reason: 'Marketing consent and opt-out verified.',
  };
}

export function evaluateIncentivePolicy(params: {
  incentivizesUnnecessaryCareOrReferrals: boolean;
}): PolicyEvaluationResult {
  if (params.incentivizesUnnecessaryCareOrReferrals) {
    return {
      allowed: false,
      code: 'CLINICAL_INCENTIVE_FORBIDDEN',
      reason: 'Loyalty, tips, and staff targets cannot incentivize unnecessary care or referrals.',
    };
  }
  return {
    allowed: true,
    code: 'NON_CLINICAL_INCENTIVE_VALID',
    reason: 'Non-clinical incentive compliant.',
  };
}

export function evaluateTaxConfiguration(params: {
  accountantApproved: boolean;
  isBlanketGstRate: boolean;
  rateBasisPoints: number;
}): PolicyEvaluationResult {
  if (params.isBlanketGstRate) {
    return {
      allowed: false,
      code: 'BLANKET_GST_FORBIDDEN',
      reason: 'Blanket GST rates are forbidden; configure service-specific verified tax rules.',
    };
  }
  if (!params.accountantApproved) {
    return {
      allowed: false,
      code: 'TAX_PENDING_ACCOUNTANT_APPROVAL',
      reason: 'Tax configuration blocked from production until approved by an accountant.',
    };
  }
  if (
    !Number.isInteger(params.rateBasisPoints) ||
    params.rateBasisPoints < 0 ||
    params.rateBasisPoints > 2800
  ) {
    return {
      allowed: false,
      code: 'INVALID_TAX_BASIS_POINTS',
      reason: 'Tax rate basis points out of valid range.',
    };
  }
  return {
    allowed: true,
    code: 'TAX_CONFIG_VALID',
    reason: 'Accountant-approved tax rule active.',
  };
}

export function evaluateClinicalAmendment(params: {
  signedByClinicianId: string;
  amendmentReason: string;
  mutatesFinancialState: boolean;
}): PolicyEvaluationResult {
  if (params.mutatesFinancialState) {
    return {
      allowed: false,
      code: 'CLINICAL_FINANCIAL_COUPLED_FORBIDDEN',
      reason: 'Clinical and financial states must remain independent.',
    };
  }
  if (!params.signedByClinicianId.trim() || !params.amendmentReason.trim()) {
    return {
      allowed: false,
      code: 'AMENDMENT_SIGNATURE_AND_REASON_REQUIRED',
      reason:
        'Clinical record amendments must be signed by an authorized clinician and audited with a reason.',
    };
  }
  return {
    allowed: true,
    code: 'CLINICAL_AMENDMENT_SIGNED',
    reason: 'Clinical amendment signed and audited.',
  };
}

// -----------------------------------------------------------------------------
// 6. Centralized Mutation Validation (Actor, Scope, Input, State, Idempotency)
// -----------------------------------------------------------------------------

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_.:-]{8,128}$/;

export function validateMutationContext(params: {
  context: ApiRequestContext;
  allowedRoles: readonly UserRole[];
  correlationId: string;
}): AppStructuredError | null {
  const { context, allowedRoles, correlationId } = params;

  if (!allowedRoles.includes(context.actorRole)) {
    return createStructuredError({
      code: 'UNAUTHORIZED',
      httpStatus: 403,
      safeMessage: `Role ${context.actorRole} is not authorized to perform this mutation.`,
      retryable: false,
      correlationId,
      context: { actorRole: context.actorRole, branchId: context.branchId },
    });
  }

  if (
    context.orgId !== 'org-precure-healthcare' ||
    !canMutateBranchScope({
      actorRole: context.actorRole,
      targetBranchId: context.branchId,
      assignedBranchId: context.assignedBranchId,
    })
  ) {
    return createStructuredError({
      code: 'FORBIDDEN_BRANCH_SCOPE',
      httpStatus: 403,
      safeMessage: 'Operation rejected: organization or branch scope membership check failed.',
      retryable: false,
      correlationId,
      context: {
        actorRole: context.actorRole,
        branchId: context.branchId,
        assignedBranchId: context.assignedBranchId,
      },
    });
  }

  const idem = context.idempotencyKey?.trim() ?? '';
  if (!IDEMPOTENCY_KEY_REGEX.test(idem)) {
    return createStructuredError({
      code: 'VALIDATION_ERROR',
      httpStatus: 400,
      safeMessage: 'Mutation requires a valid Idempotency-Key (8-128 characters: alphanumeric, _, ., :, -).',
      retryable: false,
      correlationId,
      context: { branchId: context.branchId },
    });
  }

  return null;
}

export function validateAppointmentMutation(
  command: CreateAppointmentCommand,
  correlationId: string,
): AppStructuredError | null {
  const endpoint = getEndpointContract('API-03');
  const allowedRoles = endpoint?.allowedRoles ?? [
    UserRole.PATIENT,
    UserRole.STAFF,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  ];

  const contextError = validateMutationContext({
    context: command.context,
    allowedRoles,
    correlationId,
  });
  if (contextError) {
    return contextError;
  }

  if (
    !command.patientId.trim() ||
    !command.practitionerId.trim() ||
    Number.isNaN(Date.parse(command.slotStartIso)) ||
    command.durationMinutes !== CENTRALIZED_POLICY_CONFIG.slotWindowMinutes ||
    !CENTRALIZED_POLICY_CONFIG.paymentModes.includes(command.paymentMode)
  ) {
    return createStructuredError({
      code: 'VALIDATION_ERROR',
      httpStatus: 400,
      safeMessage:
        'Invalid appointment booking payload: patientId, practitionerId, valid slotStartIso, 30-minute window, and valid paymentMode are required.',
      retryable: false,
      correlationId,
      context: {
        branchId: command.context.branchId,
        durationMinutes: command.durationMinutes,
        paymentMode: command.paymentMode,
      },
    });
  }

  if (
    command.paymentMode === PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH &&
    !getRoleDefinition(command.context.actorRole).canAuthorizeOfflineCash
  ) {
    return createStructuredError({
      code: 'UNAUTHORIZED',
      httpStatus: 403,
      safeMessage: 'Offline authorized cash payments require Super Admin, Admin, or authorized Staff.',
      retryable: false,
      correlationId,
      context: {
        actorRole: command.context.actorRole,
        branchId: command.context.branchId,
      },
    });
  }

  if (
    command.daysSinceLastVisit !== undefined &&
    command.daysSinceLastVisit >= CENTRALIZED_POLICY_CONFIG.recallConsentThresholdDays
  ) {
    const recallCheck = evaluateRecallEligibility({
      daysSinceLastVisit: command.daysSinceLastVisit,
      patientConsented: command.rebookingAfter30DaysConsent,
      clinicianAppropriateApproved: Boolean(command.clinicianApprovedAppropriate),
    });
    if (!recallCheck.allowed) {
      return createStructuredError({
        code: 'VALIDATION_ERROR',
        httpStatus: 422,
        safeMessage: recallCheck.reason,
        retryable: false,
        correlationId,
        context: {
          branchId: command.context.branchId,
          policyCode: recallCheck.code,
        },
      });
    }
  }

  return null;
}

export function validateDiagnosticOrderMutation(
  command: CreateDiagnosticOrderCommand,
  correlationId: string,
): AppStructuredError | null {
  const endpoint = getEndpointContract('API-04');
  const allowedRoles = endpoint?.allowedRoles ?? [
    UserRole.PATIENT,
    UserRole.STAFF,
    UserRole.DOCTOR,
    UserRole.ADMIN,
  ];

  const contextError = validateMutationContext({
    context: command.context,
    allowedRoles,
    correlationId,
  });
  if (contextError) {
    return contextError;
  }

  const validPanels =
    Array.isArray(command.panelCodes) &&
    command.panelCodes.length > 0 &&
    command.panelCodes.every((code) => typeof code === 'string' && code.trim().length > 0);

  if (
    !command.patientId.trim() ||
    !command.labResourceId.trim() ||
    !validPanels ||
    Number.isNaN(Date.parse(command.collectionWindowIso)) ||
    command.durationMinutes !== CENTRALIZED_POLICY_CONFIG.slotWindowMinutes ||
    !CENTRALIZED_POLICY_CONFIG.paymentModes.includes(command.paymentMode)
  ) {
    return createStructuredError({
      code: 'VALIDATION_ERROR',
      httpStatus: 400,
      safeMessage:
        'Invalid diagnostic order payload: patientId, labResourceId, non-empty panelCodes, valid collectionWindowIso, 30-minute window, and valid paymentMode are required.',
      retryable: false,
      correlationId,
      context: {
        branchId: command.context.branchId,
        durationMinutes: command.durationMinutes,
        paymentMode: command.paymentMode,
      },
    });
  }

  if (
    command.paymentMode === PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH &&
    !getRoleDefinition(command.context.actorRole).canAuthorizeOfflineCash
  ) {
    return createStructuredError({
      code: 'UNAUTHORIZED',
      httpStatus: 403,
      safeMessage: 'Offline authorized cash payments require Super Admin, Admin, or authorized Staff.',
      retryable: false,
      correlationId,
      context: {
        actorRole: command.context.actorRole,
        branchId: command.context.branchId,
      },
    });
  }

  return null;
}
