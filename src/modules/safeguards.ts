import { PolicyEvaluationResult, validateHoldConfirmation } from './policyEngine';
import { assertIntegerPaise, isValidOrLegacyPaymentReference, PaiseAmount } from './sharedPolicies';

export type SevenScenarioId = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7';

export interface SevenScenarioAuditRow {
  id: SevenScenarioId;
  scenario: string;
  prototypeSafeguardPath: string;
  targetProductionControl: string;
  verificationStatus: 'PROTOTYPE_UNIT_VERIFIED_PROD_NOT_VERIFIED';
  unsupportedInSandbox: string;
}

export const SEVEN_SCENARIO_SAFEGUARDS: readonly SevenScenarioAuditRow[] = [
  {
    id: 'R1',
    scenario: 'Payment failed, pending, or abandoned checkout',
    prototypeSafeguardPath:
      'src/modules/safeguards.ts (mapCashfreeWebhookEvent, evaluateCheckoutAttemptRetry)',
    targetProductionControl:
      'Signed Cashfree webhook inbox + server polling reconciliation + same logical attempt retry; expired holds never overbook.',
    verificationStatus: 'PROTOTYPE_UNIT_VERIFIED_PROD_NOT_VERIFIED',
    unsupportedInSandbox: 'Live Cashfree checkout redirect & real webhook delivery.',
  },
  {
    id: 'R2',
    scenario: 'Refund reconciliation, 5h boundary & missing payout details',
    prototypeSafeguardPath:
      'src/modules/policyEngine.ts + src/modules/safeguards.ts (reconcileRefundWebhookEvent)',
    targetProductionControl:
      'Idempotent out-of-order refund state machine, ledger balance preservation on failed refunds, Awaiting Payout Details for unverified cash.',
    verificationStatus: 'PROTOTYPE_UNIT_VERIFIED_PROD_NOT_VERIFIED',
    unsupportedInSandbox: 'Live Cashfree refund gateway reversal & PostgreSQL ledger triggers.',
  },
  {
    id: 'R3',
    scenario: 'Parallel booking race, slot capacity & non-negative stock',
    prototypeSafeguardPath: 'src/modules/safeguards.ts (allocateSlotAndStockAtomically)',
    targetProductionControl:
      'PostgreSQL pessimistic row lock / conditional UPDATE, unique slot constraint, inventory >= 0 CHECK constraint.',
    verificationStatus: 'PROTOTYPE_UNIT_VERIFIED_PROD_NOT_VERIFIED',
    unsupportedInSandbox: 'Real PostgreSQL concurrent multi-connection lock testing.',
  },
  {
    id: 'R4',
    scenario: 'Runtime crashes, safe errors & worker lease recovery',
    prototypeSafeguardPath:
      'src/core/errors.ts + src/components/shared/ErrorBoundary.tsx + src/modules/safeguards.ts (claimOrRecoverWorkerLease)',
    targetProductionControl:
      'FastAPI exception middleware, global unhandled rejection hooks, React ErrorBoundary, SKIP LOCKED worker lease recovery & dead-lettering.',
    verificationStatus: 'PROTOTYPE_UNIT_VERIFIED_PROD_NOT_VERIFIED',
    unsupportedInSandbox: 'FastAPI ASGI exception middleware & Render worker process kill drill.',
  },
  {
    id: 'R5',
    scenario: 'API timeouts, retries, circuit breakers & decoupled notifications',
    prototypeSafeguardPath:
      'src/core/resilience.ts (CircuitBreaker, executeWithRetry) + src/modules/safeguards.ts (executeCoreFlowWithAsyncNotification)',
    targetProductionControl:
      'Bounded 3s/8s connect/read timeouts, jittered safe retries, circuit breaker, transactional outbox decoupling Brevo/WhatsApp from core booking.',
    verificationStatus: 'PROTOTYPE_UNIT_VERIFIED_PROD_NOT_VERIFIED',
    unsupportedInSandbox: 'Slow live Cashfree/Brevo/WhatsApp upstream simulation & load testing.',
  },
  {
    id: 'R6',
    scenario: 'Idempotency, double-click dedup & body hash verification',
    prototypeSafeguardPath:
      'src/core/resilience.ts (IdempotencyStore, computeCanonicalPayloadDigest) + src/api/apiClient.ts',
    targetProductionControl:
      'In-flight UI double-click lock + PostgreSQL idempotency_keys table rejecting payload body hash mismatches (HTTP 409).',
    verificationStatus: 'PROTOTYPE_UNIT_VERIFIED_PROD_NOT_VERIFIED',
    unsupportedInSandbox: 'Multi-worker PostgreSQL idempotency constraint persistence.',
  },
  {
    id: 'R7',
    scenario: 'Security abuse, RBAC/branch/family IDOR, signed webhooks & secrets',
    prototypeSafeguardPath:
      'src/core/security.ts + src/core/auth.ts + src/core/errors.ts (buildSafeCsv, scrubSensitiveFields)',
    targetProductionControl:
      '5-role & PostgreSQL RLS isolation, allowlisted CORS, SSRF/XSS/SQLi controls, rate limiting, Cashfree HMAC verification, short-TTL private PDFs, SBOM/secret scan.',
    verificationStatus: 'PROTOTYPE_UNIT_VERIFIED_PROD_NOT_VERIFIED',
    unsupportedInSandbox:
      'PostgreSQL RLS enforcement, automated CI dependency/SBOM pipeline, backup/restore drill.',
  },
];

