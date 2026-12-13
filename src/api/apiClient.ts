import { canExportCsv, getRoleDefinition } from '../core/auth';
import { CLIENT_RUNTIME_CONFIG, FEATURE_FLAGS } from '../core/config';
import {
  AppStructuredError,
  buildSafeCsv,
  createCorrelationId,
  createStructuredError,
  safeLog,
} from '../core/errors';
import { CircuitBreaker, executeWithRetry } from '../core/resilience';
import {
  CreateAppointmentCommand,
  CreateDiagnosticOrderCommand,
  DEFAULT_PROVIDER_HTTP_POLICY,
} from '../modules/apiContracts';
import {
  SYNTHETIC_APPOINTMENTS,
  SYNTHETIC_DIAGNOSTIC_ORDERS,
} from '../modules/moduleRegistry';
import {
  validateAppointmentMutation,
  validateDiagnosticOrderMutation,
} from '../modules/policyEngine';
import { formatInrFromPaise } from '../modules/sharedPolicies';
import {
  BranchId,
  SyntheticAppointment,
  SyntheticDiagnosticOrder,
  UserRole,
} from '../types/domain';

export type ApiClientResult<T> =
  | { ok: true; data: T; correlationId: string }
  | { ok: false; error: AppStructuredError };

const apiEdgeBreaker = new CircuitBreaker({
  providerName: 'FASTAPI_EDGE',
  failureThreshold: 3,
  openCooldownMs: 15_000,
  halfOpenProbeCount: 1,
});

const inFlightIdempotencyKeys = new Set<string>();

/**
 * Separated API client layer bridging UI screens to the target FastAPI backend.
 * Enforces fail-closed flags, bounded AbortController timeouts, circuit breaker,
 * retries on safe/idempotent calls, in-flight double-click dedup, correlation IDs,
 * scrubbed structured errors/logs, and formula-safe synthetic CSV exports.
 */
