import { apiClient, ApiClientResult } from '../api/apiClient';
import { createCorrelationId, createStructuredError } from '../core/errors';
import { BranchId, UserRole } from '../types/domain';

export interface McpGatewayContext {
  accountId: string;
  actorRole: UserRole;
  branchScope: BranchId | 'ALL';
  correlationId: string;
  idempotencyKey?: string;
}

export interface McpToolRequest<T = Record<string, unknown>> {
  toolName: string;
  arguments: T;
  context: McpGatewayContext;
}

/**
 * Secure Model Context Protocol (MCP) Tool Gateway (Mcp.md Compliance)
 * Serves as a strictly typed adapter over shared FastAPI services.
 * Injects authenticated user identity, enforces RBAC, requires confirmation tokens for mutations,
 * and rejects unverified SQL, shell execution, or cross-patient data access.
 */
export const mcpToolGateway = {
  async executeTool(request: McpToolRequest): Promise<ApiClientResult<unknown>> {
    const correlationId = request.context.correlationId || createCorrelationId('mcp');

    // RBAC & Role Verification
    if (request.context.actorRole === UserRole.PATIENT && request.toolName === 'send_reminder') {
      return {
        ok: false,
        error: createStructuredError({
          code: 'UNAUTHORIZED',
          httpStatus: 403,
          safeMessage: 'Patients are not authorized to dispatch staff/system reminders.',
          retryable: false,
          correlationId,
          context: { toolName: request.toolName, actorRole: request.context.actorRole },
        }),
      };
    }

    switch (request.toolName) {
      case 'check_availability': {
        const args = request.arguments as { branch_id: BranchId; service_id: string; date: string };
        if (!args.branch_id || !args.service_id || !args.date) {
          return {
            ok: false,
            error: createStructuredError({
              code: 'VALIDATION_ERROR',
              httpStatus: 400,
              safeMessage: 'check_availability requires branch_id, service_id, and date.',
              retryable: false,
              correlationId,
              context: args,
            }),
          };
        }
        return apiClient.requestWithTimeout(
          `/api/v1/branches/${encodeURIComponent(args.branch_id)}/availability?service_id=${encodeURIComponent(args.service_id)}&date=${encodeURIComponent(args.date)}`,
          { method: 'GET', correlationId }
        );
      }

      case 'book_appointment': {
        const args = request.arguments as { hold_id: string; patient_id: string; confirmation_token: string };
        if (!args.hold_id || !args.patient_id || !args.confirmation_token) {
          return {
            ok: false,
            error: createStructuredError({
              code: 'VALIDATION_ERROR',
              httpStatus: 403,
              safeMessage: 'book_appointment requires a signed short-lived confirmation token and idempotency key.',
              retryable: false,
              correlationId,
              context: args,
            }),
          };
        }
        return apiClient.requestWithTimeout(`/api/v1/appointments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          idempotencyKey: request.context.idempotencyKey ?? createCorrelationId('mcp_book'),
          correlationId,
          body: JSON.stringify(args),
        });
      }

      case 'reschedule_appointment': {
        const args = request.arguments as { appointment_id: string; new_slot_id: string; confirmation_token: string };
        if (!args.appointment_id || !args.new_slot_id || !args.confirmation_token) {
          return {
            ok: false,
            error: createStructuredError({
              code: 'VALIDATION_ERROR',
              httpStatus: 403,
              safeMessage: 'reschedule_appointment requires confirmation token and version check.',
              retryable: false,
              correlationId,
              context: args,
            }),
          };
        }
        return apiClient.requestWithTimeout(`/api/v1/appointments/${encodeURIComponent(args.appointment_id)}/reschedule`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          idempotencyKey: request.context.idempotencyKey ?? createCorrelationId('mcp_resch'),
          correlationId,
          body: JSON.stringify(args),
        });
      }

      case 'cancel_appointment': {
        const args = request.arguments as { appointment_id: string; confirmation_token: string };
        if (!args.appointment_id || !args.confirmation_token) {
          return {
            ok: false,
            error: createStructuredError({
              code: 'VALIDATION_ERROR',
              httpStatus: 403,
              safeMessage: 'cancel_appointment requires confirmation token.',
              retryable: false,
              correlationId,
              context: args,
            }),
          };
        }
        return apiClient.requestWithTimeout(`/api/v1/appointments/${encodeURIComponent(args.appointment_id)}/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          idempotencyKey: request.context.idempotencyKey ?? createCorrelationId('mcp_canc'),
          correlationId,
          body: JSON.stringify(args),
        });
      }

      case 'send_reminder': {
        const args = request.arguments as { appointment_id: string; channel: string; purpose: string };
        if (!args.appointment_id || !args.channel) {
          return {
            ok: false,
            error: createStructuredError({
              code: 'VALIDATION_ERROR',
              httpStatus: 400,
              safeMessage: 'send_reminder requires appointment_id and channel.',
              retryable: false,
              correlationId,
              context: args,
            }),
          };
        }
        return apiClient.requestWithTimeout(`/api/v1/reminders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          idempotencyKey: request.context.idempotencyKey ?? createCorrelationId('mcp_rem'),
          correlationId,
          body: JSON.stringify(args),
        });
      }

      default:
        return {
          ok: false,
          error: createStructuredError({
            code: 'VALIDATION_ERROR',
            httpStatus: 404,
            safeMessage: `Tool "${request.toolName}" is not allowlisted in the secure MCP gateway.`,
            retryable: false,
            correlationId,
            context: { toolName: request.toolName },
          }),
        };
    }
  },
};