// -----------------------------------------------------------------------------
// R1: Cashfree Official Event Contract Mapping & Checkout Retry
// -----------------------------------------------------------------------------

export type NormalizedCashfreeDomainEvent =
  | { kind: 'PAYMENT_CAPTURED'; providerEventType: string }
  | { kind: 'PAYMENT_FAILED'; providerEventType: string }
  | { kind: 'PAYMENT_ABANDONED'; providerEventType: string }
  | {
      kind: 'REFUND_STATUS_UPDATE';
      providerEventType: string;
      refundStatus: 'SUCCESS' | 'PENDING' | 'CANCELLED' | 'ONHOLD' | 'FAILED';
    };

const ASSUMED_UNVERIFIED_EVENTS = new Set(['refund.processed', 'refund.failed', 'payment.captured']);

export function mapCashfreeWebhookEvent(params: {
  signatureVerified: boolean;
  eventType: string;
  refundStatusRaw?: string;
}): PolicyEvaluationResult<NormalizedCashfreeDomainEvent> {
  if (!params.signatureVerified) {
    return {
      allowed: false,
      code: 'WEBHOOK_SIGNATURE_UNVERIFIED',
      reason: 'Cashfree webhook cannot be processed before HMAC signature verification succeeds.',
    };
  }

  const normalizedType = params.eventType.trim();
  if (ASSUMED_UNVERIFIED_EVENTS.has(normalizedType.toLowerCase())) {
    return {
      allowed: false,
      code: 'UNVERIFIED_PROVIDER_EVENT_NAME',
      reason: `Event "${normalizedType}" is an assumed non-Cashfree example name; use verified Cashfree webhook event contract names.`,
    };
  }

  if (normalizedType === 'PAYMENT_SUCCESS_WEBHOOK') {
    return {
      allowed: true,
      code: 'CASHFREE_PAYMENT_SUCCESS',
      reason: 'Mapped verified Cashfree PAYMENT_SUCCESS_WEBHOOK.',
      data: { kind: 'PAYMENT_CAPTURED', providerEventType: normalizedType },
    };
  }
  if (normalizedType === 'PAYMENT_FAILED_WEBHOOK') {
    return {
      allowed: true,
      code: 'CASHFREE_PAYMENT_FAILED',
      reason: 'Mapped verified Cashfree PAYMENT_FAILED_WEBHOOK.',
      data: { kind: 'PAYMENT_FAILED', providerEventType: normalizedType },
    };
  }
  if (normalizedType === 'PAYMENT_USER_DROPPED_WEBHOOK') {
    return {
      allowed: true,
      code: 'CASHFREE_PAYMENT_ABANDONED',
      reason: 'Mapped verified Cashfree PAYMENT_USER_DROPPED_WEBHOOK.',
      data: { kind: 'PAYMENT_ABANDONED', providerEventType: normalizedType },
    };
  }
  if (normalizedType === 'REFUND_STATUS_WEBHOOK') {
    const status = params.refundStatusRaw?.trim().toUpperCase();
    if (
      status === 'SUCCESS' ||
      status === 'PENDING' ||
      status === 'CANCELLED' ||
      status === 'FAILED' ||
      status === 'ONHOLD'
    ) {
      return {
        allowed: true,
        code: `CASHFREE_REFUND_${status}`,
        reason: `Mapped verified Cashfree REFUND_STATUS_WEBHOOK (${status}).`,
        data: {
          kind: 'REFUND_STATUS_UPDATE',
          providerEventType: normalizedType,
          refundStatus: status,
        },
      };
    }
    return {
      allowed: false,
      code: 'UNKNOWN_REFUND_STATUS',
      reason:
        'REFUND_STATUS_WEBHOOK requires a verified Cashfree refund_status (SUCCESS/PENDING/CANCELLED/ONHOLD/FAILED).',
    };
  }

  return {
    allowed: false,
    code: 'UNSUPPORTED_CASHFREE_EVENT',
    reason: `Unsupported or unmapped Cashfree event type "${normalizedType}".`,
  };
}

