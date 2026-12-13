import { BranchId, PaymentAllocationMode, UserRole } from '../types/domain';

export type ApiChannel = 'PUBLIC_WEB' | 'STAFF_PORTAL' | 'VOICE' | 'WHATSAPP' | 'AI_TOOL_GATEWAY';

export interface ApiRequestContext {
  orgId: 'org-precure-healthcare';
  branchId: BranchId;
  assignedBranchId?: BranchId;
  channel: ApiChannel;
  actorRole: UserRole;
  idempotencyKey?: string;
}

export interface FastApiEndpointContract {
  id: string;
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  serviceModule:
    | 'identity'
    | 'catalogue'
    | 'appointments'
    | 'laboratory'
    | 'payments'
    | 'queue'
    | 'agents';
  sharedAcrossChannels: readonly ApiChannel[];
  allowedRoles: readonly UserRole[];
  branchMembershipChecked: true;
  cachePolicy: 'REDIS_PUBLIC_CATALOGUE_COMMIT_INVALIDATED' | 'NO_PUBLIC_CACHE';
  summary: string;
}

export interface CreateAppointmentCommand {
  serviceId?: string;
  holdId?: string;
  context: ApiRequestContext;
  patientId: string;
  practitionerId: string;
  slotStartIso: string;
  durationMinutes: 30;
  paymentMode: PaymentAllocationMode;
  rebookingAfter30DaysConsent: boolean;
  daysSinceLastVisit?: number;
  clinicianApprovedAppropriate?: boolean;
}

export interface CreateDiagnosticOrderCommand {
  holdId?: string;
  context: ApiRequestContext;
  patientId: string;
  labResourceId: string;
  panelCodes: readonly string[];
  collectionWindowIso: string;
  durationMinutes: 30;
  paymentMode: PaymentAllocationMode;
  corporateBillingAccount?: string | null;
}

export interface HttpTimeoutAndRetryPolicy {
  connectTimeoutMs: number;
  readTimeoutMs: number;
  retryOnlySafeIdempotentMethods: true;
  maxAttemptsForSafeCalls: number;
  jitterStrategy: 'FULL_JITTER_EXPONENTIAL';
  holdDbTransactionAcrossHttp: false;
  reconcileUnknownOutcomesAsynchronously: true;
}

export type CircuitBreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerConfig {
  providerName: 'CASHFREE' | 'BREVO' | 'FASTAPI_EDGE';
  failureThreshold: number;
  openCooldownMs: number;
  halfOpenProbeCount: number;
  currentState: CircuitBreakerState;
}

export interface PrivateDocumentAccessPolicy {
  generatedServerSideOnly: true;
  templatesEscaped: true;
  remoteAssetFetchEnabledByDefault: false;
  storedOutsidePublicStaticDir: true;
  signedUrlTtlSeconds: number;
  authorizationCheckedOnEveryDownload: true;
  publicCachingAllowed: false;
}

export interface ProposedSloTargets {
  readP95MsTarget: 500;
  mutationP95MsExcludingCheckoutTarget: 1000;
  monthlyAvailabilityTargetPct: 99.9;
  rpoHoursTarget: 24;
  rtoHoursTarget: 4;
  measuredInProduction: false;
  claimStatusNote: string;
}

export const DEFAULT_PROVIDER_HTTP_POLICY: HttpTimeoutAndRetryPolicy = {
  connectTimeoutMs: 3000,
  readTimeoutMs: 8000,
  retryOnlySafeIdempotentMethods: true,
  maxAttemptsForSafeCalls: 3,
  jitterStrategy: 'FULL_JITTER_EXPONENTIAL',
  holdDbTransactionAcrossHttp: false,
  reconcileUnknownOutcomesAsynchronously: true,
};

export const CIRCUIT_BREAKER_DEFAULTS: readonly CircuitBreakerConfig[] = [
  {
    providerName: 'CASHFREE',
    failureThreshold: 5,
    openCooldownMs: 30_000,
    halfOpenProbeCount: 2,
    currentState: 'CLOSED',
  },
  {
    providerName: 'BREVO',
    failureThreshold: 5,
    openCooldownMs: 30_000,
    halfOpenProbeCount: 2,
    currentState: 'CLOSED',
  },
  {
    providerName: 'FASTAPI_EDGE',
    failureThreshold: 3,
    openCooldownMs: 15_000,
    halfOpenProbeCount: 1,
    currentState: 'CLOSED',
  },
];

export const PRIVATE_DOCUMENT_POLICY: PrivateDocumentAccessPolicy = {
  generatedServerSideOnly: true,
  templatesEscaped: true,
  remoteAssetFetchEnabledByDefault: false,
  storedOutsidePublicStaticDir: true,
  signedUrlTtlSeconds: 120,
  authorizationCheckedOnEveryDownload: true,
  publicCachingAllowed: false,
};

export const PROPOSED_SLO_TARGETS: ProposedSloTargets = {
  readP95MsTarget: 500,
  mutationP95MsExcludingCheckoutTarget: 1000,
  monthlyAvailabilityTargetPct: 99.9,
  rpoHoursTarget: 24,
  rtoHoursTarget: 4,
  measuredInProduction: false,
  claimStatusNote: 'Proposed validation targets only; no availability or latency claims until measured in production.',
};

