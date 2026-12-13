import { AppStructuredError, createStructuredError } from './errors';
import { CircuitBreakerConfig, CircuitBreakerState } from '../modules/apiContracts';

/**
 * Stateful circuit breaker controller (R5) using configurable thresholds and cooldown.
 */
export class CircuitBreaker {
  private state: CircuitBreakerState;
  private consecutiveFailures = 0;
  private openedAtMs: number | null = null;
  private halfOpenProbesInFlight = 0;
  private halfOpenSuccesses = 0;

  constructor(
    private readonly config: Omit<CircuitBreakerConfig, 'currentState'>,
    private readonly nowFn: () => number = () => Date.now()
  ) {
    this.state = 'CLOSED';
  }

  getState(): CircuitBreakerState {
    if (this.state === 'OPEN' && this.openedAtMs !== null) {
      if (this.nowFn() - this.openedAtMs >= this.config.openCooldownMs) {
        this.state = 'HALF_OPEN';
        this.halfOpenProbesInFlight = 0;
        this.halfOpenSuccesses = 0;
      }
    }
    return this.state;
  }

  canAttempt(): boolean {
    const current = this.getState();
    if (current === 'CLOSED') {
      return true;
    }
    if (current === 'OPEN') {
      return false;
    }
    if (this.halfOpenProbesInFlight < this.config.halfOpenProbeCount) {
      this.halfOpenProbesInFlight += 1;
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    const current = this.getState();
    this.consecutiveFailures = 0;
    if (current === 'HALF_OPEN') {
      this.halfOpenProbesInFlight = Math.max(0, this.halfOpenProbesInFlight - 1);
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.config.halfOpenProbeCount) {
        this.state = 'CLOSED';
        this.openedAtMs = null;
        this.halfOpenSuccesses = 0;
      }
    } else {
      this.state = 'CLOSED';
      this.openedAtMs = null;
    }
  }

  recordFailure(): void {
    const current = this.getState();
    if (current === 'HALF_OPEN') {
      this.halfOpenProbesInFlight = Math.max(0, this.halfOpenProbesInFlight - 1);
      this.state = 'OPEN';
      this.openedAtMs = this.nowFn();
      this.halfOpenSuccesses = 0;
      return;
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.config.failureThreshold) {
      this.state = 'OPEN';
      this.openedAtMs = this.nowFn();
    }
  }
}

export function computeRetryBackoffMs(
  attemptNumber: number,
  baseDelayMs = 150,
  maxDelayMs = 4000,
  randomFn: () => number = Math.random
): number {
  const safeAttempt = Math.max(1, attemptNumber);
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** (safeAttempt - 1));
  return Math.floor(randomFn() * exponential);
}

export async function executeWithRetry<T>(params: {
  operation: () => Promise<{ ok: true; data: T } | { ok: false; error: AppStructuredError }>;
  isSafeOrIdempotent: boolean;
  maxAttempts: number;
  circuitBreaker?: CircuitBreaker;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
}): Promise<{ ok: true; data: T; attempts: number } | { ok: false; error: AppStructuredError; attempts: number }> {
  const maxAttempts = params.isSafeOrIdempotent ? Math.max(1, params.maxAttempts) : 1;
  const sleep =
    params.sleepFn ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let attempts = 0;
  let lastError: AppStructuredError | null = null;

  while (attempts < maxAttempts) {
    if (params.circuitBreaker && !params.circuitBreaker.canAttempt()) {
      return {
        ok: false,
        attempts,
        error: createStructuredError({
          code: 'CIRCUIT_BREAKER_OPEN',
          httpStatus: 503,
          safeMessage: 'Downstream provider circuit breaker is open; failing fast.',
          retryable: true,
        }),
      };
    }

    attempts += 1;
    const outcome = await params.operation();
    if (outcome.ok) {
      params.circuitBreaker?.recordSuccess();
      return { ok: true, data: outcome.data, attempts };
    }

    lastError = outcome.error;
    if (outcome.error.retryable) {
      params.circuitBreaker?.recordFailure();
    } else {
      // A definite application rejection (e.g. 409) proves the upstream is
      // reachable. Release a half-open probe without turning it into success.
      params.circuitBreaker?.recordSuccess();
    }

    if (!params.isSafeOrIdempotent || !outcome.error.retryable || attempts >= maxAttempts) {
      return { ok: false, error: outcome.error, attempts };
    }

    const delayMs = computeRetryBackoffMs(
      attempts,
      params.baseDelayMs ?? 150,
      params.maxDelayMs ?? 4000,
      params.randomFn
    );
    if (delayMs > 0) {
      await sleep(delayMs);
    }
  }

  return {
    ok: false,
    attempts,
    error:
      lastError ??
      createStructuredError({
        code: 'INTERNAL_ERROR',
        httpStatus: 500,
        safeMessage: 'Retry loop exited unexpectedly.',
        retryable: false,
      }),
  };
}

