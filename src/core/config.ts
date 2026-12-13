export type AppEnvironment = 'development' | 'staging' | 'production';

export type FeatureFlagKey =
  | 'cashfreeCheckout'
  | 'brevoNotifications'
  | 'sseLiveQueue'
  | 'privatePdfDownloads'
  | 'aiToolGateway'
  | 'optionalClinicalModules';

export type FeatureFlagReason =
  | 'ENABLED'
  | 'UNCONFIGURED_BACKEND_FAIL_CLOSED'
  | 'UNCONFIGURED_PROVIDER_FAIL_CLOSED'
  | 'PENDING_OWNER_APPROVAL'
  | 'GATED_CLINICAL_REVIEW';

export interface FeatureFlagDecision {
  key: FeatureFlagKey;
  label: string;
  enabled: boolean;
  reason: FeatureFlagReason;
  envVarName: string;
}

export interface ClientRuntimeConfig {
  appEnv: AppEnvironment;
  fastApiBaseUrl: string | null;
  backendConfigured: boolean;
  businessTimezone: 'Asia/Kolkata';
  currencyCode: 'INR';
  httpConnectTimeoutMs: number;
  httpReadTimeoutMs: number;
  validationIssues: readonly string[];
}

export interface ServerEnvRequirement {
  key: string;
  layer: 'database' | 'cache' | 'payments' | 'notifications' | 'storage' | 'http';
  requiredInTargetProd: boolean;
  browserExposed: false;
  description: string;
}

export const TARGET_SERVER_ENV_CONTRACT: readonly ServerEnvRequirement[] = [
  {
    key: 'DATABASE_URL',
    layer: 'database',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'Authoritative PostgreSQL / Supabase connection string (SQLAlchemy + Alembic).',
  },
  {
    key: 'REDIS_URL',
    layer: 'cache',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'Redis connection for public catalogue cache and short-lived coordination.',
  },
  {
    key: 'CASHFREE_CLIENT_ID',
    layer: 'payments',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'Server-side Cashfree merchant client ID (separate per dev/staging/prod).',
  },
  {
    key: 'CASHFREE_CLIENT_SECRET',
    layer: 'payments',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'Server-side Cashfree secret key for checkout creation & refunds.',
  },
  {
    key: 'CASHFREE_WEBHOOK_SECRET',
    layer: 'payments',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'HMAC verification secret for FastAPI verified webhook inbox.',
  },
  {
    key: 'BREVO_API_KEY',
    layer: 'notifications',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'Server-side Brevo API key used exclusively by durable outbox worker.',
  },
  {
    key: 'PRIVATE_STORAGE_BUCKET',
    layer: 'storage',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'Private object storage bucket outside public static directory for reports & PDFs.',
  },
  {
    key: 'SIGNED_URL_TTL_SECONDS',
    layer: 'storage',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'Short-lived TTL for per-request authorized private document downloads.',
  },
  {
    key: 'HTTP_CONNECT_TIMEOUT_MS',
    layer: 'http',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'Bounded connect timeout for outbound provider HTTP calls (3000 ms default).',
  },
  {
    key: 'HTTP_READ_TIMEOUT_MS',
    layer: 'http',
    requiredInTargetProd: true,
    browserExposed: false,
    description: 'Bounded read timeout for outbound provider HTTP calls (8000 ms default).',
  },
];

function getSafeMetaEnv(): Record<string, unknown> {
  try {
    return import.meta.env ?? {};
  } catch {
    return {};
  }
}

function parseAppEnv(raw: unknown): { value: AppEnvironment; issue: string | null } {
  if (raw === undefined || raw === '') {
    return { value: 'development', issue: null };
  }
  if (raw === 'development' || raw === 'staging' || raw === 'production') {
    return { value: raw, issue: null };
  }
  return {
    value: 'development',
    issue: 'Invalid VITE_APP_ENV; backend disabled.',
  };
}

function parseFastApiUrl(raw: unknown): { url: string | null; issue: string | null } {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return {
      url: null,
      issue: 'VITE_FASTAPI_BASE_URL is unconfigured; backend-dependent actions fail closed.',
    };
  }
  if (raw === '/local-api') return { url: raw, issue: null };
  const trimmed = raw.trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return { url: null, issue: 'The API base cannot include credentials, query or fragment.' };
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        url: null,
        issue: 'VITE_FASTAPI_BASE_URL must use http or https protocol; failing closed.',
      };
    }
    return { url: trimmed, issue: null };
  } catch {
    return {
      url: null,
      issue: 'VITE_FASTAPI_BASE_URL is not a valid URL; failing closed.',
    };
  }
}

