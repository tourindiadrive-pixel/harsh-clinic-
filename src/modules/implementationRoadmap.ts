import { BranchId, UserRole } from '../types/domain';
import { isCashfreeStandardReference, isValidOrLegacyPaymentReference } from './sharedPolicies';

export interface VersionedBranchSettings {
  orgId: 'org-precure-healthcare';
  branchId: BranchId;
  version: number;
  reminderLeadMinutes: number;
  liveQueueUpdateMinutes: number | null;
  delayAlertThresholdMinutes: number;
  ownerApprovalRecorded: boolean;
  updatedAtUtc: string;
}

export function updateVersionedBranchSettings(params: {
  current: VersionedBranchSettings;
  actorRole: UserRole;
  expectedVersion: number;
  patch: Partial<
    Pick<
      VersionedBranchSettings,
      'reminderLeadMinutes' | 'liveQueueUpdateMinutes' | 'delayAlertThresholdMinutes' | 'ownerApprovalRecorded'
    >
  >;
  nowUtc: string;
}):
  | { ok: true; next: VersionedBranchSettings }
  | { ok: false; code: string; reason: string } {
  if (params.actorRole !== UserRole.SUPER_ADMIN && params.actorRole !== UserRole.ADMIN) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_SETTINGS_MUTATION',
      reason: 'Only Super Admin or Admin may update versioned branch settings.',
    };
  }
  if (params.expectedVersion !== params.current.version) {
    return {
      ok: false,
      code: 'SETTINGS_VERSION_CONFLICT',
      reason: `Expected version ${params.expectedVersion} does not match authoritative version ${params.current.version}.`,
    };
  }
  if (Number.isNaN(Date.parse(params.nowUtc))) {
    return { ok: false, code: 'INVALID_TIMESTAMP', reason: 'Invalid settings update timestamp.' };
  }

  return {
    ok: true,
    next: {
      ...params.current,
      ...params.patch,
      version: params.current.version + 1,
      updatedAtUtc: params.nowUtc,
    },
  };
}

export interface LegacyIdentityMapping {
  entityType: 'PATIENT' | 'APPOINTMENT' | 'DIAGNOSTIC_ORDER' | 'PAYMENT' | 'INVOICE';
  targetUuid: string;
  legacyPathlabId: string | null;
  paymentReference?: string;
}

export function validateLegacyIdentityMapping(mapping: LegacyIdentityMapping): {
  valid: boolean;
  preservesLegacyId: boolean;
  reason: string;
} {
  if (!mapping.targetUuid.trim()) {
    return { valid: false, preservesLegacyId: false, reason: 'targetUuid is required.' };
  }
  if (mapping.paymentReference !== undefined && !isValidOrLegacyPaymentReference(mapping.paymentReference)) {
    return {
      valid: false,
      preservesLegacyId: false,
      reason: 'paymentReference must match PG{YYMMDD}_{12 HEX} or legacy reference format.',
    };
  }
  const preservesLegacyId =
    mapping.legacyPathlabId !== null && mapping.legacyPathlabId.trim().length > 0;
  const usesPgStandard =
    mapping.paymentReference !== undefined && isCashfreeStandardReference(mapping.paymentReference);

  return {
    valid: true,
    preservesLegacyId,
    reason: usesPgStandard
      ? 'Mapped with PG{YYMMDD}_{12 HEX} reference and preserved legacy ID.'
      : 'Mapped cleanly with legacy PATHLAB reference compatibility.',
  };
}

export type RoadmapPhaseStatus =
  | 'PROTOTYPE_FOUNDATION_EXECUTED_PROD_BLOCKED'
  | 'PROTOTYPE_CONTRACTS_ONLY_BACKEND_NOT_STARTED'
  | 'DEFERRED_GATED_BACKEND_REQUIRED';