export const apiClient = {
  getSyntheticAppointments(
    branchScope: 'ALL' | BranchId,
    _actorRole: UserRole
  ): readonly SyntheticAppointment[] {
    if (branchScope === 'ALL') {
      return SYNTHETIC_APPOINTMENTS;
    }
    return SYNTHETIC_APPOINTMENTS.filter((apt) => apt.branchId === branchScope);
  },

  getSyntheticDiagnosticOrders(
    branchScope: 'ALL' | BranchId,
    _actorRole: UserRole
  ): readonly SyntheticDiagnosticOrder[] {
    if (branchScope === 'ALL') {
      return SYNTHETIC_DIAGNOSTIC_ORDERS;
    }
    return SYNTHETIC_DIAGNOSTIC_ORDERS.filter((ord) => ord.branchId === branchScope);
  },

  exportSafeSyntheticLedgerCsv(
    branchScope: 'ALL' | BranchId,
    actorRole: UserRole
  ): ApiClientResult<string> {
    const correlationId = createCorrelationId('csv');
    if (!canExportCsv(actorRole)) {
      return {
        ok: false,
        error: createStructuredError({
          code: 'UNAUTHORIZED',
          httpStatus: 403,
          safeMessage:
            'CSV ledger export requires Super Admin, Admin, or authorized Staff permissions.',
          retryable: false,
          correlationId,
          context: { actorRole, branchScope },
        }),
      };
    }

    if (branchScope === 'ALL' && !getRoleDefinition(actorRole).canSwitchAllBranches) {
      return {
        ok: false,
        error: createStructuredError({
          code: 'FORBIDDEN_BRANCH_SCOPE',
          httpStatus: 403,
          safeMessage:
            'Branch-scoped Staff cannot export cross-branch ledger CSVs across both Jaipur branches.',
          retryable: false,
          correlationId,
          context: { actorRole, branchScope },
        }),
      };
    }

    const appointments = this.getSyntheticAppointments(branchScope, actorRole);
    const headers = [
      'EntityType',
      'RecordID',
      'BranchID',
      'BusinessDate_IST',
      'PaymentRef',
      'InvoiceType',
      'TotalINR',
    ];
    const rows = appointments.map((apt) => [
      'APPOINTMENT',
      apt.id,
      apt.branchId,
      apt.kolkataBusinessDate,
      apt.paymentReference,
      apt.invoiceType,
      formatInrFromPaise(apt.amountPaise),
    ]);
    return {
      ok: true,
      data: buildSafeCsv(headers, rows),
      correlationId,
    };
  },

  async requestWithTimeout(
    path: string,
    init: RequestInit & { idempotencyKey?: string; correlationId?: string } = {}
  ): Promise<ApiClientResult<unknown>> {
    const correlationId = init.correlationId ?? createCorrelationId();
    if (!CLIENT_RUNTIME_CONFIG.backendConfigured || !CLIENT_RUNTIME_CONFIG.fastApiBaseUrl) {
      return {
        ok: false,
        error: createStructuredError({
          code: 'BACKEND_NOT_CONFIGURED',
          httpStatus: 503,
          safeMessage:
            'FastAPI backend URL is unconfigured; failing closed in isolated frontend sandbox.',
          retryable: false,
          correlationId,
          context: { path },
        }),
      };
    }

    const method = (init.method ?? 'GET').toUpperCase();
    const isSafeOrIdempotent =
      method === 'GET' || method === 'HEAD' || Boolean(init.idempotencyKey);

    const retryOutcome = await executeWithRetry<unknown>({
      isSafeOrIdempotent,
      maxAttempts: DEFAULT_PROVIDER_HTTP_POLICY.maxAttemptsForSafeCalls,
      circuitBreaker: apiEdgeBreaker,
      operation: async () => {
        const controller = new AbortController();
        const totalTimeoutMs =
          DEFAULT_PROVIDER_HTTP_POLICY.connectTimeoutMs +
          DEFAULT_PROVIDER_HTTP_POLICY.readTimeoutMs;
        const timer = globalThis.setTimeout(() => controller.abort(), totalTimeoutMs);

        try {
          const headers = new Headers(init.headers);
          headers.set('X-Correlation-Id', correlationId);
          if (init.idempotencyKey) {
            headers.set('Idempotency-Key', init.idempotencyKey);
          }

          const response = await fetch(`${CLIENT_RUNTIME_CONFIG.fastApiBaseUrl}${path}`, {
            ...init,
            headers,
            signal: controller.signal,
          });

          if (!response.ok) {
            return {
              ok: false,
              error: createStructuredError({
                code: 'INTERNAL_ERROR',
                httpStatus: response.status,
                safeMessage: `FastAPI returned HTTP ${response.status}.`,
                retryable: response.status >= 500,
                correlationId,
                context: { path, status: response.status },
              }),
            };
          }

          const data: unknown = await response.json();
          return { ok: true, data };
        } catch {
          return {
            ok: false,
            error: createStructuredError({
              code: 'PROVIDER_TIMEOUT',
              httpStatus: 504,
              safeMessage:
                'Request timed out or failed network boundary; unknown outcome requires reconciliation.',
              retryable: true,
              correlationId,
              context: { path, timeoutMs: totalTimeoutMs },
            }),
          };
        } finally {
          globalThis.clearTimeout(timer);
        }
      },
    });

    if (!retryOutcome.ok) {
      safeLog({
        level: 'warn',
        event: 'api_request_failed',
        correlationId,
        context: {
          path,
          code: retryOutcome.error.code,
          attempts: retryOutcome.attempts,
        },
        emitConsole: false,
      });
      return { ok: false, error: retryOutcome.error };
    }

    return { ok: true, data: retryOutcome.data, correlationId };
  },

  async submitAppointment(
    command: CreateAppointmentCommand
  ): Promise<ApiClientResult<unknown>> {
    const correlationId = createCorrelationId('apt');
    const validationError = validateAppointmentMutation(command, correlationId);
    if (validationError) {
      return { ok: false, error: validationError };
    }

    const idemKey = command.context.idempotencyKey!.trim();
    if (inFlightIdempotencyKeys.has(idemKey)) {
      return {
        ok: false,
        error: createStructuredError({
          code: 'CONFLICT_CAPACITY_EXHAUSTED',
          httpStatus: 409,
          safeMessage: 'Duplicate in-flight submission blocked (double-click guard).',
          retryable: false,
          correlationId,
          context: { branchId: command.context.branchId },
        }),
      };
    }

    if (!CLIENT_RUNTIME_CONFIG.backendConfigured) {
      return {
        ok: false,
        error: createStructuredError({
          code: 'BACKEND_NOT_CONFIGURED',
          httpStatus: 503,
          safeMessage:
            'FastAPI + PostgreSQL booking endpoint is not running in this AI Studio sandbox. Synthetic prototype does not simulate persistence.',
          retryable: false,
          correlationId,
          context: { branchId: command.context.branchId },
        }),
      };
    }

    inFlightIdempotencyKeys.add(idemKey);
    try {
      return await this.requestWithTimeout(
        `/api/v1/branches/${command.context.branchId}/appointments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          idempotencyKey: idemKey,
          correlationId,
          body: JSON.stringify(command),
        }
      );
    } finally {
      inFlightIdempotencyKeys.delete(idemKey);
    }
  },

  async submitDiagnosticOrder(
    command: CreateDiagnosticOrderCommand
  ): Promise<ApiClientResult<unknown>> {
    const correlationId = createCorrelationId('ord');
    const validationError = validateDiagnosticOrderMutation(command, correlationId);
    if (validationError) {
      return { ok: false, error: validationError };
    }

    const idemKey = command.context.idempotencyKey!.trim();
    if (inFlightIdempotencyKeys.has(idemKey)) {
      return {
        ok: false,
        error: createStructuredError({
          code: 'CONFLICT_CAPACITY_EXHAUSTED',
          httpStatus: 409,
          safeMessage: 'Duplicate in-flight submission blocked (double-click guard).',
          retryable: false,
          correlationId,
          context: { branchId: command.context.branchId },
        }),
      };
    }

    if (!FEATURE_FLAGS.cashfreeCheckout.enabled && !CLIENT_RUNTIME_CONFIG.backendConfigured) {
      return {
        ok: false,
        error: createStructuredError({
          code: 'FEATURE_DISABLED_FAIL_CLOSED',
          httpStatus: 503,
          safeMessage:
            'Diagnostic order submission failed closed: FastAPI + PATHLAB integration is unconfigured in this sandbox.',
          retryable: false,
          correlationId,
          context: { branchId: command.context.branchId },
        }),
      };
    }

    inFlightIdempotencyKeys.add(idemKey);
    try {
      return await this.requestWithTimeout(
        `/api/v1/branches/${command.context.branchId}/diagnostic-orders`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          idempotencyKey: idemKey,
          correlationId,
          body: JSON.stringify(command),
        }
      );
    } finally {
      inFlightIdempotencyKeys.delete(idemKey);
    }
  },
};