export function evaluateCheckoutAttemptRetry(params: {
  existingAttemptStatus: 'PENDING' | 'FAILED' | 'ABANDONED' | 'PAID';
  paymentReference: string;
  holdExpiresAtUtc: string;
  retryRequestedAtUtc: string;
  remainingWindowCapacity: number;
}): PolicyEvaluationResult<{
  reusePaymentReference: string;
  createNewOrder: false;
}> {
  if (!isValidOrLegacyPaymentReference(params.paymentReference)) {
    return {
      allowed: false,
      code: 'INVALID_PAYMENT_REFERENCE',
      reason: 'Payment reference does not match PG{YYMMDD}_{12 HEX} or legacy format.',
    };
  }
  if (params.existingAttemptStatus === 'PAID') {
    return {
      allowed: false,
      code: 'ALREADY_PAID_NO_DOUBLE_CHARGE',
      reason: 'Attempt is already reconciled as PAID; retry blocked to prevent double charge.',
    };
  }
  const holdResult = validateHoldConfirmation({
    holdExpiresAtUtc: params.holdExpiresAtUtc,
    paymentConfirmedAtUtc: params.retryRequestedAtUtc,
    remainingWindowCapacity: params.remainingWindowCapacity,
  });
  if (!holdResult.allowed) {
    return {
      allowed: false,
      code: holdResult.code,
      reason: holdResult.reason,
    };
  }
  return {
    allowed: true,
    code: 'RETRY_SAME_LOGICAL_ATTEMPT',
    reason: 'Retrying checkout on the same logical attempt without creating a duplicate booking or payment.',
    data: {
      reusePaymentReference: params.paymentReference,
      createNewOrder: false,
    },
  };
}

// -----------------------------------------------------------------------------
// R2: Refund Webhook Reconciliation (Duplicates, Out-of-Order, Failed Ledger)
// -----------------------------------------------------------------------------

export type RefundLedgerState =
  'NONE' | 'INITIATED' | 'AWAITING_PAYOUT_DETAILS' | 'REFUNDED' | 'REFUND_FAILED_RECONCILE';

export interface RefundReconciliationOutcome {
  nextState: RefundLedgerState;
  refundedLedgerPaise: PaiseAmount;
  remainingRefundablePaise: PaiseAmount;
  idempotentNoOp: boolean;
}

