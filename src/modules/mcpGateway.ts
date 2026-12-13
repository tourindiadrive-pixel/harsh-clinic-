import { createHash, createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createStructuredError, safeLog, type SafeLogEntry, type StructuredErrorCode } from '../core/errors';
import { SlidingWindowRateLimiter } from '../core/security';
import { CircuitBreaker } from '../core/resilience';
import { UserRole } from '../types/domain';
import {
  availability,
  envelope,
  identity,
  receipt,
  schemas,
  target,
  tools,
  type Command,
  type Identity,
  type Mutation,
  type Output,
  type Target,
  type Tool,
} from './mcpContract';
import { canonicalAction, confirmed } from './mcpConfirmation';

type Context = { actor: Identity; correlationId: string; signal: AbortSignal };
export interface SharedAppointmentServices {
  availability(
    args: Extract<Command, { toolName: 'check_availability' }>['arguments'],
    ctx: Context
  ): Promise<unknown>;
  // Access-controlled preflight, not a general record lookup. Null on denial or invalid state.
  resolve(action: Mutation, ctx: Context): Promise<Target | null>;
  // Must recheck grants, state, quote and confirmation atomically with durable idempotency.
  // Reminders enqueue only eligible consented templates; no payment/refund capability.
  apply(
    action: Mutation,
    ctx: Context & { expected: Target; bodyHash: string }
  ): Promise<{ accepted: boolean }>;
}
export interface GatewayConfig {
  enabled: boolean;
  mode: 'local-test';
  supported: readonly Tool[];
  confirmationKey: Uint8Array;
  // Resolve the current trusted request session, never model-provided credentials.
  authenticate(signal: AbortSignal): Promise<Identity | null>;
  services: SharedAppointmentServices;
  audit(entry: SafeLogEntry): void | Promise<void>;
  timeoutMs?: number;
}

function permitted(actor: Identity, tool: Tool) {
  if (!actor.permissions.includes(tool)) return false;
  if (tool === 'check_availability') return true;
  if (actor.role === UserRole.PATIENT) return tool !== 'send_reminder';
  return actor.role === UserRole.STAFF || actor.role === UserRole.ADMIN;
}

class Denied extends Error {
  constructor(
    readonly code: StructuredErrorCode,
    readonly status: number
  ) {
    super(code);
  }
}
const unauthorized = () => new Denied('UNAUTHORIZED', 403);
const invalid = () => new Denied('VALIDATION_ERROR', 400);
const disabled = () => new Denied('FEATURE_DISABLED_FAIL_CLOSED', 503);

function configured(c?: GatewayConfig): c is GatewayConfig {
  return (
    c?.enabled === true &&
    c.mode === 'local-test' &&
    Array.isArray(c.supported) &&
    c.supported.length > 0 &&
    c.supported.every((t) => tools.includes(t)) &&
    c.confirmationKey instanceof Uint8Array &&
    c.confirmationKey.length >= 32 &&
    typeof c.authenticate === 'function' &&
    typeof c.audit === 'function' &&
    typeof c.services?.availability === 'function' &&
    typeof c.services.resolve === 'function' &&
    typeof c.services.apply === 'function' &&
    Number.isSafeInteger(c.timeoutMs ?? 5000) &&
    (c.timeoutMs ?? 5000) > 0 &&
    (c.timeoutMs ?? 5000) <= 10000
  );
}

