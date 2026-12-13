import { FEATURE_FLAGS } from '../core/config';
import {
  ApplicationModuleEntry,
  DeliveryBacklogItem,
  DeliveryMeasurementAndCostPolicy,
  DeliveryPriority,
} from '../types/domain';
import { APPLICATION_MODULE_REGISTRY } from './moduleRegistry';

export const DELIVERY_MEASUREMENT_AND_COST_POLICY: DeliveryMeasurementAndCostPolicy = {
  measuredMetrics: [
    'Booking conversion rate',
    'Actual patient wait time (IST)',
    'Notification delivery rate (distinct from acceptance)',
    'Payment & refund reconciliation accuracy',
    'Structured error rate & dead-letter count',
  ],
  patientLevelMarketingWithoutConsentAllowed: false,
  reuseExistingInfrastructureFirst: true,
  freeTierScope: 'DEV_ONLY_WHERE_SUITABLE',
  ownerApprovalGates: [
    'Production provider spend & volume budgets',
    'Accountant-verified tax rules & medical/service claims',
    '60-minute appointment reminder vs. 30-minute baseline resolution',
    'Optional clinical modules & production rollout sign-off',
  ],
};

export const DELIVERY_BACKLOG: readonly DeliveryBacklogItem[] = [
  {
    id: 'BL-01',
    priority: 'P0',
    stage: '01_REPO_AND_BASELINE',
    stageOrder: 1,
    title: 'Actual Repository Connection, Baseline SHA & Legacy PATHLAB Protection',
    moduleIds: ['MOD-04', 'MOD-07'],
    dependsOnIds: [],
    featureFlagKey: null,
    ownerApprovalRequired: false,
    status: 'BLOCKED_MISSING_REPO',
    acceptanceCriteria: [
      'Locate actual FastAPI + PATHLAB rev 1.1 repository, record baseline Git SHA, and verify baseline test suite.',
      'Follow existing Alembic sequence using expand/backfill/validate/contract without destructive SQL or data loss.',
      'Confirm Vaishali Nagar legal entity, branch service availability, and unverified map link mapping.',
    ],
  },
  {
    id: 'BL-02',
    priority: 'P0',
    stage: '02_IDENTITY_AND_DATA',
    stageOrder: 2,
    title: 'Identity, 5-Role RBAC, Branch/Patient RLS & Immutable Audit Log',
    moduleIds: ['MOD-02', 'MOD-08'],
    dependsOnIds: ['BL-01'],
    featureFlagKey: null,
    ownerApprovalRequired: false,
    status: 'PROTOTYPE_CONTRACTS_READY',
    acceptanceCriteria: [
      'Enforce Super Admin, Admin, Staff, Doctor (with scoped Dietitian workspace), and Patient with branch membership checks on every operation.',
      'Enforce PostgreSQL Row-Level Security across branches and patient/family ownership with zero IDOR.',
      'Limit 2 active devices per user, 30-day inactivity timeout, scoped/audited Super Admin support, and zero PHI/secrets in logs.',
    ],
  },
  {
    id: 'BL-03',
    priority: 'P0',
    stage: '03_BOOKING_AND_PAYMENT',
    stageOrder: 3,
    title: 'Verified 30-Min Booking, Cashfree Checkout & Signed Webhook Inbox',
    moduleIds: ['MOD-01', 'MOD-05'],
    dependsOnIds: ['BL-02'],
    featureFlagKey: 'cashfreeCheckout',
    ownerApprovalRequired: true,
    status: 'GATED_FEATURE_FLAG',
    acceptanceCriteria: [
      'Enforce atomic PostgreSQL slot locking for floor(30/avg) capacity; expired holds never overbook on late payment.',
      'Support Cashfree 30%, 100%, and busy-slot advance using PG{YYMMDD}_{12 HEX} + legacy refs and verified HMAC webhook inbox.',
      'Reject Idempotency-Key body-hash mismatches (HTTP 409) and reconcile failed/abandoned attempts without duplicate charges.',
    ],
  },
  {
    id: 'BL-04',
    priority: 'P1',
    stage: 'PARALLEL_CATALOGUE_UI',
    stageOrder: 3,
    title: 'Public Mobile Storefront & Branch Catalogue UI (Parallel Against Contracts)',
    moduleIds: ['MOD-01'],
    dependsOnIds: [],
    featureFlagKey: null,
    ownerApprovalRequired: true,
    status: 'PROTOTYPE_CONTRACTS_READY',
    acceptanceCriteria: [
      'Serve Jhotwara & Vaishali Nagar public catalogue and pricing from commit-invalidated Redis cache (zero private health/finance caching).',
      'Withhold unverified photos, ratings, credentials, and map link association until formally verified by owner.',
      'Complete end-to-end booking handoff once BL-03 checkout/booking backend is connected.',
    ],
  },
  {
    id: 'BL-05',
    priority: 'P0',
    stage: '04_QUEUE_AND_RECOVERY',
    stageOrder: 4,
    title: 'Live Queue (T-01+), SSE Stream, 5h Refunds & Worker Crash Recovery',
    moduleIds: ['MOD-02', 'MOD-07'],
    dependsOnIds: ['BL-03'],
    featureFlagKey: 'sseLiveQueue',
    ownerApprovalRequired: false,
    status: 'GATED_FEATURE_FLAG',
    acceptanceCriteria: [
      'Generate monotonic non-reusable T-01+ tokens per practitioner/IST day and display actual waiting count with zero PHI on public boards.',
      'Stream live queue updates via SSE with Last-Event-ID reconnect and authorized snapshot.',
      'Enforce 5-hour refund cutoff, mutual exclusion on doctor unavailability under lock, Awaiting Payout Details for unverified cash, and SKIP LOCKED worker lease recovery.',
    ],
  },
  {
    id: 'BL-06',
    priority: 'P0',
    stage: '05_CLINICAL_AND_LAB',
    stageOrder: 5,
    title: 'Unified Lab Orders, Private Signed Reports & Dietitian Scope Guard',
    moduleIds: ['MOD-03', 'MOD-04'],
    dependsOnIds: ['BL-02', 'BL-05'],
    featureFlagKey: 'privatePdfDownloads',
    ownerApprovalRequired: false,
    status: 'GATED_FEATURE_FLAG',
    acceptanceCriteria: [
      'Reuse existing PATHLAB sample tracking and reporting for diagnostic orders separately from clinical appointments.',
      'Enforce scope-limited Dietitian prescribing restrictions and signed/audited clinical amendments independent of financial state.',
      'Store diagnostic reports and invoices outside public static directories; serve via per-request authorized short-TTL URLs.',
    ],
  },
  {
    id: 'BL-07',
    priority: 'P0',
    stage: '06_FINANCE_AND_CRM',
    stageOrder: 6,
    title: 'Staff Desk POS, Offline Authorized Cash & Separate Branded PDF Invoices',
    moduleIds: ['MOD-05', 'MOD-07'],
    dependsOnIds: ['BL-03', 'BL-06'],
    featureFlagKey: null,
    ownerApprovalRequired: true,
    status: 'BLOCKED_MISSING_REPO',
    acceptanceCriteria: [
      'Support manual booking, check-in, split payments, and offline staff cash logged with staff authorization and audit trail.',
      'Issue separate branded PDF invoices for Diagnostic Orders vs. Consultations with integer-paise immutable snapshots.',
      'Apply only accountant-approved service tax rules (never blanket GST) and reconcile corporate billing accounts.',
    ],
  },
  {
    id: 'BL-08',
    priority: 'P1',
    stage: '06_FINANCE_AND_CRM',
    stageOrder: 6,
    title: 'Consented CRM, Visit-Verified Feedback, Safe CSV & Branch Analytics',
    moduleIds: ['MOD-02', 'MOD-06'],
    dependsOnIds: ['BL-06', 'BL-07'],
    featureFlagKey: null,
    ownerApprovalRequired: true,
    status: 'PROTOTYPE_CONTRACTS_READY',
    acceptanceCriteria: [
      'Limit patient feedback to once per completed visit with privacy/abuse-only moderation (never positive-only filtering).',
      'Enforce explicit opt-in/opt-out for VIP/bulk announcements and both patient consent + clinician approval for >30-day recall.',
      'Export RFC-4180 formula-safe CSVs for authorized roles and measure conversion, wait time, delivery, reconciliation, and errors without unconsented patient marketing analytics.',
    ],
  },
  {
    id: 'BL-09',
    priority: 'P1',
    stage: '06_FINANCE_AND_CRM',
    stageOrder: 6,
    title: 'Approved Brevo Email/WhatsApp/SMS Notifications, Reminders & Delay Alerts',
    moduleIds: ['MOD-08'],
    dependsOnIds: ['BL-05', 'BL-08'],
    featureFlagKey: 'brevoNotifications',
    ownerApprovalRequired: true,
    status: 'GATED_FEATURE_FLAG',
    acceptanceCriteria: [
      'Dispatch notifications solely via durable outbox workers so provider timeouts never block core booking or payment state.',
      'Activate 60-minute reminder, 30-minute live-queue update, and delay alert threshold only after formal owner approval.',
      'Track provider acceptance distinctly from delivery confirmation with dead-letter recovery on repeated failure.',
    ],
  },
  {
    id: 'BL-10',
    priority: 'P2',
    stage: '07_FINAL_INTEGRATIONS',
    stageOrder: 7,
    title: 'Conversational WhatsApp & Voice Assistant (Authorized AI Tool Gateway)',
    moduleIds: ['MOD-08'],
    dependsOnIds: ['BL-05', 'BL-09'],
    featureFlagKey: 'aiToolGateway',
    ownerApprovalRequired: true,
    status: 'GATED_FEATURE_FLAG',
    acceptanceCriteria: [
      'Remain fail-closed disabled behind VITE_FF_AI_TOOL_GATEWAY until P0 reliability and owner approval are complete.',
      'Route all actions through shared FastAPI domain services via Authorized Tool Gateway with zero direct database access.',
      'Enforce non-diagnostic, non-prescriptive guardrails and exclude sensitive health details from free-tier AI requests.',
    ],
  },
  {
    id: 'BL-11',
    priority: 'P2',
    stage: '07_FINAL_INTEGRATIONS',
    stageOrder: 7,
    title: 'Optional Specialty Clinical Modules, Inventory & Lawful Staff Targets/HR',
    moduleIds: ['MOD-03', 'MOD-05', 'MOD-06'],
    dependsOnIds: ['BL-06', 'BL-07'],
    featureFlagKey: 'optionalClinicalModules',
    ownerApprovalRequired: true,
    status: 'GATED_FEATURE_FLAG',
    acceptanceCriteria: [
      'Remain disabled behind VITE_FF_OPTIONAL_CLINICAL_MODULES until clinical review and owner sign-off.',
      'Enforce non-negative inventory stock checks under PostgreSQL locks and attendance/shift branch isolation.',
      'Verify non-clinical loyalty, tips, and staff targets never incentivize unnecessary care or clinical referrals.',
    ],
  },
  {
    id: 'BL-12',
    priority: 'P0',
    stage: '08_RELEASE_GATE',
    stageOrder: 8,
    title: 'Seven-Scenario Reliability Audit (R1–R7), Restore Drill & Owner Rollout',
    moduleIds: ['MOD-01', 'MOD-02', 'MOD-03', 'MOD-04', 'MOD-05', 'MOD-06', 'MOD-07', 'MOD-08'],
    dependsOnIds: ['BL-01', 'BL-02', 'BL-03', 'BL-05', 'BL-06', 'BL-07'],
    featureFlagKey: null,
    ownerApprovalRequired: true,
    status: 'BLOCKED_MISSING_REPO',
    acceptanceCriteria: [
      'Pass live FastAPI/PostgreSQL concurrency, Cashfree webhook/refund, timeout, idempotency, and security abuse drills across R1–R7 with zero skipped required tests.',
      'Complete CI lint/type checks, SBOM & dependency security scan, database backup/restore drill, and rollback rehearsal.',
      'Obtain explicit owner approval on provider spend, tax rules, verified claims, reminder conflict, and production rollout.',
    ],
  },
];