export function reconcileRefundWebhookEvent(params: {
  eventId: string;
  processedEventIds: readonly string[];
  currentState: RefundLedgerState;
  paidPaise: PaiseAmount;
  alreadyRefundedPaise: PaiseAmount;
  attemptAmountPaise: PaiseAmount;
  providerRefundStatus: 'SUCCESS' | 'PENDING' | 'CANCELLED' | 'ONHOLD' | 'FAILED';
}): PolicyEvaluationResult<RefundReconciliationOutcome> {
  const paid = assertIntegerPaise(params.paidPaise, 'paidPaise');
  const refundedSoFar = assertIntegerPaise(params.alreadyRefundedPaise, 'alreadyRefundedPaise');
  const attemptAmount = assertIntegerPaise(params.attemptAmountPaise, 'attemptAmountPaise');

  if (params.processedEventIds.includes(params.eventId)) {
    return {
      allowed: true,
      code: 'DUPLICATE_REFUND_WEBHOOK_IGNORED',
      reason: 'Duplicate refund webhook event ignored idempotently; ledger unchanged.',
      data: {
        nextState: params.currentState,
        refundedLedgerPaise: refundedSoFar,
        remainingRefundablePaise: Math.max(0, paid - refundedSoFar),
        idempotentNoOp: true,
      },
    };
  }

  if (params.currentState === 'NONE' || params.currentState === 'AWAITING_PAYOUT_DETAILS' || !attemptAmount) {
    return {
      allowed: false,
      code: 'INVALID_REFUND_ATTEMPT',
      reason: 'No matching initiated refund.',
    };
  }

  // State is per attempt. A second event ID cannot post the same refund twice.
  if (
    params.currentState === 'REFUNDED' ||
    (params.currentState === 'REFUND_FAILED_RECONCILE' && params.providerRefundStatus !== 'SUCCESS')
  ) {
    return {
      allowed: true,
      code: 'OUT_OF_ORDER_STALE_EVENT_IGNORED',
      reason: `Out-of-order ${params.providerRefundStatus} event cannot regress terminal state ${params.currentState}.`,
      data: {
        nextState: params.currentState,
        refundedLedgerPaise: refundedSoFar,
        remainingRefundablePaise: Math.max(0, paid - refundedSoFar),
        idempotentNoOp: true,
      },
    };
  }

  if (params.providerRefundStatus === 'SUCCESS') {
    if (refundedSoFar + attemptAmount > paid) {
      return {
        allowed: false,
        code: 'LEDGER_OVER_REFUND_BLOCKED',
        reason: 'Refund total cannot exceed paid amount.',
      };
    }
    const newTotalRefunded = refundedSoFar + attemptAmount;
    return {
      allowed: true,
      code: 'REFUND_RECONCILED_SUCCESS',
      reason: 'Refund settled and ledger updated.',
      data: {
        nextState: 'REFUNDED',
        refundedLedgerPaise: newTotalRefunded,
        remainingRefundablePaise: Math.max(0, paid - newTotalRefunded),
        idempotentNoOp: false,
      },
    };
  }

  if (params.providerRefundStatus === 'CANCELLED' || params.providerRefundStatus === 'FAILED') {
    return {
      allowed: true,
      code: 'REFUND_FAILED_LEDGER_PRESERVED',
      reason: 'Failed/cancelled refund flagged for reconciliation; refundable ledger balance preserved.',
      data: {
        nextState: 'REFUND_FAILED_RECONCILE',
        refundedLedgerPaise: refundedSoFar,
        remainingRefundablePaise: Math.max(0, paid - refundedSoFar),
        idempotentNoOp: false,
      },
    };
  }

  return {
    allowed: true,
    code: 'REFUND_PENDING_RECONCILIATION',
    reason: `Refund remains in progress (${params.providerRefundStatus}).`,
    data: {
      nextState: params.currentState,
      refundedLedgerPaise: refundedSoFar,
      remainingRefundablePaise: Math.max(0, paid - refundedSoFar),
      idempotentNoOp: false,
    },
  };
}

// -----------------------------------------------------------------------------
// R3: Concurrent Slot & Non-Negative Stock Guard
// -----------------------------------------------------------------------------

export function allocateSlotAndStockAtomically(params: {
  rowLockAcquired: boolean;
  externalHttpInsideTransaction: boolean;
  remainingSlotCapacity: number;
  hasUniqueSlotConflict: boolean;
  currentStockCount: number;
  requestedStockUnits: number;
}): PolicyEvaluationResult<{
  nextSlotCapacity: number;
  nextStockCount: number;
}> {
  if (params.externalHttpInsideTransaction) {
    return {
      allowed: false,
      code: 'EXTERNAL_HTTP_INSIDE_LOCK_FORBIDDEN',
      reason: 'Database transaction locks must never wrap outbound HTTP calls.',
    };
  }
  if (!params.rowLockAcquired) {
    return {
      allowed: false,
      code: 'LOCK_NOT_ACQUIRED',
      reason: 'Concurrent slot/stock allocation requires PostgreSQL row lock or conditional update.',
    };
  }
  if (params.hasUniqueSlotConflict) {
    return {
      allowed: false,
      code: 'UNIQUE_SLOT_CONSTRAINT_CONFLICT',
      reason: 'Unique slot reservation constraint prevented duplicate booking.',
    };
  }
  if (!Number.isInteger(params.remainingSlotCapacity) || params.remainingSlotCapacity <= 0) {
    return {
      allowed: false,
      code: 'SLOT_CAPACITY_EXHAUSTED',
      reason: 'No remaining slot capacity in this 30-minute window.',
    };
  }
  if (
    !Number.isInteger(params.currentStockCount) ||
    !Number.isInteger(params.requestedStockUnits) ||
    params.requestedStockUnits < 0
  ) {
    return {
      allowed: false,
      code: 'INVALID_STOCK_QUANTITY',
      reason: 'Stock values must be non-negative integers.',
    };
  }
  if (params.currentStockCount - params.requestedStockUnits < 0) {
    return {
      allowed: false,
      code: 'NEGATIVE_STOCK_FORBIDDEN',
      reason: 'Allocation rejected: inventory cannot go negative.',
    };
  }

  return {
    allowed: true,
    code: 'ATOMIC_ALLOCATION_COMMITTED',
    reason: 'Slot and stock allocated atomically within constraints.',
    data: {
      nextSlotCapacity: params.remainingSlotCapacity - 1,
      nextStockCount: params.currentStockCount - params.requestedStockUnits,
    },
  };
}