/** One instance per trusted host, not per message. No transport or provider is auto-started. */
export function createMcpGateway(config?: GatewayConfig) {
  const host = configured(config) ? config : undefined;
  const supported = new Set(host?.supported);
  const breaker = new CircuitBreaker({
    providerName: 'FASTAPI_EDGE',
    failureThreshold: 3,
    openCooldownMs: 30_000,
    halfOpenProbeCount: 1,
  });
  const rates = new SlidingWindowRateLimiter(30, 60_000, 10_000);
  const retries = new Map<string, { expires: number; hash: string; result: Promise<Output> }>();

  function audit(correlationId: string, name: string, outcome: string, actor?: Identity) {
    const actorRef =
      host && actor
        ? createHmac('sha256', host.confirmationKey).update(`mcp-audit:${actor.accountId}`).digest('hex')
        : 'unknown';
    const entry = safeLog({
      event: 'mcp',
      correlationId,
      level: outcome === 'ok' || outcome === 'attempt' ? 'info' : 'warn',
      context: { tool: name, outcome, actorRef, role: actor?.role ?? 'unknown' },
      emitConsole: !host,
    });
    return host?.audit(entry);
  }

  async function dispatch(h: GatewayConfig, command: Command, ctx: Context): Promise<Output> {
    const { actor, signal } = ctx;
    if (command.toolName === 'check_availability') {
      if (!actor.branches.includes(command.arguments.branch_id)) throw unauthorized();
      return availability.parse(await h.services.availability(command.arguments, ctx));
    }
    const patient = actor.role === UserRole.PATIENT;
    if (
      command.toolName === 'book_appointment' &&
      patient &&
      !actor.managedPatients.includes(command.arguments.patient_id)
    )
      throw unauthorized();
    const scope = target.safeParse(await h.services.resolve(command, ctx));
    signal.throwIfAborted();
    if (!scope.success) throw unauthorized();
    const expected = scope.data;
    if (
      !actor.branches.includes(expected.branchId) ||
      (patient && !actor.managedPatients.includes(expected.patientId)) ||
      ('patient_id' in command.arguments && command.arguments.patient_id !== expected.patientId)
    )
      throw unauthorized();
    if ('version' in command.arguments && command.arguments.version !== expected.version) {
      throw new Denied('CONFLICT_STALE_VERSION', 409);
    }
    if (command.toolName !== 'send_reminder' && !confirmed(h.confirmationKey, actor, command, expected))
      throw unauthorized();

    // Only coalesce after fresh authorization, including on replay. The service owns
    // durable replay protection across workers, restarts and ambiguous timeouts.
    const key = JSON.stringify([actor.orgId, actor.accountId, command.arguments.idempotency_key]);
    const hash = createHash('sha256')
      .update(JSON.stringify([canonicalAction(command), expected]))
      .digest('hex');
    for (const [k, v] of retries) if (v.expires <= Date.now()) retries.delete(k);
    const previous = retries.get(key);
    if (previous) {
      if (previous.hash !== hash) throw new Denied('IDEMPOTENCY_BODY_MISMATCH', 409);
      return previous.result;
    }
    if (retries.size >= 10000) throw new Denied('RATE_LIMITED', 429);
    const result = h.services.apply(command, { ...ctx, expected, bodyHash: hash }).then((response) => {
      if (response.accepted === false) throw unauthorized();
      return receipt.parse(response);
    });
    retries.set(key, { expires: Date.now() + 120_000, hash, result });
    try {
      return await result;
    } catch (error) {
      if (retries.get(key)?.result === result) retries.delete(key);
      throw error;
    }
  }

  async function run(list: boolean, input?: unknown) {
    const correlationId = randomUUID();
    let name = list ? 'tools/list' : 'unknown';
    let actor: Identity | undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let attempted = false;
    async function work() {
      if (!host) throw disabled();
      const session = identity.safeParse(await host.authenticate(signal));
      signal.throwIfAborted();
      if (!session.success) throw new Denied('UNAUTHORIZED', 401);
      actor = session.data;
      if (!rates.consume(actor.accountId).allowed) throw new Denied('RATE_LIMITED', 429);
      const allowed = tools.filter((t) => supported.has(t) && permitted(session.data, t));
      if (list) return allowed.map((name) => ({ name, inputSchema: z.toJSONSchema(schemas[name]) }));
      const request = envelope.safeParse(input);
      if (!request.success) throw invalid();
      const { toolName } = request.data;
      name = toolName;
      if (!allowed.includes(toolName)) throw unauthorized();
      const args = schemas[toolName].safeParse(request.data.arguments);
      if (!args.success) throw invalid();
      await audit(correlationId, name, 'attempt', actor);
      signal.throwIfAborted();
      if (!breaker.canAttempt()) throw new Denied('CIRCUIT_BREAKER_OPEN', 503);
      attempted = true;
      return dispatch(host, { toolName, arguments: args.data } as Command, { actor, signal, correlationId });
    }
    const timeout = new Denied('PROVIDER_TIMEOUT', 504);
    const timer = setTimeout(() => controller.abort(timeout), host?.timeoutMs ?? 5000);
    try {
      const audited = work().then(async (data) => {
        signal.throwIfAborted();
        await audit(correlationId, name, 'ok', actor);
        return data;
      });
      const data = await Promise.race([
        audited,
        new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(timeout), { once: true });
        }),
      ]);
      if (attempted) breaker.recordSuccess();
      return { ok: true as const, data, correlationId };
    } catch (error) {
      const failure = error instanceof Denied ? error : new Denied('INTERNAL_ERROR', 503);
      if (attempted) {
        if (failure.status >= 500) breaker.recordFailure();
        else breaker.recordSuccess();
      }
      // Failure reporting must not defeat the deadline or echo provider exceptions.
      void Promise.resolve()
        .then(() => audit(correlationId, name, failure.code, actor))
        .catch(() => safeLog({ event: 'mcp_audit_unavailable', level: 'error', correlationId }));
      return {
        ok: false as const,
        error: createStructuredError({
          code: failure.code,
          httpStatus: failure.status,
          safeMessage: 'Tool request could not be completed.',
          correlationId,
          retryable: failure.status === 429 || failure === timeout,
        }),
      };
    } finally {
      clearTimeout(timer);
    }
  }
  return { listTools: () => run(true), executeTool: (request: unknown) => run(false, request) };
}

export const mcpToolGateway = createMcpGateway();

/** Transport-neutral MCP handlers. Register only on a trusted, authenticated host.
 * The transport owns JSON-RPC envelopes; params, including model output, are untrusted.
 */
export function mcpHandlers(gateway: ReturnType<typeof createMcpGateway>) {
  const call = z.strictObject({ name: z.string(), arguments: z.unknown() });
  return {
    'tools/list': async () => {
      const result = await gateway.listTools();
      return { tools: result.ok && Array.isArray(result.data) ? result.data : [] };
    },
    'tools/call': async (params: unknown) => {
      const request = call.safeParse(params);
      // Route malformed params through the same authentication, limits and audit.
      const result = await gateway.executeTool(
        request.success ? { toolName: request.data.name, arguments: request.data.arguments } : null
      );
      const payload = result.ok
        ? result.data
        : {
            code: result.error.code,
            correlationId: result.error.correlationId,
          };
      return { isError: !result.ok, content: [{ type: 'text' as const, text: JSON.stringify(payload) }] };
    },
  };
}
