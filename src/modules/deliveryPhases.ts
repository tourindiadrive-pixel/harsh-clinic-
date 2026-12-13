import { FeatureFlagKey, FEATURE_FLAGS } from '../core/config';

export interface SeparatelyApprovedModule {
  id: string;
  name: 'Inventory' | 'Payroll' | 'Insurance' | 'Pharmacy' | 'Specialty Clinical Modules';
  requiresSeparateApproval: true;
  ownerApproved: false;
  activatedInProduction: false;
  blocker: string;
}

export const SEPARATELY_APPROVED_OPTIONAL_MODULES: readonly SeparatelyApprovedModule[] = [
  {
    id: 'OPT-01',
    name: 'Inventory',
    requiresSeparateApproval: true,
    ownerApproved: false,
    activatedInProduction: false,
    blocker: 'Requires separate owner approval and non-negative PostgreSQL stock constraints before production.',
  },
  {
    id: 'OPT-02',
    name: 'Payroll',
    requiresSeparateApproval: true,
    ownerApproved: false,
    activatedInProduction: false,
    blocker: 'Excluded from P0 core; requires separate owner scope and compliance approval.',
  },
  {
    id: 'OPT-03',
    name: 'Insurance',
    requiresSeparateApproval: true,
    ownerApproved: false,
    activatedInProduction: false,
    blocker: 'Requires separate owner, insurer/TPA integration, and billing compliance approval.',
  },
  {
    id: 'OPT-04',
    name: 'Pharmacy',
    requiresSeparateApproval: true,
    ownerApproved: false,
    activatedInProduction: false,
    blocker: 'Requires separate regulatory licensing review and owner authorization.',
  },
  {
    id: 'OPT-05',
    name: 'Specialty Clinical Modules',
    requiresSeparateApproval: true,
    ownerApproved: false,
    activatedInProduction: false,
    blocker: 'Gated behind optionalClinicalModules feature flag until clinical review and owner approval.',
  },
];

export interface DeliveryPhaseConfig {
  phaseCode: '01' | '02' | '03' | '04' | '05' | '06' | '07' | '08';
  id: string;
  title: string;
  dependsOnPhaseIds: readonly string[];
  deliverables: readonly string[];
  acceptanceTests: readonly string[];
  exitGate: string;
  parallelUiContractTrackAllowed: boolean;
  featureFlagGates: readonly FeatureFlagKey[];
  verifiedImplementationComplete: false;
  exitGatePassed: false;
  productionMergeAuthorized: false;
  blockers: readonly string[];
}

