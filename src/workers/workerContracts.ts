/**
 * Durable background worker contracts (app/workers/) and external provider adapter boundaries
 * (Cashfree, Brevo, Private Object Storage) kept strictly separate from domain business rules.
 */

export interface DurableWorkerJobContract {
  jobType: 'OUTBOX_BREVO_DISPATCH' | 'WEBHOOK_INBOX_CASHFREE_VERIFY' | 'OUTBOX_REFUND_SYNC';
  workerModule: 'outbox' | 'reconciliation' | 'scheduler';
  claimingStrategy: 'POSTGRES_SKIP_LOCKED_WITH_LEASE';
  maxRetries: number;
  deadLetterTable: 'worker_dead_letters';
  transactionalGuarantee: string;
}

export interface ProviderAdapterBoundary {
  adapterId: 'CASHFREE_ADAPTER' | 'BREVO_ADAPTER' | 'PRIVATE_STORAGE_ADAPTER';
  targetPath: string;
  businessRulesSeparated: true;
  providerAcceptanceDistinctFromDelivery: true;
  notes: string;
}

export const DURABLE_WORKER_CONTRACTS: readonly DurableWorkerJobContract[] = [
  {
    jobType: 'OUTBOX_BREVO_DISPATCH',
    workerModule: 'outbox',
    claimingStrategy: 'POSTGRES_SKIP_LOCKED_WITH_LEASE',
    maxRetries: 5,
    deadLetterTable: 'worker_dead_letters',
    transactionalGuarantee:
      'Unique event_key committed atomically alongside booking/order state; provider acceptance tracked separately from delivery.',
  },
  {
    jobType: 'WEBHOOK_INBOX_CASHFREE_VERIFY',
    workerModule: 'reconciliation',
    claimingStrategy: 'POSTGRES_SKIP_LOCKED_WITH_LEASE',
    maxRetries: 8,
    deadLetterTable: 'worker_dead_letters',
    transactionalGuarantee:
      'Idempotent Cashfree signature verification & payment reconciliation outside HTTP transaction locks.',
  },
  {
    jobType: 'OUTBOX_REFUND_SYNC',
    workerModule: 'scheduler',
    claimingStrategy: 'POSTGRES_SKIP_LOCKED_WITH_LEASE',
    maxRetries: 5,
    deadLetterTable: 'worker_dead_letters',
    transactionalGuarantee:
      'Audited 5-hour refund execution with lease expiry and dead-letter alerting on failure.',
  },
];

export const PROVIDER_ADAPTER_BOUNDARIES: readonly ProviderAdapterBoundary[] = [
  {
    adapterId: 'CASHFREE_ADAPTER',
    targetPath: 'app/modules/integrations/cashfree_adapter.py',
    businessRulesSeparated: true,
    providerAcceptanceDistinctFromDelivery: true,
    notes: 'Translates domain payment intents (PG{YYMMDD}_{12 HEX} / legacy refs) into bounded Cashfree HTTP calls.',
  },
  {
    adapterId: 'BREVO_ADAPTER',
    targetPath: 'app/modules/integrations/brevo_adapter.py',
    businessRulesSeparated: true,
    providerAcceptanceDistinctFromDelivery: true,
    notes: 'Sends Email/WhatsApp/SMS via Brevo only from worker outbox leases; never decides reminder eligibility.',
  },
  {
    adapterId: 'PRIVATE_STORAGE_ADAPTER',
    targetPath: 'app/modules/integrations/storage_adapter.py',
    businessRulesSeparated: true,
    providerAcceptanceDistinctFromDelivery: true,
    notes: 'Stores reports & PDFs outside public static directory; issues short-lived signed URLs after auth check.',
  },
];
