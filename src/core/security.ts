import { canMutateBranchScope } from './auth';
import { AppStructuredError, createStructuredError } from './errors';
import { PRIVATE_DOCUMENT_POLICY } from '../modules/apiContracts';
import { BranchId, UserRole } from '../types/domain';

const PRIVATE_OR_LOOPBACK_HOST_REGEX =
  /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|::1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+)$/i;

export function validateExternalUrl(
  rawUrl: string,
  options: { allowHttp?: boolean; allowedHosts?: readonly string[] } = {}
): { valid: boolean; normalizedUrl: string | null; reason: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    const allowedProtocols = options.allowHttp ? ['https:', 'http:'] : ['https:'];
    if (!allowedProtocols.includes(parsed.protocol)) {
      return {
        valid: false,
        normalizedUrl: null,
        reason: `Blocked unsafe URL scheme "${parsed.protocol}".`,
      };
    }
    if (PRIVATE_OR_LOOPBACK_HOST_REGEX.test(parsed.hostname)) {
      return {
        valid: false,
        normalizedUrl: null,
        reason: 'Blocked private, loopback, or metadata IP address (SSRF guard).',
      };
    }
    if (
      options.allowedHosts &&
      options.allowedHosts.length > 0 &&
      !options.allowedHosts.includes(parsed.hostname)
    ) {
      return {
        valid: false,
        normalizedUrl: null,
        reason: `Host "${parsed.hostname}" is not in the configured allowlist.`,
      };
    }
    return { valid: true, normalizedUrl: parsed.toString(), reason: 'URL allowed.' };
  } catch {
    return { valid: false, normalizedUrl: null, reason: 'Malformed URL.' };
  }
}