// -----------------------------------------------------------------------------
// R4: Durable Worker Crash & Lease Expiry Recovery
// -----------------------------------------------------------------------------

export function claimOrRecoverWorkerLease(params: {
  jobStatus: 'QUEUED' | 'IN_PROGRESS' | 'COMPLETED' | 'DEAD_LETTERED';
  leaseExpiresAtUtc: string | null;
  nowUtc: string;
  attemptCount: number;
  maxRetries: number;
}): PolicyEvaluationResult<{
  nextStatus: 'IN_PROGRESS' | 'DEAD_LETTERED';
  recoveredFromCrash: boolean;
}> {
  if (params.jobStatus === 'COMPLETED' || params.jobStatus === 'DEAD_LETTERED') {
    return {
      allowed: false,
      code: 'JOB_ALREADY_TERMINAL',
      reason: `Job is already ${params.jobStatus}; skipping duplicate claim.`,
    };
  }

  const nowMs = Date.parse(params.nowUtc);
  if (Number.isNaN(nowMs)) {
    return {
      allowed: false,
      code: 'INVALID_TIMESTAMP',
      reason: 'Invalid worker clock timestamp.',
    };
  }

  if (params.jobStatus === 'IN_PROGRESS') {
    const leaseMs = params.leaseExpiresAtUtc ? Date.parse(params.leaseExpiresAtUtc) : Number.NaN;
    if (!Number.isNaN(leaseMs) && leaseMs > nowMs) {
      return {
        allowed: false,
        code: 'LEASE_STILL_ACTIVE',
        reason: 'Active worker lease held by another worker instance.',
      };
    }
  }

  if (params.attemptCount >= params.maxRetries) {
    return {
      allowed: true,
      code: 'JOB_MOVED_TO_DEAD_LETTER',
      reason: 'Max worker retries reached after crash recovery; moved to worker_dead_letters.',
      data: {
        nextStatus: 'DEAD_LETTERED',
        recoveredFromCrash: params.jobStatus === 'IN_PROGRESS',
      },
    };
  }

  return {
    allowed: true,
    code: params.jobStatus === 'IN_PROGRESS' ? 'CRASHED_LEASE_RECOVERED' : 'JOB_LEASE_CLAIMED',
    reason:
      params.jobStatus === 'IN_PROGRESS'
        ? 'Expired worker lease reclaimed cleanly after worker crash/restart.'
        : 'Queued outbox job claimed under lease.',
    data: {
      nextStatus: 'IN_PROGRESS',
      recoveredFromCrash: params.jobStatus === 'IN_PROGRESS',
    },
  };
}

// -----------------------------------------------------------------------------
// R5: Core Booking/Payment Flow Decoupled From Notification Outages
// -----------------------------------------------------------------------------

export async function executeCoreFlowWithAsyncNotification<T>(params: {
  commitCoreMutation: () => Promise<T>;
  enqueueNotificationOutbox: (coreResult: T) => Promise<{ eventKey: string }>;
  /** @deprecated Ignored. Dispatch is worker-only, never inline. */
  dispatchNotificationInlineBestEffort?: () => Promise<void>;
}): Promise<{
  coreCommitted: true;
  coreResult: T;
  outboxEventKey: string;
  notificationDeferredToWorker: boolean;
}> {
  const coreResult = await params.commitCoreMutation();
  const outbox = await params.enqueueNotificationOutbox(coreResult);

  return {
    coreCommitted: true,
    coreResult,
    outboxEventKey: outbox.eventKey,
    notificationDeferredToWorker: true,
  };
}