export interface ImplementationRoadmapPhase {
  phaseNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  id: string;
  title: string;
  dependsOnPhaseIds: readonly string[];
  backlogIds: readonly string[];
  existingPrototypeFiles: readonly string[];
  missingTargetModules: readonly string[];
  additiveMigrations: string;
  apiRequirements: string;
  prototypeWorkState: RoadmapPhaseStatus;
  realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO';
  supportedInCurrentSandbox: boolean;
  verificationGate: string;
  rollbackPlan: string;
}

export const IMPLEMENTATION_ROADMAP_PHASES: readonly ImplementationRoadmapPhase[] = [
  {
    phaseNumber: 1,
    id: 'PHASE-01',
    title: 'Target Repository Baseline, Branch Isolation & Scope Sign-Off',
    dependsOnPhaseIds: [],
    backlogIds: ['BL-01'],
    existingPrototypeFiles: [
      'docs/PRD_AND_ARCHITECTURE.md',
      'docs/EXECUTION_TRACKER.md',
      'docs/PROJECT_MEMORY.md',
      'src/modules/moduleRegistry.ts',
    ],
    missingTargetModules: [
      'PATHLAB rev 1.1 source repo & Git SHA',
      'Sanitized staging DB snapshot & isolated feature branch',
    ],
    additiveMigrations:
      'Audit existing PATHLAB schema & alembic_version; run dry-run sanitized migration rehearsal before edits.',
    apiRequirements: 'Map baseline FastAPI routers, legacy IDs, and provider callback URLs.',
    prototypeWorkState: 'PROTOTYPE_FOUNDATION_EXECUTED_PROD_BLOCKED',
    realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO',
    supportedInCurrentSandbox: false,
    verificationGate:
      'Recorded Git SHA, passing baseline tests, sanitized migration dry-run, and owner resolution of reminder/entity/service scope.',
    rollbackPlan: 'No schema mutations applied; discard isolated branch without touching baseline.',
  },
  {
    phaseNumber: 2,
    id: 'PHASE-02',
    title: 'Foundation: Additive Schema, Identity Mapping, Branch RBAC, Settings & Outbox',
    dependsOnPhaseIds: ['PHASE-01'],
    backlogIds: ['BL-01', 'BL-02'],
    existingPrototypeFiles: [
      'src/core/auth.ts',
      'src/core/config.ts',
      'src/core/database.ts',
      'src/core/errors.ts',
      'src/core/resilience.ts',
      'src/modules/sharedPolicies.ts',
      'src/modules/implementationRoadmap.ts',
      'src/workers/workerContracts.ts',
    ],
    missingTargetModules: [
      'alembic/versions/*_foundation_expand.py',
      'app/core/db.py & PostgreSQL RLS policies',
      'app/workers/outbox.py & webhook_inbox processor',
    ],
    additiveMigrations:
      'Expand/backfill/validate/contract: branches, branch_memberships, legacy_identity_mappings, versioned_branch_settings, immutable_audit_logs, outbox_events, webhook_inbox, idempotency_keys.',
    apiRequirements: 'API-01 (/api/v1/identity/session) + RBAC/branch membership middleware.',
    prototypeWorkState: 'PROTOTYPE_FOUNDATION_EXECUTED_PROD_BLOCKED',
    realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO',
    supportedInCurrentSandbox: true,
    verificationGate:
      'Prototype unit/security tests (25+ passing); target repo requires legacy PATHLAB regression + PostgreSQL RLS isolation suite.',
    rollbackPlan:
      'Feature flags off + Alembic downgrade limited to additive foundation tables without touching legacy PATHLAB tables.',
  },
  {
    phaseNumber: 3,
    id: 'PHASE-03',
    title: 'Login & Public Storefront (Google Auth, Branch Catalogue, OTP Label Only)',
    dependsOnPhaseIds: ['PHASE-02'],
    backlogIds: ['BL-04'],
    existingPrototypeFiles: [
      'src/layouts/WorkspaceLayout.tsx',
      'src/layouts/Sidebar.tsx',
      'src/layouts/TopBar.tsx',
      'src/screens/OverviewScreen.tsx',
    ],
    missingTargetModules: [
      'app/templates/storefront/* (responsive branch storefront)',
      'app/modules/identity/google_oauth.py (2-device & 30d inactivity)',
      'app/modules/catalogue/redis_cache.py',
    ],
    additiveMigrations:
      'Expand auth_sessions (max 2 active devices, 30d inactivity), branch_catalogue_items, and public_inquiries.',
    apiRequirements:
      'API-02 (GET /api/v1/branches/{branch_id}/catalogue) + Google login & inquiry endpoints; OTP kept label-only until Phase 8.',
    prototypeWorkState: 'PROTOTYPE_CONTRACTS_ONLY_BACKEND_NOT_STARTED',
    realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO',
    supportedInCurrentSandbox: false,
    verificationGate:
      'Session cap (2 devices) test, Redis commit-invalidation test, zero unverified claims/photos/map link published.',
    rollbackPlan:
      'Disable public storefront route flag and revert Redis catalogue cache keys cleanly.',
  },
  {
    phaseNumber: 4,
    id: 'PHASE-04',
    title: 'Patient Portal, Family Grants, Capacity Booking & Cashfree Checkout',
    dependsOnPhaseIds: ['PHASE-02', 'PHASE-03'],
    backlogIds: ['BL-03'],
    existingPrototypeFiles: [
      'src/api/apiClient.ts',
      'src/modules/apiContracts.ts',
      'src/modules/policyEngine.ts',
      'src/screens/OperationsScreen.tsx',
    ],
    missingTargetModules: [
      'app/modules/appointments/booking_service.py',
      'app/modules/payments/cashfree_service.py',
      'app/modules/identity/family_grants.py',
    ],
    additiveMigrations:
      'Expand family_access_grants, appointment_slot_holds (unique & check capacity), bookings, payment_attempts (PG{YYMMDD}_{12 HEX} + legacy refs).',
    apiRequirements:
      'API-03 (POST appointments), API-05 (POST cashfree/webhook-inbox), plus family-grant, QR check-in, and manual desk booking endpoints.',
    prototypeWorkState: 'PROTOTYPE_CONTRACTS_ONLY_BACKEND_NOT_STARTED',
    realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO',
    supportedInCurrentSandbox: false,
    verificationGate:
      'Real PostgreSQL multi-connection race tests, Cashfree signed webhook & abandoned-checkout reconciliation tests.',
    rollbackPlan:
      'Flip VITE_FF_CASHFREE_CHECKOUT=false to fail closed; reconcile pending holds asynchronously via worker.',
  },
  {
    phaseNumber: 5,
    id: 'PHASE-05',
    title: 'Queue & Recovery (SSE, Call Next, Reminders, 5h Refunds & Doctor Timer)',
    dependsOnPhaseIds: ['PHASE-04'],
    backlogIds: ['BL-05'],
    existingPrototypeFiles: [
      'src/modules/policyEngine.ts',
      'src/modules/safeguards.ts',
      'src/workers/workerContracts.ts',
    ],
    missingTargetModules: [
      'app/modules/queue/sse_stream.py',
      'app/modules/refunds/reconciliation_service.py',
      'app/workers/scheduler.py (5h doctor-unavailable timer & reminder leases)',
    ],
    additiveMigrations:
      'Expand queue_tokens (per-practitioner/IST-day non-reusable seq), queue_events, refund_requests, payout_details_pending.',
    apiRequirements:
      'API-06 (POST /api/v1/payments/refunds), API-07 (GET queue/stream SSE Last-Event-ID), Call Next & doctor-unavailable action routes.',
    prototypeWorkState: 'PROTOTYPE_CONTRACTS_ONLY_BACKEND_NOT_STARTED',
    realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO',
    supportedInCurrentSandbox: false,
    verificationGate:
      '5h boundary & partial refund tests, mutual exclusion under lock, zero PHI in public queue, worker lease crash-recovery drill.',
    rollbackPlan:
      'Disable SSE live queue & automated reminder jobs; fall back to manual staff queue polling without touching ledger rows.',
  },
  {
    phaseNumber: 6,
    id: 'PHASE-06',
    title: 'Clinical & Unified Lab (Doctor/Dietitian Workspace, Lab Flow & Private Reports)',
    dependsOnPhaseIds: ['PHASE-02', 'PHASE-05'],
    backlogIds: ['BL-06'],
    existingPrototypeFiles: [
      'src/core/security.ts',
      'src/modules/moduleRegistry.ts',
      'src/screens/OperationsScreen.tsx',
    ],
    missingTargetModules: [
      'app/modules/clinical/consultation_service.py & signed_amendments.py',
      'app/modules/laboratory/pathlab_bridge.py & outsourced_orders.py',
      'app/modules/integrations/storage_adapter.py',
    ],
    additiveMigrations:
      'Expand clinical_consultations, signed_clinical_amendments, diagnostic_orders (reusing PATHLAB), outsourced_lab_orders, private_document_objects.',
    apiRequirements:
      'API-04 (POST diagnostic-orders), Dietitian scoped consultation routes, private signed PDF report downloads (outside static dir).',
    prototypeWorkState: 'PROTOTYPE_CONTRACTS_ONLY_BACKEND_NOT_STARTED',
    realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO',
    supportedInCurrentSandbox: false,
    verificationGate:
      'IDOR cross-patient download rejection, Dietitian prescribing guardrail checks, independent clinical/financial state integrity.',
    rollbackPlan:
      'Disable VITE_FF_PRIVATE_PDF_DOWNLOADS and keep legacy PATHLAB reporting workflow authoritative.',
  },
  {
    phaseNumber: 7,
    id: 'PHASE-07',
    title: 'Finance, CRM & POS (Separate Invoices, Split Tender, Cash Register & CSV)',
    dependsOnPhaseIds: ['PHASE-04', 'PHASE-06'],
    backlogIds: ['BL-07', 'BL-08', 'BL-11'],
    existingPrototypeFiles: [
      'src/core/errors.ts',
      'src/modules/sharedPolicies.ts',
      'src/modules/policyEngine.ts',
    ],
    missingTargetModules: [
      'app/modules/billing/invoice_pdf.py (Diagnostic vs Consultation)',
      'app/modules/staff/pos_cash_register.py & settlement.py',
      'app/modules/crm/campaigns_feedback_csv.py',
    ],
    additiveMigrations:
      'Expand invoices (separate consultation/diagnostic series), split_payment_tenders, cash_register_shifts, crm_consents, visit_feedback.',
    apiRequirements:
      'Split tender POS, settlement, authorized formula-safe CSV exports, completed-visit feedback, gated optional modules.',
    prototypeWorkState: 'DEFERRED_GATED_BACKEND_REQUIRED',
    realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO',
    supportedInCurrentSandbox: false,
    verificationGate:
      'Accountant-approved tax verification, invoice separation check, 1-feedback-per-completed-visit test, formula-injection CSV test.',
    rollbackPlan:
      'Keep VITE_FF_OPTIONAL_CLINICAL_MODULES=false and disable CRM bulk campaigns while preserving immutable POS/invoice ledger.',
  },
  {
    phaseNumber: 8,
    id: 'PHASE-08',
    title: 'External Integrations (Meta/WhatsApp, SMS, AI Tools, Voice & Google Links)',
    dependsOnPhaseIds: ['PHASE-05', 'PHASE-07'],
    backlogIds: ['BL-09', 'BL-10'],
    existingPrototypeFiles: [
      'src/core/config.ts',
      'src/core/resilience.ts',
      'src/modules/apiContracts.ts',
    ],
    missingTargetModules: [
      'app/modules/integrations/brevo_adapter.py & meta_whatsapp.py',
      'app/modules/agents/authorized_tool_gateway.py & voice_adapter.py',
    ],
    additiveMigrations:
      'Expand provider_webhook_callbacks, notification_delivery_receipts, ai_tool_audit_log.',
    apiRequirements:
      'API-08 (POST /api/v1/agents/tools/{tool_name}), OTP final activation, verified Meta/SMS & Google link verification; zero PHI to unapproved providers.',
    prototypeWorkState: 'DEFERRED_GATED_BACKEND_REQUIRED',
    realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO',
    supportedInCurrentSandbox: false,
    verificationGate:
      'AI gateway zero-DB-access & non-prescriptive guard test, provider timeout isolation test, owner approval of reminder timings & privacy terms.',
    rollbackPlan:
      'Set VITE_FF_BREVO_NOTIFICATIONS=false and VITE_FF_AI_TOOL_GATEWAY=false immediately; core booking/POS unaffected.',
  },
  {
    phaseNumber: 9,
    id: 'PHASE-09',
    title: 'Release Gate (7-Scenario Audit, Restore Drill, Load/Security & Rollout)',
    dependsOnPhaseIds: ['PHASE-01', 'PHASE-02', 'PHASE-03', 'PHASE-04', 'PHASE-05', 'PHASE-06', 'PHASE-07', 'PHASE-08'],
    backlogIds: ['BL-12'],
    existingPrototypeFiles: [
      'docs/SEVEN_SCENARIO_AUDIT.md',
      'docs/DELIVERY_BACKLOG.md',
      'docs/IMPLEMENTATION_ROADMAP.md',
      'src/screens/ContractScreen.tsx',
      'tests/unit/engineeringSafeguards.test.ts',
      'tests/security/securityInvariants.test.ts',
    ],
    missingTargetModules: [
      '.github/workflows/ci_release_gate.yml (SBOM, pinned actions, Alembic check)',
      'Production PostgreSQL backup/restore drill & monitoring dashboards',
    ],
    additiveMigrations:
      'Finalize contract-phase Alembic cleanups only after expand/backfill validation & rollback rehearsal succeed.',
    apiRequirements: 'Full REST/SSE production smoke tests, SLO telemetry verification, and staged rollout flags.',
    prototypeWorkState: 'PROTOTYPE_FOUNDATION_EXECUTED_PROD_BLOCKED',
    realBackendState: 'NOT_STARTED_MISSING_TARGET_REPO',
    supportedInCurrentSandbox: false,
    verificationGate:
      'All R1–R7 scenarios pass in live staging, zero critical/high defects, zero skipped required tests, restore drill + owner rollout approval.',
    rollbackPlan:
      'Revert Render deployment to previous pinned release tag, toggle fail-closed rollout flags, execute tested DB rollback plan.',
  },
];