export const EIGHT_PHASE_WORKFLOW: readonly DeliveryPhaseConfig[] = [
  {
    phaseCode: '01',
    id: 'DP-01',
    title: '01 Foundation',
    dependsOnPhaseIds: [],
    deliverables: [
      'Target repository baseline SHA & legacy PATHLAB inventory',
      'Two-branch model (Jhotwara & Vaishali Nagar) & RBAC/RLS architecture',
      'Additive Alembic migrations, domain policies, PG/legacy identifiers & durable outbox/inbox',
    ],
    acceptanceTests: [
      'Unit/security tests for policies, PG{YYMMDD}_{12 HEX} + legacy refs, and scrubbed errors',
      'Legacy PATHLAB regression suite passes with zero data loss',
      'PostgreSQL RLS isolation & sanitized migration rehearsal pass in staging',
    ],
    exitGate: 'legacy regression + RLS + migration rehearsal',
    parallelUiContractTrackAllowed: true,
    featureFlagGates: [],
    verifiedImplementationComplete: false,
    exitGatePassed: false,
    productionMergeAuthorized: false,
    blockers: [
      'Missing existing PATHLAB rev 1.1 source repository, Git SHA, and staging database.',
      'Vaishali Nagar legal entity and branch service availability unconfirmed.',
    ],
  },
  {
    phaseCode: '02',
    id: 'DP-02',
    title: '02 Login',
    dependsOnPhaseIds: ['DP-01'],
    deliverables: [
      'Google sign-in & patient registration',
      '5-role routing & branch membership enforcement',
      'Session rules (2 active devices max, 30-day inactivity), OTP placeholder label only & responsive storefront shell',
    ],
    acceptanceTests: [
      'Parallel UI contract test for role navigation & branch scope gating',
      'Identity/session E2E verifying 2-device eviction, 30-day expiry, and OTP kept label-only',
    ],
    exitGate: 'identity/session E2E',
    parallelUiContractTrackAllowed: true,
    featureFlagGates: [],
    verifiedImplementationComplete: false,
    exitGatePassed: false,
    productionMergeAuthorized: false,
    blockers: [
      'FastAPI session/OAuth backend & Redis catalogue cache unprovisioned.',
      'Public photos, credentials, ratings, and Google map link association unverified.',
    ],
  },
  {
    phaseCode: '03',
    id: 'DP-03',
    title: '03 Patient & booking',
    dependsOnPhaseIds: ['DP-02'],
    deliverables: [
      'Patient family access grants & branch service catalogue',
      'QR check-in, 30-min availability capacity (floor(30/avg)) & manual desk booking',
      'Cashfree online checkout (30%/100%/busy-slot) & signed webhook reconciliation',
    ],
    acceptanceTests: [
      'Parallel UI tests for Operations view, capacity table, and fail-closed apiClient guards',
      'Concurrent PostgreSQL slot lock tests & Cashfree failed/abandoned payment recovery tests',
    ],
    exitGate: 'concurrent slots and payment reconciliation',
    parallelUiContractTrackAllowed: true,
    featureFlagGates: ['cashfreeCheckout'],
    verifiedImplementationComplete: false,
    exitGatePassed: false,
    productionMergeAuthorized: false,
    blockers: [
      'Live Cashfree merchant keys, webhook secret, and multi-connection PostgreSQL concurrency environment unavailable.',
    ],
  },
  {
    phaseCode: '04',
    id: 'DP-04',
    title: '04 Queue & recovery',
    dependsOnPhaseIds: ['DP-03'],
    deliverables: [
      'Live queue tokens (T-01+ per practitioner/IST day) via SSE (Last-Event-ID) & Call Next workflow',
      'Reminder/delay jobs (pending owner timing sign-off)',
      'Patient 5-hour cancellation/partial refund & unavailable-doctor mutual-exclusion timer',
    ],
    acceptanceTests: [
      'Unit verification of 5h cutoff, mutual exclusion, Awaiting Payout Details, and queue privacy',
      'Worker crash/lease recovery, 5-hour doctor timer, and live queue race tests',
    ],
    exitGate: 'crash, timer and race tests',
    parallelUiContractTrackAllowed: true,
    featureFlagGates: ['sseLiveQueue', 'brevoNotifications'],
    verifiedImplementationComplete: false,
    exitGatePassed: false,
    productionMergeAuthorized: false,
    blockers: [
      'SSE stream endpoint and Render worker runtime unavailable in sandbox.',
      'Owner approval pending on 60m reminder vs 30m baseline & delay alert threshold.',
    ],
  },
  {
    phaseCode: '05',
    id: 'DP-05',
    title: '05 Clinical & lab',
    dependsOnPhaseIds: ['DP-04'],
    deliverables: [
      'Doctor & scope-limited Dietitian practitioner workspace + signed amendments',
      'Prescriptions bounded by verified credentials',
      'Unified diagnostic orders reusing PATHLAB sample/report flow & private signed PDF storage',
    ],
    acceptanceTests: [
      'Private PDF IDOR rejection, Dietitian prescribing guardrail & clinical/financial separation tests',
      'Authorized clinician access & full PATHLAB regression suite',
    ],
    exitGate: 'clinical authorization and lab regression',
    parallelUiContractTrackAllowed: true,
    featureFlagGates: ['privatePdfDownloads', 'optionalClinicalModules'],
    verifiedImplementationComplete: false,
    exitGatePassed: false,
    productionMergeAuthorized: false,
    blockers: [
      'Private object storage bucket and legacy PATHLAB laboratory engine unavailable.',
      'Practitioner clinical credentials & optional clinical modules pending review.',
    ],
  },
  {
    phaseCode: '06',
    id: 'DP-06',
    title: '06 Finance & extensions',
    dependsOnPhaseIds: ['DP-05'],
    deliverables: [
      'Staff POS, split tender, cash register & branch settlement',
      'Separate Consultation vs. Diagnostic branded PDF invoices with verified taxes',
      'Consented CRM, VIP campaigns, formula-safe CSV, completed-visit reviews & attendance (optional inventory/payroll/insurance/pharmacy/specialty separately approved)',
    ],
    acceptanceTests: [
      'Integer-paise arithmetic, CSV formula neutralization, feedback/consent gate tests',
      'Immutable financial ledger, tax verification & marketing consent audit tests',
    ],
    exitGate: 'ledger and consent tests',
    parallelUiContractTrackAllowed: true,
    featureFlagGates: ['optionalClinicalModules'],
    verifiedImplementationComplete: false,
    exitGatePassed: false,
    productionMergeAuthorized: false,
    blockers: [
      'Accountant approval required for service-specific tax basis points (no blanket GST).',
      'Optional inventory, payroll, insurance, pharmacy, and specialty modules require separate owner approval.',
    ],
  },
  {
    phaseCode: '07',
    id: 'DP-07',
    title: '07 Final integrations',
    dependsOnPhaseIds: ['DP-06'],
    deliverables: [
      'Two-way WhatsApp messaging & live OTP activation (replacing placeholder)',
      'Voice assistant & AI/MCP Authorized Tool Gateway (zero direct DB access, non-clinical)',
      'Verified Google links & signed external provider callbacks',
    ],
    acceptanceTests: [
      'Fail-closed flag checks, rate limiting, SSRF/HMAC webhook & zero-PHI AI tests',
      'Approved provider terms/cost audit, live sandbox callbacks & delivery confirmation evidence',
    ],
    exitGate: 'approved providers, sandbox and delivery evidence',
    parallelUiContractTrackAllowed: true,
    featureFlagGates: ['brevoNotifications', 'aiToolGateway'],
    verifiedImplementationComplete: false,
    exitGatePassed: false,
    productionMergeAuthorized: false,
    blockers: [
      'Meta/Brevo/SMS accounts, AI voice gateway terms, and Google map link verification pending.',
    ],
  },
  {
    phaseCode: '08',
    id: 'DP-08',
    title: '08 Release',
    dependsOnPhaseIds: ['DP-07'],
    deliverables: [
      'Verified fixes for all seven reliability scenarios (R1–R7)',
      'Full regression, security/penetration & load test suites',
      'PostgreSQL backup/restore drill, rollback rehearsal & owner rollout sign-off',
    ],
    acceptanceTests: [
      'All R1–R7 unit & security prototype safeguards passing with zero skipped tests',
      'Live staging R1–R7 audit, load/security suite & backup/restore drill evidence',
    ],
    exitGate: 'approved release decision',
    parallelUiContractTrackAllowed: false,
    featureFlagGates: [
      'cashfreeCheckout',
      'brevoNotifications',
      'sseLiveQueue',
      'privatePdfDownloads',
      'aiToolGateway',
      'optionalClinicalModules',
    ],
    verifiedImplementationComplete: false,
    exitGatePassed: false,
    productionMergeAuthorized: false,
    blockers: [
      'No target repository, live PostgreSQL/Redis/Render staging, CI SBOM scan, or owner release sign-off.',
    ],
  },
];

