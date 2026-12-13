import { BranchId, RoleDefinition, UserRole } from '../types/domain';

export interface SessionPolicyContract {
  maxActiveDevicesPerUser: 2;
  inactivityTimeoutDays: 30;
  branchMembershipCheckedOnEveryOperation: true;
  superAdminSupportScopedAndAudited: true;
  dietitianPrescribingAuthorityRestricted: true;
}

export const SESSION_POLICY_CONTRACT: SessionPolicyContract = {
  maxActiveDevicesPerUser: 2,
  inactivityTimeoutDays: 30,
  branchMembershipCheckedOnEveryOperation: true,
  superAdminSupportScopedAndAudited: true,
  dietitianPrescribingAuthorityRestricted: true,
};

export const ROLE_DEFINITIONS: readonly RoleDefinition[] = [
  {
    role: UserRole.SUPER_ADMIN,
    label: 'Super Admin',
    scopeType: 'ORGANIZATION',
    description:
      'Organization-wide configuration, tax/payment policies, feature gating, and scoped audited support.',
    canSwitchAllBranches: true,
    canAuthorizeOfflineCash: true,
    canApproveRebookingAfter30Days: false,
    prescribingAuthorityNote: 'No clinical prescribing authority; support access is scoped and audited.',
  },
  {
    role: UserRole.ADMIN,
    label: 'Admin',
    scopeType: 'ORGANIZATION',
    description:
      'Operations, CRM (visits, net spend, VIP flag, consented bulk announcements, recall, non-clinical loyalty), corporate billing, reporting, CSV exports, and lawful staff targets/tips.',
    canSwitchAllBranches: true,
    canAuthorizeOfflineCash: true,
    canApproveRebookingAfter30Days: false,
    prescribingAuthorityNote: 'Operational and financial authority only; no clinical prescribing.',
  },
  {
    role: UserRole.STAFF,
    label: 'Staff',
    scopeType: 'BRANCH',
    description:
      'Permission-preset operations: manual booking, calendar, check-in, cash register, split payments, receipts, attendance, inventory, and authorized exports.',
    canSwitchAllBranches: false,
    canAuthorizeOfflineCash: true,
    canApproveRebookingAfter30Days: false,
    prescribingAuthorityNote:
      'Preset-driven desk and lab operations only; offline cash requires authorization audit.',
  },
  {
    role: UserRole.DOCTOR,
    label: 'Doctor (incl. Dietitian Workspace)',
    scopeType: 'BRANCH',
    description:
      'Authorized clinical records, consultation workflows, and clinician appropriateness approval for rebooking after 30 days.',
    subWorkspaceNote:
      'Dietitian operates as a qualified practitioner workspace under the Doctor role with scope-limited permissions and no authority to prescribe outside credentials.',
    canSwitchAllBranches: false,
    canAuthorizeOfflineCash: false,
    canApproveRebookingAfter30Days: true,
    prescribingAuthorityNote:
      'Strictly bounded by verified practitioner credentials; Dietitian workspace is scope-limited.',
  },
  {
    role: UserRole.PATIENT,
    label: 'Patient',
    scopeType: 'PATIENT_SELF_AND_FAMILY',
    description:
      'Own and authorized family profiles: appointment & queue status, diagnostic reports, prescriptions, Cashfree payments, 5-hour rule refunds, and visit-verified feedback.',
    canSwitchAllBranches: true,
    canAuthorizeOfflineCash: false,
    canApproveRebookingAfter30Days: false,
    prescribingAuthorityNote:
      'Read-only access to own/authorized family clinical records; isolated by patient and branch.',
  },
];

export function getRoleDefinition(role: UserRole): RoleDefinition {
  return ROLE_DEFINITIONS.find((r) => r.role === role) ?? ROLE_DEFINITIONS[0];
}

export function resolveAllowedBranchScope(
  role: UserRole,
  requestedScope: 'ALL' | BranchId,
  assignedBranch: BranchId = BranchId.JHOTWARA
): 'ALL' | BranchId {
  const roleDef = getRoleDefinition(role);
  if (!roleDef.canSwitchAllBranches && requestedScope === 'ALL') {
    return role === UserRole.DOCTOR ? BranchId.JHOTWARA : assignedBranch;
  }
  return requestedScope;
}

export function canExportCsv(role: UserRole): boolean {
  return (
    role === UserRole.SUPER_ADMIN ||
    role === UserRole.ADMIN ||
    role === UserRole.STAFF
  );
}

export function canMutateBranchScope(params: {
  actorRole: UserRole;
  targetBranchId: BranchId;
  assignedBranchId?: BranchId;
}): boolean {
  const isKnownBranch =
    params.targetBranchId === BranchId.JHOTWARA ||
    params.targetBranchId === BranchId.VAISHALI_NAGAR;
  if (!isKnownBranch) {
    return false;
  }
  const roleDef = getRoleDefinition(params.actorRole);
  if (
    !roleDef.canSwitchAllBranches &&
    params.assignedBranchId &&
    params.assignedBranchId !== params.targetBranchId
  ) {
    return false;
  }
  return true;
}

