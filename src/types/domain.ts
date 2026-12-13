import { PaiseAmount, PriceTaxSnapshot } from '../modules/sharedPolicies';

export enum BranchId {
  JHOTWARA = 'jhotwara-clinic',
  VAISHALI_NAGAR = 'vaishali-nagar-centre',
}

export enum UserRole {
  SUPER_ADMIN = 'SUPER_ADMIN',
  ADMIN = 'ADMIN',
  STAFF = 'STAFF',
  DOCTOR = 'DOCTOR',
  PATIENT = 'PATIENT',
}

export enum ResourceCategory {
  DOCTOR = 'DOCTOR',
  DIETITIAN = 'DIETITIAN',
  QUALIFIED_PRACTITIONER = 'QUALIFIED_PRACTITIONER',
  LAB_RESOURCE = 'LAB_RESOURCE',
}

export enum AppointmentStatus {
  BOOKED = 'BOOKED',
  CONFIRMED = 'CONFIRMED',
  CHECKED_IN = 'CHECKED_IN',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

export enum DiagnosticOrderStatus {
  REGISTERED = 'REGISTERED',
  SAMPLE_COLLECTED = 'SAMPLE_COLLECTED',
  PROCESSING = 'PROCESSING',
  REPORT_READY = 'REPORT_READY',
  RELEASED = 'RELEASED',
}

export enum PaymentAllocationMode {
  CASHFREE_ONLINE_30 = 'CASHFREE_ONLINE_30',
  CASHFREE_ONLINE_100 = 'CASHFREE_ONLINE_100',
  CASHFREE_BUSY_SLOT_ADVANCE = 'CASHFREE_BUSY_SLOT_ADVANCE',
  OFFLINE_AUTHORIZED_CASH = 'OFFLINE_AUTHORIZED_CASH',
}

export enum IntegrationReadiness {
  PROTOTYPE_ISOLATED = 'PROTOTYPE_ISOLATED',
  BLOCKED_MISSING_LEGACY = 'BLOCKED_MISSING_LEGACY',
  PENDING_OWNER_APPROVAL = 'PENDING_OWNER_APPROVAL',
  PENDING_PROVIDER_CONFIG = 'PENDING_PROVIDER_CONFIG',
  GATED_CLINICAL_REVIEW = 'GATED_CLINICAL_REVIEW',
}

export interface OrganizationProfile {
  orgId: string;
  legalDisplayName: string;
  architectureModel: 'SINGLE_ORG_TWO_BRANCH';
  flyerPhone: string;
  instagramHandle: string;
  suppliedMapLink: string;
  mapLinkVerified: false;
  excludedScopes: readonly string[];
  syntheticEnvironmentNotice: string;
}

export interface BranchDefinition {
  id: BranchId;
  code: string;
  name: string;
  locality: string;
  fullAddress: string;
  advertisedServicesNote: string;
  legalAndServiceAvailabilityConfirmed: boolean;
  capacityWindowMinutes: 30;
  publicClaimsVerified: false;
  photosAndRatingsPublished: false;
}

export interface RoleDefinition {
  role: UserRole;
  label: string;
  scopeType: 'ORGANIZATION' | 'BRANCH' | 'PATIENT_SELF_AND_FAMILY';
  description: string;
  subWorkspaceNote?: string;
  canSwitchAllBranches: boolean;
  canAuthorizeOfflineCash: boolean;
  canApproveRebookingAfter30Days: boolean;
  prescribingAuthorityNote: string;
}

export interface ApplicationModuleEntry {
  id: string;
  moduleName: string;
  domainArea: string;
  baselineSource: string;
  allowedRoles: readonly UserRole[];
  branchScoped: boolean;
  readiness: IntegrationReadiness;
  reusesExistingSystem: boolean;
  notes: string;
}

export interface NavigationRequirementEntry {
  id: string;
  navLabel: string;
  sectionKey: string;
  targetModuleIds: readonly string[];
  visibleToRoles: readonly UserRole[];
  branchFilterRequired: boolean;
  gatingRule: string;
}

export interface PractitionerOrResource {
  id: string;
  branchId: BranchId;
  displayLabel: string;
  category: ResourceCategory;
  capacityWindowMinutes: 30;
  credentialsVerified: false;
}

export interface SyntheticAppointment {
  id: string;
  branchId: BranchId;
  patientRef: string;
  practitionerId: string;
  practitionerLabel: string;
  resourceCategory: ResourceCategory;
  slotStartUtcIso: string;
  kolkataBusinessDate: string;
  durationMinutes: 30;
  queueSequence: number;
  status: AppointmentStatus;
  paymentMode: PaymentAllocationMode;
  paymentReference: string;
  invoiceType: 'CONSULTATION_INVOICE';
  amountPaise: PaiseAmount;
  advancePaidPaise: PaiseAmount;
  priceTaxSnapshot: PriceTaxSnapshot;
  rebookingAfter30DaysConsent: boolean;
  clinicianApprovedAppropriate: boolean;
  isSynthetic: true;
}

export interface SyntheticDiagnosticOrder {
  id: string;
  branchId: BranchId;
  patientRef: string;
  labResourceId: string;
  labResourceLabel: string;
  panelTitle: string;
  collectionWindowUtcIso: string;
  kolkataBusinessDate: string;
  durationMinutes: 30;
  status: DiagnosticOrderStatus;
  paymentMode: PaymentAllocationMode;
  paymentReference: string;
  invoiceType: 'DIAGNOSTIC_INVOICE';
  corporateBillingAccount: string | null;
  amountPaise: PaiseAmount;
  paidPaise: PaiseAmount;
  priceTaxSnapshot: PriceTaxSnapshot;
  reportId?: string;
  reportState: 'NOT_GENERATED' | 'PENDING_VERIFICATION' | 'SYNTHETIC_SAMPLE_ONLY';
  isSynthetic: true;
}

export interface BusinessRuleInvariant {
  id: string;
  title: string;
  contractValue: string;
  category: 'TENANCY' | 'SCHEDULING' | 'PAYMENTS' | 'SECURITY' | 'COMPLIANCE' | 'INVOICING';
  status: 'LOCKED_IN_CONTRACT' | 'PENDING_OWNER_APPROVAL' | 'BLOCKED_EXTERNAL';
  detail: string;
}

export type DeliveryPriority = 'P0' | 'P1' | 'P2';

export type BacklogStage =
  | '01_REPO_AND_BASELINE'
  | '02_IDENTITY_AND_DATA'
  | '03_BOOKING_AND_PAYMENT'
  | '04_QUEUE_AND_RECOVERY'
  | '05_CLINICAL_AND_LAB'
  | '06_FINANCE_AND_CRM'
  | '07_FINAL_INTEGRATIONS'
  | '08_RELEASE_GATE'
  | 'PARALLEL_CATALOGUE_UI';

export interface DeliveryBacklogItem {
  id: string;
  priority: DeliveryPriority;
  stage: BacklogStage;
  stageOrder: number;
  title: string;
  moduleIds: readonly string[];
  dependsOnIds: readonly string[];
  featureFlagKey:
    | 'cashfreeCheckout'
    | 'brevoNotifications'
    | 'sseLiveQueue'
    | 'privatePdfDownloads'
    | 'aiToolGateway'
    | 'optionalClinicalModules'
    | null;
  ownerApprovalRequired: boolean;
  status: 'BLOCKED_MISSING_REPO' | 'PROTOTYPE_CONTRACTS_READY' | 'GATED_FEATURE_FLAG';
  acceptanceCriteria: readonly string[];
}

export interface DeliveryMeasurementAndCostPolicy {
  measuredMetrics: readonly string[];
  patientLevelMarketingWithoutConsentAllowed: false;
  reuseExistingInfrastructureFirst: true;
  freeTierScope: 'DEV_ONLY_WHERE_SUITABLE';
  ownerApprovalGates: readonly string[];
}