const PRIORITY_RANK: Record<DeliveryPriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
};

export interface BacklogValidationResult {
  valid: boolean;
  issues: readonly string[];
}

export function validateDeliveryBacklog(
  backlog: readonly DeliveryBacklogItem[] = DELIVERY_BACKLOG,
  modules: readonly ApplicationModuleEntry[] = APPLICATION_MODULE_REGISTRY
): BacklogValidationResult {
  const issues: string[] = [];
  const byId = new Map(backlog.map((item) => [item.id, item]));

  for (const mod of modules) {
    const covered = backlog.some(
      (item) => item.moduleIds.includes(mod.id) && item.acceptanceCriteria.length > 0
    );
    if (!covered) {
      issues.push(`Module ${mod.id} is missing backlog coverage or acceptance criteria.`);
    }
  }

  for (const item of backlog) {
    if (item.acceptanceCriteria.length === 0) {
      issues.push(`${item.id} has empty acceptanceCriteria.`);
    }

    for (const depId of item.dependsOnIds) {
      const dep = byId.get(depId);
      if (!dep) {
        issues.push(`${item.id} depends on unknown backlog item ${depId}.`);
        continue;
      }
      if (PRIORITY_RANK[item.priority] < PRIORITY_RANK[dep.priority]) {
        issues.push(
          `${item.id} (${item.priority}) cannot depend on lower-priority ${dep.id} (${dep.priority}).`
        );
      }
    }

    if (item.priority === 'P2') {
      if (!item.featureFlagKey) {
        issues.push(`P2 item ${item.id} must be gated behind a featureFlagKey.`);
      } else if (FEATURE_FLAGS[item.featureFlagKey].enabled) {
        issues.push(`P2 item ${item.id} feature flag ${item.featureFlagKey} must fail closed.`);
      }
    }
  }

  // Cycle detection via DFS
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    const node = byId.get(id);
    if (node) {
      for (const depId of node.dependsOnIds) {
        if (hasCycle(depId)) return true;
      }
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };

  for (const item of backlog) {
    if (hasCycle(item.id)) {
      issues.push(`Circular dependency detected involving ${item.id}.`);
      break;
    }
  }

  return { valid: issues.length === 0, issues };
}