export const FASTAPI_ENDPOINT_CONTRACTS: readonly FastApiEndpointContract[] = [
  {
    id: 'API-01',
    method: 'POST',
    path: '/api/v1/identity/session',
    serviceModule: 'identity',
    sharedAcrossChannels: ['PUBLIC_WEB', 'STAFF_PORTAL'],
    allowedRoles: [
      UserRole.SUPER_ADMIN,
      UserRole.ADMIN,
      UserRole.STAFF,
      UserRole.DOCTOR,
      UserRole.PATIENT,
    ],
    branchMembershipChecked: true,
    cachePolicy: 'NO_PUBLIC_CACHE',
    summary: 'Issues session enforcing 2-active-device cap, 30-day inactivity, and branch memberships.',
  },
  {
    id: 'API-02',
    method: 'GET',
    path: '/api/v1/branches/{branch_id}/catalogue',
    serviceModule: 'catalogue',
    sharedAcrossChannels: ['PUBLIC_WEB', 'STAFF_PORTAL', 'VOICE', 'WHATSAPP', 'AI_TOOL_GATEWAY'],
    allowedRoles: [
      UserRole.SUPER_ADMIN,
      UserRole.ADMIN,
      UserRole.STAFF,
      UserRole.DOCTOR,
      UserRole.PATIENT,
    ],
    branchMembershipChecked: true,
    cachePolicy: 'REDIS_PUBLIC_CATALOGUE_COMMIT_INVALIDATED',
    summary: 'Serves branch-specific public services & prices from Redis cache invalidated on DB commit.',
  },
  {
    id: 'API-03',
    method: 'POST',
    path: '/api/v1/branches/{branch_id}/appointments',
    serviceModule: 'appointments',
    sharedAcrossChannels: ['PUBLIC_WEB', 'STAFF_PORTAL', 'VOICE', 'WHATSAPP', 'AI_TOOL_GATEWAY'],
    allowedRoles: [UserRole.PATIENT, UserRole.STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    branchMembershipChecked: true,
    cachePolicy: 'NO_PUBLIC_CACHE',
    summary: 'Atomic PostgreSQL 30-min slot reservation + transactional outbox confirmation intent.',
  },
  {
    id: 'API-04',
    method: 'POST',
    path: '/api/v1/branches/{branch_id}/diagnostic-orders',
    serviceModule: 'laboratory',
    sharedAcrossChannels: ['PUBLIC_WEB', 'STAFF_PORTAL', 'AI_TOOL_GATEWAY'],
    allowedRoles: [UserRole.PATIENT, UserRole.STAFF, UserRole.DOCTOR, UserRole.ADMIN],
    branchMembershipChecked: true,
    cachePolicy: 'NO_PUBLIC_CACHE',
    summary: 'Creates lab diagnostic order reusing PATHLAB workflows; separate from appointments.',
  },
  {
    id: 'API-05',
    method: 'POST',
    path: '/api/v1/payments/cashfree/webhook-inbox',
    serviceModule: 'payments',
    sharedAcrossChannels: ['PUBLIC_WEB', 'STAFF_PORTAL'],
    allowedRoles: [UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.STAFF, UserRole.PATIENT],
    branchMembershipChecked: true,
    cachePolicy: 'NO_PUBLIC_CACHE',
    summary: 'Verifies Cashfree webhook signature, writes webhook_inbox in PostgreSQL, emits separate invoice PDF job.',
  },
  {
    id: 'API-06',
    method: 'POST',
    path: '/api/v1/payments/refunds',
    serviceModule: 'payments',
    sharedAcrossChannels: ['PUBLIC_WEB', 'STAFF_PORTAL'],
    allowedRoles: [UserRole.PATIENT, UserRole.STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    branchMembershipChecked: true,
    cachePolicy: 'NO_PUBLIC_CACHE',
    summary: 'Enforces 5-hour refund eligibility rule and queues audited Cashfree/cash reversal.',
  },
  {
    id: 'API-07',
    method: 'GET',
    path: '/api/v1/branches/{branch_id}/queue/stream',
    serviceModule: 'queue',
    sharedAcrossChannels: ['PUBLIC_WEB', 'STAFF_PORTAL'],
    allowedRoles: [UserRole.PATIENT, UserRole.STAFF, UserRole.DOCTOR, UserRole.ADMIN],
    branchMembershipChecked: true,
    cachePolicy: 'NO_PUBLIC_CACHE',
    summary: 'SSE live queue updates supporting Last-Event-ID reconnect and authorized snapshot.',
  },
  {
    id: 'API-08',
    method: 'POST',
    path: '/api/v1/agents/tools/{tool_name}',
    serviceModule: 'agents',
    sharedAcrossChannels: ['VOICE', 'WHATSAPP', 'AI_TOOL_GATEWAY'],
    allowedRoles: [UserRole.PATIENT, UserRole.STAFF, UserRole.DOCTOR, UserRole.ADMIN],
    branchMembershipChecked: true,
    cachePolicy: 'NO_PUBLIC_CACHE',
    summary: 'Authorized Tool Gateway delegating to FastAPI services; zero direct DB access, zero diagnosis/Rx.',
  },
];

export function getEndpointContract(endpointId: string): FastApiEndpointContract | undefined {
  return FASTAPI_ENDPOINT_CONTRACTS.find((ep) => ep.id === endpointId);
}