export function evaluatePhaseExitGate(params: {
  phase: DeliveryPhaseConfig;
  predecessorExitGatesPassed: boolean;
  actualImplementationVerified: boolean;
  exitGateTestsPassed: boolean;
  ownerAuthorizedMerge?: boolean;
}): {
  canMarkComplete: boolean;
  canMergeToProduction: boolean;
  blockingReasons: readonly string[];
} {
  const blockingReasons: string[] = [];

  if (!params.predecessorExitGatesPassed) {
    blockingReasons.push('Sequential predecessor phase exit gate is not yet passed.');
  }
  if (!params.actualImplementationVerified) {
    blockingReasons.push('Actual backend/UI implementation not verified (docs alone cannot complete a phase).');
  }
  if (!params.exitGateTestsPassed) {
    blockingReasons.push(`Required exit gate (${params.phase.exitGate}) has not passed.`);
  }
  if (params.phase.blockers.length > 0 && !params.actualImplementationVerified) {
    blockingReasons.push(...params.phase.blockers);
  }

  const canMarkComplete =
    params.predecessorExitGatesPassed &&
    params.actualImplementationVerified &&
    params.exitGateTestsPassed;

  const canMergeToProduction = canMarkComplete && Boolean(params.ownerAuthorizedMerge);

  return {
    canMarkComplete,
    canMergeToProduction,
    blockingReasons,
  };
}

