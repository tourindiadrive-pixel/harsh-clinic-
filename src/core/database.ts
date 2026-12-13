export interface DatabaseMigrationContract {
  engine: 'PostgreSQL / Supabase';
  migrationTool: 'Alembic (alembic/versions/)';
  migrationLifecycle: readonly ['expand', 'backfill', 'validate', 'contract'];
  namingRule: 'Follow existing PATHLAB sequence; no destructive migrations without approval';
  rowLevelSecurityRequired: true;
  redisNeverSoleBookingLock: true;
  privateReportsOutsidePublicStatic: true;
  auditLogImmutable: true;
}

export interface ArchitectureLayerSpec {
  id: string;
  layerName: string;
  targetStack: string;
  targetRepoPath: string;
  strictBoundaryRule: string;
  aiStudioPrototypeState: string;
}

export interface TargetStackComponent {
  id: string;
  component: string;
  role: string;
  deploymentTarget: string;
  invariant: string;
}

export const DATABASE_MIGRATION_CONTRACT: DatabaseMigrationContract = {
  engine: 'PostgreSQL / Supabase',
  migrationTool: 'Alembic (alembic/versions/)',
  migrationLifecycle: ['expand', 'backfill', 'validate', 'contract'],
  namingRule: 'Follow existing PATHLAB sequence; no destructive migrations without approval',
  rowLevelSecurityRequired: true,
  redisNeverSoleBookingLock: true,
  privateReportsOutsidePublicStatic: true,
  auditLogImmutable: true,
};

export const TARGET_STACK_COMPONENTS: readonly TargetStackComponent[] = [
  {
    id: 'STK-01',
    component: 'Baseline HTML/CSS/JS (Prototype: React + TS)',
    role: 'Client presentation & interactive workflows',
    deploymentTarget: 'Render Static / Web Edge',
    invariant: 'Logical UI modules only; never holds authoritative locks, pricing, or secrets.',
  },
  {
    id: 'STK-02',
    component: 'FastAPI Modular Monolith',
    role: 'Shared REST + SSE API & domain services',
    deploymentTarget: 'Render Web Service',
    invariant: 'Single business-logic source shared across Public, Staff, Voice, and WhatsApp.',
  },
  {
    id: 'STK-03',
    component: 'PostgreSQL / Supabase + Alembic',
    role: 'Authoritative relational store & schema migrations',
    deploymentTarget: 'Managed PostgreSQL with automated backups',
    invariant: 'Authoritative for all bookings, orders, payments, outbox, and webhook inbox.',
  },
  {
    id: 'STK-04',
    component: 'Redis',
    role: 'Public catalogue cache & short-lived coordination',
    deploymentTarget: 'Managed Redis',
    invariant: 'Invalidated after DB commit; never sole booking lock; never caches health/finance PII.',
  },
  {
    id: 'STK-05',
    component: 'Durable Background Worker',
    role: 'Outbox dispatch & Cashfree webhook processing',
    deploymentTarget: 'Render Worker Service',
    invariant: 'Claims jobs via leases + PostgreSQL SKIP LOCKED with retries and dead-letter queue.',
  },
  {
    id: 'STK-06',
    component: 'Cashfree & Brevo & Private Object Storage',
    role: 'Payments, Email/WhatsApp/SMS, encrypted reports/PDFs',
    deploymentTarget: 'External Managed Providers (TLS + Env-Separated Keys)',
    invariant: 'Verified webhook inbox for Cashfree; private reports stored outside public static dir.',
  },
  {
    id: 'STK-07',
    component: 'GitHub Actions',
    role: 'CI tests, Alembic checks, and gated Render deployment',
    deploymentTarget: 'CI/CD Pipeline',
    invariant: 'Separate dev/staging/prod credentials; 7-scenario reliability audit gates release.',
  },
];

