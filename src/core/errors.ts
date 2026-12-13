export type StructuredErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN_BRANCH_SCOPE'
  | 'FEATURE_DISABLED_FAIL_CLOSED'
  | 'BACKEND_NOT_CONFIGURED'
  | 'PROVIDER_TIMEOUT'
  | 'CIRCUIT_BREAKER_OPEN'
  | 'CONFLICT_STALE_VERSION'
  | 'CONFLICT_CAPACITY_EXHAUSTED'
  | 'IDEMPOTENCY_BODY_MISMATCH'
  | 'RATE_LIMITED'
  | 'WEBHOOK_SIGNATURE_INVALID'
  | 'INTERNAL_ERROR';

export interface AppStructuredError {
  code: StructuredErrorCode;
  httpStatus: number;
  correlationId: string;
  retryable: boolean;
  safeMessage: string;
  scrubbedContext?: Record<string, string | number | boolean>;
}

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|authorization|cookie|api[-_]?key|phone|mobile|email|aadhaar|pan|patient[-_]?name|clinical|diagnosis|prescription|notes|address)/i;

const CSV_FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

export function createCorrelationId(prefix = 'corr'): string {
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function scrubSensitiveFields(
  input: Record<string, unknown>
): Record<string, string | number | boolean> {
  const cleaned: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      cleaned[key] = '[REDACTED]';
      continue;
    }
    if (typeof value === 'string') {
      cleaned[key] = value.length > 160 ? `${value.slice(0, 157)}...` : value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      cleaned[key] = value;
    } else if (value !== null && value !== undefined) {
      cleaned[key] = '[OMITTED_OBJECT]';
    }
  }
  return cleaned;
}

export function createStructuredError(params: {
  code: StructuredErrorCode;
  httpStatus: number;
  safeMessage: string;
  retryable: boolean;
  correlationId?: string;
  context?: Record<string, unknown>;
}): AppStructuredError {
  return {
    code: params.code,
    httpStatus: params.httpStatus,
    correlationId: params.correlationId ?? createCorrelationId(),
    retryable: params.retryable,
    safeMessage: params.safeMessage,
    scrubbedContext: params.context ? scrubSensitiveFields(params.context) : undefined,
  };
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and quotes RFC-4180 cells.
 */
export function sanitizeCsvCell(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) {
    return '""';
  }
  let text = String(raw);
  if (CSV_FORMULA_PREFIX_REGEX.test(text)) {
    text = `'${text}`;
  }
  const escaped = text.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildSafeCsv(
  headers: readonly string[],
  rows: readonly (readonly (string | number | boolean | null | undefined)[])[]
): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

export type SafeLogLevel = 'info' | 'warn' | 'error';

export interface SafeLogEntry {
  timestampUtc: string;
  level: SafeLogLevel;
  event: string;
  correlationId: string;
  scrubbedContext: Record<string, string | number | boolean>;
}

/**
 * Scrubbed structured logger (R4/R7): strips PHI, credentials, tokens, and contact fields.
 */
export function createSafeLogEntry(params: {
  level: SafeLogLevel;
  event: string;
  correlationId?: string;
  context?: Record<string, unknown>;
}): SafeLogEntry {
  return {
    timestampUtc: new Date().toISOString(),
    level: params.level,
    event: params.event,
    correlationId: params.correlationId ?? createCorrelationId('log'),
    scrubbedContext: params.context ? scrubSensitiveFields(params.context) : {},
  };
}

export function safeLog(params: {
  level: SafeLogLevel;
  event: string;
  correlationId?: string;
  context?: Record<string, unknown>;
  emitConsole?: boolean;
}): SafeLogEntry {
  const entry = createSafeLogEntry(params);
  if (params.emitConsole !== false && typeof console !== 'undefined') {
    const method =
      entry.level === 'error' ? console.error : entry.level === 'warn' ? console.warn : console.info;
    method(JSON.stringify(entry));
  }
  return entry;
}

export function registerGlobalErrorHandlers(
  onCaptured?: (error: AppStructuredError) => void
): () => void {
  if (typeof globalThis.addEventListener !== 'function') {
    return () => {};
  }

  const handleError = (event: ErrorEvent) => {
    const structured = createStructuredError({
      code: 'INTERNAL_ERROR',
      httpStatus: 500,
      safeMessage: 'Unhandled UI runtime error captured safely.',
      retryable: true,
      context: { errorType: event.error?.name ?? 'ErrorEvent' },
    });
    safeLog({
      level: 'error',
      event: 'unhandled_window_error',
      correlationId: structured.correlationId,
      context: structured.scrubbedContext,
    });
    onCaptured?.(structured);
  };

  const handleRejection = (event: PromiseRejectionEvent) => {
    const reasonName =
      event.reason instanceof Error ? event.reason.name : typeof event.reason;
    const structured = createStructuredError({
      code: 'INTERNAL_ERROR',
      httpStatus: 500,
      safeMessage: 'Unhandled asynchronous rejection captured safely.',
      retryable: true,
      context: { reasonType: reasonName },
    });
    safeLog({
      level: 'error',
      event: 'unhandled_promise_rejection',
      correlationId: structured.correlationId,
      context: structured.scrubbedContext,
    });
    onCaptured?.(structured);
  };

  globalThis.addEventListener('error', handleError);
  globalThis.addEventListener('unhandledrejection', handleRejection);

  return () => {
    globalThis.removeEventListener('error', handleError);
    globalThis.removeEventListener('unhandledrejection', handleRejection);
  };
}