export function canRunIndependentUiWork(phase: DeliveryPhaseConfig): {
  uiContractWorkAllowed: boolean;
  unfinishedProductionFeaturesActive: boolean;
} {
  const anyFlagActive = phase.featureFlagGates.some((flagKey) => FEATURE_FLAGS[flagKey].enabled);
  return {
    uiContractWorkAllowed: phase.parallelUiContractTrackAllowed,
    unfinishedProductionFeaturesActive: anyFlagActive,
  };
}

export function validateEightPhaseWorkflow(
  phases: readonly DeliveryPhaseConfig[] = EIGHT_PHASE_WORKFLOW
): { valid: boolean; issues: readonly string[] } {
  const issues: string[] = [];
  if (phases.length !== 8) {
    issues.push(`Expected 8 delivery phases, found ${phases.length}.`);
  }

  for (let i = 0; i < phases.length; i += 1) {
    const phase = phases[i];
    const expectedCode = String(i + 1).padStart(2, '0');
    if (phase.phaseCode !== expectedCode) {
      issues.push(`${phase.id} has phaseCode ${phase.phaseCode}, expected ${expectedCode}.`);
    }

    if (i === 0 && phase.dependsOnPhaseIds.length !== 0) {
      issues.push(`${phase.id} must have no predecessor dependency.`);
    }
    if (i > 0) {
      const prevId = phases[i - 1].id;
      if (phase.dependsOnPhaseIds.length !== 1 || phase.dependsOnPhaseIds[0] !== prevId) {
        issues.push(`${phase.id} must sequentially depend on ${prevId}.`);
      }
    }

    if (
      phase.deliverables.length === 0 ||
      phase.acceptanceTests.length === 0 ||
      !phase.exitGate.trim() ||
      phase.blockers.length === 0
    ) {
      issues.push(`${phase.id} is missing deliverables, acceptance tests, exit gate, or blockers.`);
    }

    if (phase.verifiedImplementationComplete || phase.exitGatePassed || phase.productionMergeAuthorized) {
      issues.push(`${phase.id} must not be marked complete or merge-authorized in unverified sandbox.`);
    }

    for (const flagKey of phase.featureFlagGates) {
      if (FEATURE_FLAGS[flagKey].enabled) {
        issues.push(`${phase.id} feature flag ${flagKey} must remain disabled (fail closed).`);
      }
    }
  }

  for (const opt of SEPARATELY_APPROVED_OPTIONAL_MODULES) {
    if (opt.ownerApproved || opt.activatedInProduction) {
      issues.push(`Optional module ${opt.name} must remain unapproved/inactive until separately authorized.`);
    }
  }

  return { valid: issues.length === 0, issues };
}