export function validateClientRuntimeConfig(
  rawEnv: Record<string, unknown> = getSafeMetaEnv()
): ClientRuntimeConfig {
  const issues: string[] = [];

  const envCheck = parseAppEnv(rawEnv.VITE_APP_ENV);
  if (envCheck.issue) issues.push(envCheck.issue);

  const urlCheck = parseFastApiUrl(rawEnv.VITE_FASTAPI_BASE_URL);
  if (urlCheck.issue) issues.push(urlCheck.issue);
  if (envCheck.value !== 'development' && urlCheck.url && !urlCheck.url.startsWith('https://')) {
    issues.push('Staging and production cannot use an insecure or local API.');
  }

  for (const key of Object.keys(rawEnv)) {
    if (
      key.startsWith('VITE_') &&
      /(SECRET|PASSWORD|PRIVATE_KEY|API_KEY|WEBHOOK_SECRET|DATABASE_URL)/i.test(key)
    ) {
      issues.push(`Forbidden browser-exposed secret pattern detected in ${key}.`);
    }
  }

  return {
    appEnv: envCheck.value,
    fastApiBaseUrl: issues.length ? null : urlCheck.url,
    backendConfigured: issues.length === 0 && urlCheck.url !== null,
    businessTimezone: 'Asia/Kolkata',
    currencyCode: 'INR',
    httpConnectTimeoutMs: 3000,
    httpReadTimeoutMs: 8000,
    validationIssues: issues,
  };
}

function parseStrictTrueFlag(raw: unknown): boolean {
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'true';
}

export function evaluateFeatureFlags(
  config: ClientRuntimeConfig = CLIENT_RUNTIME_CONFIG,
  rawEnv: Record<string, unknown> = getSafeMetaEnv()
): Record<FeatureFlagKey, FeatureFlagDecision> {
  // A local integration run is never authorization to enable external providers.
  const backendReady = config.backendConfigured && config.fastApiBaseUrl !== '/local-api';

  const evaluate = (
    key: FeatureFlagKey,
    label: string,
    envVarName: string,
    unconfiguredReason: FeatureFlagReason
  ): FeatureFlagDecision => {
    if (!backendReady) {
      return {
        key,
        label,
        enabled: false,
        reason: 'UNCONFIGURED_BACKEND_FAIL_CLOSED',
        envVarName,
      };
    }
    if (key === 'aiToolGateway' || parseStrictTrueFlag(rawEnv[envVarName])) {
      return { key, label, enabled: false, reason: 'PENDING_OWNER_APPROVAL', envVarName };
    }
    // Public build variables express requests, not server or owner approval.
    return { key, label, enabled: false, reason: unconfiguredReason, envVarName };
  };

  return {
    cashfreeCheckout: evaluate(
      'cashfreeCheckout',
      'Cashfree Online Checkout & Webhooks',
      'VITE_FF_CASHFREE_CHECKOUT',
      'UNCONFIGURED_PROVIDER_FAIL_CLOSED'
    ),
    brevoNotifications: evaluate(
      'brevoNotifications',
      'Brevo Email / WhatsApp / SMS Reminders',
      'VITE_FF_BREVO_NOTIFICATIONS',
      'PENDING_OWNER_APPROVAL'
    ),
    sseLiveQueue: evaluate(
      'sseLiveQueue',
      'SSE Live Queue Updates (Last-Event-ID)',
      'VITE_FF_SSE_LIVE_QUEUE',
      'UNCONFIGURED_PROVIDER_FAIL_CLOSED'
    ),
    privatePdfDownloads: evaluate(
      'privatePdfDownloads',
      'Signed Private PDF Reports & Invoices',
      'VITE_FF_PRIVATE_PDF_DOWNLOADS',
      'UNCONFIGURED_PROVIDER_FAIL_CLOSED'
    ),
    aiToolGateway: evaluate(
      'aiToolGateway',
      'Authorized AI Tool Gateway (Non-Clinical)',
      'VITE_FF_AI_TOOL_GATEWAY',
      'UNCONFIGURED_PROVIDER_FAIL_CLOSED'
    ),
    optionalClinicalModules: evaluate(
      'optionalClinicalModules',
      'Optional Clinical Modules',
      'VITE_FF_OPTIONAL_CLINICAL_MODULES',
      'GATED_CLINICAL_REVIEW'
    ),
  };
}

export const CLIENT_RUNTIME_CONFIG: ClientRuntimeConfig = validateClientRuntimeConfig();
export const FEATURE_FLAGS = evaluateFeatureFlags(CLIENT_RUNTIME_CONFIG);