export function validateCorsOrigin(
  requestOrigin: string | null | undefined,
  allowedOrigins: readonly string[]
): { allowed: boolean; headerOrigin: string | null; reason: string } {
  if (!requestOrigin || requestOrigin.trim() === '*') {
    return {
      allowed: false,
      headerOrigin: null,
      reason: 'Wildcard (*) or empty CORS origin forbidden on authenticated endpoints.',
    };
  }
  const normalized = requestOrigin.trim().replace(/\/+$/, '');
  if (!allowedOrigins.includes(normalized)) {
    return {
      allowed: false,
      headerOrigin: null,
      reason: 'Origin not present in explicit CORS allowlist.',
    };
  }
  return { allowed: true, headerOrigin: normalized, reason: 'Origin verified.' };
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifies Cashfree webhook HMAC-SHA256 signature (`timestamp + rawBody`, base64)
 * and rejects stale webhook replays outside maxSkewSeconds (default 300s).
 */
export async function verifyCashfreeWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string;
  timestampHeader: string;
  webhookSecret: string;
  nowMs?: number;
  maxSkewSeconds?: number;
}): Promise<{ verified: boolean; code: string; reason: string }> {
  if (
    !params.rawBody ||
    !params.signatureHeader.trim() ||
    !params.timestampHeader.trim() ||
    !params.webhookSecret.trim()
  ) {
    return {
      verified: false,
      code: 'WEBHOOK_HEADERS_OR_SECRET_MISSING',
      reason: 'Signed webhook requires rawBody, signature, timestamp, and configured server secret.',
    };
  }

  const tsNum = Number(params.timestampHeader);
  // Legacy simulator fixtures also use seconds. The HTTP adapter accepts only milliseconds.
  if (!/^(?:[1-9]\d{9}|[1-9]\d{12})$/.test(params.timestampHeader)) {
    return {
      verified: false,
      code: 'WEBHOOK_TIMESTAMP_INVALID',
      reason: 'Invalid webhook timestamp header.',
    };
  }

  const tsMs = params.timestampHeader.length === 13 ? tsNum : tsNum * 1000;
  const nowMs = params.nowMs ?? Date.now();
  const maxSkewMs = (params.maxSkewSeconds ?? 300) * 1000;
  if (
    !Number.isSafeInteger(nowMs) || !Number.isFinite(maxSkewMs) ||
    maxSkewMs < 0 || maxSkewMs > 300000 || Math.abs(nowMs - tsMs) > maxSkewMs
  ) {
    return {
      verified: false,
      code: 'WEBHOOK_TIMESTAMP_EXPIRED',
      reason: 'Webhook timestamp outside replay tolerance window.',
    };
  }

  const encoder = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(params.webhookSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signatureBytes = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${params.timestampHeader}${params.rawBody}`)
  );
  const expectedBase64 = btoa(String.fromCharCode(...new Uint8Array(signatureBytes)));

  if (!timingSafeEqualStrings(expectedBase64, params.signatureHeader)) {
    return {
      verified: false,
      code: 'WEBHOOK_SIGNATURE_MISMATCH',
      reason: 'Cashfree webhook HMAC-SHA256 signature mismatch.',
    };
  }

  return { verified: true, code: 'WEBHOOK_SIGNATURE_VERIFIED', reason: 'Signature valid.' };
}

/**
 * Sliding-window rate limiter for auth, OTP, booking, and abuse protection (R7).
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly maxKeys = Number.POSITIVE_INFINITY
  ) {}

  consume(key: string, nowMs: number = Date.now()): {
    allowed: boolean;
    remaining: number;
    error?: AppStructuredError;
  } {
    const cutoff = nowMs - this.windowMs;
    // Bound memory for long-running hosts without evicting active limits.
    if (this.hits.size >= this.maxKeys && !this.hits.has(key)) {
      for (const [id, timestamps] of this.hits) {
        if (timestamps[timestamps.length - 1] <= cutoff) this.hits.delete(id);
      }
      if (this.hits.size >= this.maxKeys) return { allowed: false, remaining: 0 };
    }
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      return {
        allowed: false,
        remaining: 0,
        error: createStructuredError({
          code: 'RATE_LIMITED',
          httpStatus: 429,
          safeMessage: 'Too many requests in current rate-limit window.',
          retryable: true,
        }),
      };
    }
    recent.push(nowMs);
    this.hits.set(key, recent);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - recent.length),
    };
  }
}

/**
 * Guards private diagnostic reports & invoice PDFs against IDOR and expired links (R7).
 */
export function evaluatePrivateDocumentDownload(params: {
  actorRole: UserRole;
  actorUserId: string;
  actorBranchId?: BranchId;
  documentBranchId: BranchId;
  documentOwnerPatientId: string;
  authorizedFamilyPatientIds?: readonly string[];
  tokenIssuedAtUtc: string;
  nowUtc: string;
  storedInsidePublicStatic: boolean;
}): { allowed: boolean; code: string; reason: string } {
  if (params.storedInsidePublicStatic) {
    return {
      allowed: false,
      code: 'PUBLIC_STATIC_STORAGE_FORBIDDEN',
      reason: 'Private medical reports and invoices must never be stored in public static directories.',
    };
  }

  const issuedMs = Date.parse(params.tokenIssuedAtUtc);
  const nowMs = Date.parse(params.nowUtc);
  if (Number.isNaN(issuedMs) || Number.isNaN(nowMs)) {
    return { allowed: false, code: 'INVALID_DOWNLOAD_TIMESTAMP', reason: 'Invalid token timestamps.' };
  }
  const ageSeconds = (nowMs - issuedMs) / 1000;
  if (ageSeconds < 0 || ageSeconds > PRIVATE_DOCUMENT_POLICY.signedUrlTtlSeconds) {
    return {
      allowed: false,
      code: 'SIGNED_URL_EXPIRED',
      reason: `Signed URL expired (max TTL ${PRIVATE_DOCUMENT_POLICY.signedUrlTtlSeconds}s).`,
    };
  }

  if (
    !canMutateBranchScope({
      actorRole: params.actorRole,
      targetBranchId: params.documentBranchId,
      assignedBranchId: params.actorBranchId,
    })
  ) {
    return {
      allowed: false,
      code: 'FORBIDDEN_BRANCH_SCOPE',
      reason: 'Actor is not authorized for the document branch.',
    };
  }

  if (params.actorRole === UserRole.PATIENT) {
    const family = params.authorizedFamilyPatientIds ?? [];
    const ownsRecord =
      params.actorUserId === params.documentOwnerPatientId ||
      family.includes(params.documentOwnerPatientId);
    if (!ownsRecord) {
      return {
        allowed: false,
        code: 'IDOR_PATIENT_ISOLATION_VIOLATION',
        reason: 'Patients may only download reports for self or authorized family members.',
      };
    }
  }

  return { allowed: true, code: 'PRIVATE_DOWNLOAD_AUTHORIZED', reason: 'Download authorized.' };
}

const SECRET_LEAK_PATTERNS: readonly { name: string; regex: RegExp }[] = [
  { name: 'AWS_ACCESS_KEY', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GOOGLE_API_KEY', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'GITHUB_TOKEN', regex: /\bghp_[0-9A-Za-z]{36}\b/ },
  { name: 'PRIVATE_KEY_BLOCK', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'BROWSER_SECRET_PREFIX', regex: /\bVITE_[A-Z0-9_]*(SECRET|PASSWORD|PRIVATE_KEY|WEBHOOK_SECRET|DATABASE_URL)\b/ },
];

export function scanTextForForbiddenSecrets(content: string): string[] {
  const findings: string[] = [];
  for (const pattern of SECRET_LEAK_PATTERNS) {
    if (pattern.regex.test(content)) {
      findings.push(pattern.name);
    }
  }
  return findings;
}
