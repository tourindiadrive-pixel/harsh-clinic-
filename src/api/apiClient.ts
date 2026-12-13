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
  SYNTHETIC_FAMILY,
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
    actorRole: UserRole
  ): readonly SyntheticAppointment[] {
    return SYNTHETIC_APPOINTMENTS.filter(row =>
      (branchScope === 'ALL' || row.branchId === branchScope) &&
      (actorRole !== UserRole.PATIENT || SYNTHETIC_FAMILY.some(profile => profile.id === row.patientRef))
    );
  },

  getSyntheticDiagnosticOrders(
    branchScope: 'ALL' | BranchId,
    actorRole: UserRole
  ): readonly SyntheticDiagnosticOrder[] {
    return SYNTHETIC_DIAGNOSTIC_ORDERS.filter(row =>
      (branchScope === 'ALL' || row.branchId === branchScope) &&
      (actorRole !== UserRole.PATIENT || SYNTHETIC_FAMILY.some(profile => profile.id === row.patientRef))
    );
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
          context: { method: init.method ?? 'GET' },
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
            redirect: 'error',
            signal: controller.signal,
          });

          if (!response.ok) {
            if (response.status === 401 && typeof window !== 'undefined') {
              window.dispatchEvent(new Event('precure:unauthorized'));
            }
            const detail = await response.json().catch(() => null);
            const disabled = response.status === 503 && ['FEATURE_DISABLED_FAIL_CLOSED', 'BACKEND_DISABLED',
              'PRIVATE_STORAGE_DISABLED','CASHFREE_DISABLED'].includes(detail?.code);
            const mismatch = response.status === 409 && detail?.code === 'IDEMPOTENCY_BODY_MISMATCH';
            return {
              ok: false,
              error: createStructuredError({
                code: disabled ? 'FEATURE_DISABLED_FAIL_CLOSED' : mismatch ? 'IDEMPOTENCY_BODY_MISMATCH'
                  : response.status === 401 || response.status === 403 ? 'UNAUTHORIZED'
                  : response.status === 429 ? 'RATE_LIMITED'
                  : response.status === 400 || response.status === 422 ? 'VALIDATION_ERROR'
                  : response.status === 409 ? 'CONFLICT_STALE_VERSION' : 'INTERNAL_ERROR',
                httpStatus: response.status,
                safeMessage: disabled ? 'This integration is disabled. No provider action was requested.'
                  : mismatch ? 'This request key belongs to a different selection. Check the previous result.'
                  : response.status === 401 ? 'Sign in to continue. Your booking selection is preserved.'
                  : response.status === 403 ? 'This account is not permitted to perform this action.'
                  : response.status === 409 ? 'The request conflicts with current data. Refresh before retrying.'
                  : response.status === 429 ? 'Too many requests. Wait before retrying.'
                  : `FastAPI returned HTTP ${response.status}.`,
                retryable: !disabled && response.status >= 500,
                correlationId,
                context: { method, status: response.status },
              }),
            };
          }

          // Do not retry a successful transport response just because it is not JSON.
          if (response.status === 204) return { ok: true, data: null };
          const data: unknown = await response.json().catch(() => null);
          if (!data || typeof data !== 'object' || ('ok' in data && data.ok === false) ||
              ('success' in data && data.success === false) || ('error' in data && data.error)) {
            return { ok: false, error: createStructuredError({
              code: 'INTERNAL_ERROR', httpStatus: 502, correlationId, retryable: false,
              safeMessage: 'Server response did not confirm the request. Reconcile before retrying.',
            }) };
          }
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
              context: { method, timeoutMs: totalTimeoutMs },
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
          method,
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
    command: CreateAppointmentCommand,sessionRef?:string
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
          headers: { 'Content-Type': 'application/json',...(sessionRef?{'X-Workspace-Session':sessionRef}:{}) },
          idempotencyKey: idemKey,
          correlationId,
          // Public held reservations use the session, never preview identity.
          body: JSON.stringify(CLIENT_RUNTIME_CONFIG.fastApiBaseUrl === '/local-api' || (command.context.channel === 'PUBLIC_WEB' && command.holdId)
            ? { ...command, context: undefined } : command),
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