export function validateImplementationRoadmap(
  phases: readonly ImplementationRoadmapPhase[] = IMPLEMENTATION_ROADMAP_PHASES
): { valid: boolean; issues: readonly string[] } {
  const issues: string[] = [];
  const seenIds = new Set<string>();

  for (let idx = 0; idx < phases.length; idx += 1) {
    const phase = phases[idx];
    if (phase.phaseNumber !== idx + 1) {
      issues.push(`${phase.id} has unexpected phaseNumber ${phase.phaseNumber}.`);
    }
    if (seenIds.has(phase.id)) {
      issues.push(`Duplicate phase id ${phase.id}.`);
    }
    seenIds.add(phase.id);

    for (const dep of phase.dependsOnPhaseIds) {
      if (!seenIds.has(dep)) {
        issues.push(`${phase.id} depends on ${dep}, which is not an earlier defined phase.`);
      }
    }

    if (
      phase.existingPrototypeFiles.length === 0 ||
      phase.missingTargetModules.length === 0 ||
      !phase.additiveMigrations.trim() ||
      !phase.apiRequirements.trim() ||
      !phase.verificationGate.trim() ||
      !phase.rollbackPlan.trim()
    ) {
      issues.push(`${phase.id} is missing required roadmap mapping or verification/rollback fields.`);
    }

    if (phase.realBackendState !== 'NOT_STARTED_MISSING_TARGET_REPO') {
      issues.push(`${phase.id} falsely marks realBackendState without a backend repo.`);
    }
  }

  return { valid: issues.length === 0, issues };
}