/**
 * Deterministic canonical JSON serialization for body-hash idempotency checks (R6).
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = sortedKeys.map(
    (key) => `${JSON.stringify(key)}:${canonicalJsonStringify(obj[key])}`
  );
  return `{${entries.join(',')}}`;
}

export function computeCanonicalPayloadDigest(payload: unknown): string {
  const canonical = canonicalJsonStringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    const code = canonical.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${canonical.length}`;
}

export type IdempotencyDecision<T> =
  | { outcome: 'EXECUTE_NEW'; payloadHash: string }
  | { outcome: 'REPLAY_CACHED'; payloadHash: string; cachedResponse: T }
  | { outcome: 'REJECT_IN_FLIGHT'; error: AppStructuredError }
  | { outcome: 'REJECT_BODY_MISMATCH'; error: AppStructuredError };

interface StoredIdempotencyRecord<T> {
  payloadHash: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  response?: T;
}

/**
 * Reusable idempotency store (R6): rejects payload hash mismatches and replays identical responses.
 */
export class IdempotencyStore<T = unknown> {
  private readonly records = new Map<string, StoredIdempotencyRecord<T>>();

  begin(params: {
    scopeKey: string;
    idempotencyKey: string;
    payload: unknown;
    correlationId: string;
  }): IdempotencyDecision<T> {
    const compositeKey = `${params.scopeKey}::${params.idempotencyKey.trim()}`;
    const payloadHash = computeCanonicalPayloadDigest(params.payload);
    const existing = this.records.get(compositeKey);

    if (!existing) {
      this.records.set(compositeKey, { payloadHash, status: 'IN_PROGRESS' });
      return { outcome: 'EXECUTE_NEW', payloadHash };
    }

    if (existing.payloadHash !== payloadHash) {
      return {
        outcome: 'REJECT_BODY_MISMATCH',
        error: createStructuredError({
          code: 'IDEMPOTENCY_BODY_MISMATCH',
          httpStatus: 409,
          safeMessage:
            'Idempotency-Key reused with a different request payload hash; rejected to protect against duplicate mutation corruption.',
          retryable: false,
          correlationId: params.correlationId,
          context: { scopeKey: params.scopeKey },
        }),
      };
    }

    if (existing.status === 'IN_PROGRESS') {
      return {
        outcome: 'REJECT_IN_FLIGHT',
        error: createStructuredError({
          code: 'CONFLICT_CAPACITY_EXHAUSTED',
          httpStatus: 409,
          safeMessage:
            'Duplicate request is already in flight for this Idempotency-Key.',
          retryable: true,
          correlationId: params.correlationId,
          context: { scopeKey: params.scopeKey },
        }),
      };
    }

    return {
      outcome: 'REPLAY_CACHED',
      payloadHash,
      cachedResponse: existing.response as T,
    };
  }

  complete(scopeKey: string, idempotencyKey: string, response: T): void {
    const compositeKey = `${scopeKey}::${idempotencyKey.trim()}`;
    const existing = this.records.get(compositeKey);
    if (existing) {
      this.records.set(compositeKey, {
        payloadHash: existing.payloadHash,
        status: 'COMPLETED',
        response,
      });
    }
  }

  abort(scopeKey: string, idempotencyKey: string): void {
    const compositeKey = `${scopeKey}::${idempotencyKey.trim()}`;
    const existing = this.records.get(compositeKey);
    if (existing?.status === 'IN_PROGRESS') {
      this.records.delete(compositeKey);
    }
  }
}