export const ARCHITECTURE_LAYERS: readonly ArchitectureLayerSpec[] = [
  {
    id: 'FRONTEND',
    layerName: '1. Frontend Layouts, Screens & Shared UI',
    targetStack: 'HTML/CSS/JS (AI Studio Runtime: React 19 + TS + Tailwind v4)',
    targetRepoPath: 'app/templates/ + app/static/ (Runtime: src/layouts/, src/screens/, src/components/shared/)',
    strictBoundaryRule: 'Consumes typed FastAPI REST + SSE contracts via src/api/; zero direct DB or secrets.',
    aiStudioPrototypeState: 'Active in AI Studio sandbox with synthetic fixtures only.',
  },
  {
    id: 'API_CLIENT_AND_SERVICES',
    layerName: '2. API Client & Shared Domain Services',
    targetStack: 'Python FastAPI Modular Monolith (app/main.py + app/modules/*)',
    targetRepoPath: 'app/modules/* (Runtime: src/api/apiClient.ts + src/modules/)',
    strictBoundaryRule: 'Shared booking/payment policies imported once; never duplicated across channels.',
    aiStudioPrototypeState: 'Contracts & shared policies active; FastAPI backend unconfigured in sandbox.',
  },
  {
    id: 'AUTHENTICATION',
    layerName: '3. Authentication, RBAC & Audit',
    targetStack: 'FastAPI Auth + PostgreSQL Sessions + Immutable Audit Log',
    targetRepoPath: 'app/core/ (Runtime: src/core/auth.ts, src/core/errors.ts)',
    strictBoundaryRule: '5 roles, branch membership checks, 2 active devices, 30-day inactivity.',
    aiStudioPrototypeState: 'Contract & role-scope guard active in src/core/auth.ts.',
  },
  {
    id: 'DATABASE_MIGRATIONS',
    layerName: '4. Database Access & Alembic Migrations',
    targetStack: 'PostgreSQL / Supabase + SQLAlchemy + Alembic',
    targetRepoPath: 'app/core/db + alembic/versions/ (Runtime: src/core/database.ts)',
    strictBoundaryRule: 'Expand/backfill/validate/contract migrations following existing sequence; RLS enforced.',
    aiStudioPrototypeState: 'Contract-defined; must never be replaced with Firebase or Node/SQLite.',
  },
  {
    id: 'PAYMENTS_AND_BILLING',
    layerName: '5. Payments, Refunds & Separate Invoicing',
    targetStack: 'Cashfree Adapter + Verified Webhook Inbox + Private Storage',
    targetRepoPath: 'app/modules/payments/, refunds/, billing/ (Runtime: src/workers/workerContracts.ts)',
    strictBoundaryRule: 'Provider adapters separate from business rules; diagnostic & consultation invoices separate.',
    aiStudioPrototypeState: 'PG{YYMMDD}_{12 HEX} & legacy refs enforced; zero fake Cashfree success.',
  },
  {
    id: 'CLINICAL_AND_LAB',
    layerName: '6. Clinical, Queue & Unified Lab Operations',
    targetStack: 'FastAPI Clinical/Lab Modules + Reused PATHLAB + SSE',
    targetRepoPath: 'app/modules/appointments/, queue/, clinical/, laboratory/',
    strictBoundaryRule: 'Appointments ≠ Diagnostic Orders; Dietitian scoped under Doctor; non-reusable queue seq.',
    aiStudioPrototypeState: 'Synthetic fixtures only; optional clinical modules gated until reviewed.',
  },
  {
    id: 'WORKERS_AND_INTEGRATIONS',
    layerName: '7. Durable Workers & External Integrations',
    targetStack: 'Render Worker (SKIP LOCKED + Leases) + Brevo + AI Tool Gateway',
    targetRepoPath: 'app/workers/ + app/modules/notifications/, agents/, integrations/ (Runtime: src/workers/)',
    strictBoundaryRule: 'AI has zero direct DB access; Brevo delivery tracked separately from acceptance.',
    aiStudioPrototypeState: 'Worker & provider adapter boundaries defined in src/workers/workerContracts.ts.',
  },
];
