import { useState } from 'react';
import { StatusChip } from '../components/shared/StatusChip';
import { TableCard } from '../components/shared/TableCard';
import { ROLE_DEFINITIONS } from '../core/auth';
import {
  canActivateCatalogueItemForProduction,
  CENTRAL_CATALOGUE_ITEMS,
  CentralCatalogueItem,
  formatCataloguePrice,
  updateCatalogueGovernanceConfig,
} from '../modules/centralCatalogue';
import {
  APPLICATION_MODULE_REGISTRY,
  BRANCH_DEFINITIONS,
  NAVIGATION_REQUIREMENTS,
  ORGANIZATION_PROFILE,
  SYNTHETIC_RESOURCES,
} from '../modules/moduleRegistry';
import { BranchId, IntegrationReadiness, RoleDefinition, UserRole } from '../types/domain';

interface OverviewScreenProps {
  activeBranchScope: 'ALL' | BranchId;
  onSelectBranchScope: (scope: 'ALL' | BranchId) => void;
  activeRole: RoleDefinition;
  catalogueItems?: readonly CentralCatalogueItem[];
  onUpdateCatalogueItems?: (next: readonly CentralCatalogueItem[]) => void;
}

const READINESS_LABELS: Record<IntegrationReadiness, { text: string; tone: string }> = {
  [IntegrationReadiness.PROTOTYPE_ISOLATED]: {
    text: 'Prototype Spec Ready',
    tone: 'text-slate-700',
  },
  [IntegrationReadiness.BLOCKED_MISSING_LEGACY]: {
    text: 'Blocked: No Legacy PATHLAB Source',
    tone: 'text-red-700',
  },
  [IntegrationReadiness.PENDING_OWNER_APPROVAL]: {
    text: 'Pending Owner Approval',
    tone: 'text-amber-700',
  },
  [IntegrationReadiness.PENDING_PROVIDER_CONFIG]: {
    text: 'Blocked: Provider Not Configured',
    tone: 'text-amber-700',
  },
  [IntegrationReadiness.GATED_CLINICAL_REVIEW]: {
    text: 'Gated Until Clinical Review',
    tone: 'text-amber-700',
  },
};

export function OverviewScreen({
  activeBranchScope,
  onSelectBranchScope,
  activeRole,
  catalogueItems = CENTRAL_CATALOGUE_ITEMS,
  onUpdateCatalogueItems,
}: OverviewScreenProps) {
  const [governanceNotice, setGovernanceNotice] = useState<{
    tone: 'error' | 'success';
    text: string;
  } | null>(null);

  const canManageCatalogue =
    activeRole.role === UserRole.SUPER_ADMIN || activeRole.role === UserRole.ADMIN;

  const visibleBranches =
    activeBranchScope === 'ALL'
      ? BRANCH_DEFINITIONS
      : BRANCH_DEFINITIONS.filter((b) => b.id === activeBranchScope);

  const branchScopedCatalogue =
    activeBranchScope === 'ALL'
      ? catalogueItems
      : catalogueItems.filter((item) => item.branches.includes(activeBranchScope));

  const handleGovernancePatch = (
    itemId: string,
    patch: Partial<
      Pick<
        CentralCatalogueItem,
        | 'priceConfirmed'
        | 'availabilityConfirmed'
        | 'fastingVsRbsClarified'
        | 'availabilityStatus'
        | 'publishedToLiveProd'
      >
    >
  ) => {
    const result = updateCatalogueGovernanceConfig({
      current: catalogueItems,
      actorRole: activeRole.role,
      itemId,
      patch,
    });
    if (!result.ok) {
      setGovernanceNotice({
        tone: 'error',
        text: `[${result.code}] ${result.reason}`,
      });
      return;
    }
    onUpdateCatalogueItems?.(result.next);
    setGovernanceNotice({
      tone: 'success',
      text: `Updated verification state for ${itemId} (in-memory admin preview; production persistence awaits FastAPI DB).`,
    });
  };

  return (
    <div className="space-y-8">
      <section className="border border-slate-200 bg-white rounded-md p-6">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="max-w-3xl">
            <p className="text-xs font-medium text-slate-500">
              Merged PRD + Master Contract · Single-Organization Two-Branch Architecture · Synthetic Data Only
            </p>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900">
              {ORGANIZATION_PROFILE.legalDisplayName}
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {ORGANIZATION_PROFILE.syntheticEnvironmentNotice}
            </p>
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums shrink-0 lg:text-right space-y-1">
            <div>Org ID: {ORGANIZATION_PROFILE.orgId}</div>
            <div>Flyer Phone: {ORGANIZATION_PROFILE.flyerPhone}</div>
            <div>Instagram: {ORGANIZATION_PROFILE.instagramHandle}</div>
            <div>Map Link: Unverified Association</div>
          </div>
        </div>

        <div className="mt-5 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
          <span className="font-semibold text-slate-800">Explicitly Excluded / Unpublished:</span>
          {ORGANIZATION_PROFILE.excludedScopes.map((item, idx) => (
            <span key={item}>
              {item}
              {idx < ORGANIZATION_PROFILE.excludedScopes.length - 1 ? ' ·' : ''}
            </span>
          ))}
        </div>
      </section>

      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="text-base font-semibold text-slate-900">
            Jaipur Branches ({visibleBranches.length} of 2 shown)
          </h2>
          {activeBranchScope !== 'ALL' && (
            <button
              type="button"
              disabled={!activeRole.canSwitchAllBranches}
              title={
                !activeRole.canSwitchAllBranches
                  ? `${activeRole.label} cannot switch to all branches simultaneously.`
                  : 'Show both Jaipur branches'
              }
              onClick={() => onSelectBranchScope('ALL')}
              className="text-xs font-medium text-slate-700 hover:text-slate-900 underline underline-offset-4 disabled:no-underline disabled:text-slate-400 disabled:cursor-not-allowed"
            >
              {activeRole.canSwitchAllBranches
                ? 'Show Both Jaipur Branches'
                : 'Single-Branch Scope Enforced'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {visibleBranches.map((branch) => {
            const resources = SYNTHETIC_RESOURCES.filter((r) => r.branchId === branch.id);
            return (
              <div
                key={branch.id}
                className="border border-slate-200 bg-white rounded-md p-6 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-4 text-xs text-slate-500 font-mono tabular-nums">
                    <span>
                      {branch.code} · {branch.locality}
                    </span>
                    <span>{branch.capacityWindowMinutes}-min windows</span>
                  </div>
                  <h3 className="mt-2 text-base font-semibold text-slate-900">{branch.name}</h3>
                  <p className="mt-1.5 text-xs text-slate-700 leading-relaxed">
                    {branch.fullAddress}
                  </p>
                  <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                    {branch.advertisedServicesNote}
                  </p>
                </div>

                <div className="mt-5 pt-4 border-t border-slate-200 space-y-2 text-xs text-slate-600">
                  <div className="flex items-center justify-between gap-4">
                    <span>Legal Entity & Availability</span>
                    <span className="font-medium text-amber-700">
                      {branch.legalAndServiceAvailabilityConfirmed
                        ? 'Confirmed'
                        : 'Pending Confirmation'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span>Synthetic Dev Slots</span>
                    <span className="font-mono tabular-nums text-slate-900">
                      {resources.length} slots
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span>Claims, Credentials, Photos & Ratings</span>
                    <span className="text-slate-700">Unpublished (Verification Required)</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <TableCard
        title="Application Module Registry (Single Unified App)"
        subtitle={`Canonical module registry preserving PATHLAB reuse and PRD scope — previewed for role: ${activeRole.label}`}
        rightMeta={`${APPLICATION_MODULE_REGISTRY.length} Registered Modules`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">ID</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Module Name</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Active Role Access</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Existing Reuse</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Current Status</th>
              <th className="py-2.5 px-6">Scope & Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {APPLICATION_MODULE_REGISTRY.map((mod) => {
              const statusInfo = READINESS_LABELS[mod.readiness];
              const hasAccess = mod.allowedRoles.includes(activeRole.role);
              return (
                <tr
                  key={mod.id}
                  className={hasAccess ? 'bg-white hover:bg-slate-50/70' : 'bg-slate-50/50 text-slate-400'}
                >
                  <td className="py-3 px-6 font-mono tabular-nums whitespace-nowrap">{mod.id}</td>
                  <td
                    className={`py-3 px-4 font-medium whitespace-nowrap ${
                      hasAccess ? 'text-slate-900' : 'text-slate-500'
                    }`}
                  >
                    {mod.moduleName}
                  </td>
                  <td className="py-3 px-4 font-mono whitespace-nowrap">
                    {hasAccess ? 'Permitted' : 'Hidden / Denied'}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {mod.reusesExistingSystem ? 'Reuses PATHLAB' : 'New Module'}
                  </td>
                  <td
                    className={`py-3 px-4 font-medium whitespace-nowrap ${
                      hasAccess ? statusInfo.tone : 'text-slate-400'
                    }`}
                  >
                    {statusInfo.text}
                  </td>
                  <td className="py-3 px-6">{mod.notes}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="Role-Based Navigation Requirements"
        subtitle="Unified navigation contract mapped to modules and role visibility without duplicating workspaces."
        rightMeta={`${NAVIGATION_REQUIREMENTS.length} Navigation Groups`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Nav ID</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Navigation Label</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Modules</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Visible For Role</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Branch Filter</th>
              <th className="py-2.5 px-6">Gating Rule</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {NAVIGATION_REQUIREMENTS.map((nav) => {
              const isVisible = nav.visibleToRoles.includes(activeRole.role);
              return (
                <tr
                  key={nav.id}
                  className={isVisible ? 'hover:bg-slate-50/70' : 'bg-slate-50/50 text-slate-400'}
                >
                  <td className="py-3 px-6 font-mono tabular-nums whitespace-nowrap">{nav.id}</td>
                  <td
                    className={`py-3 px-4 font-medium whitespace-nowrap ${
                      isVisible ? 'text-slate-900' : 'text-slate-500'
                    }`}
                  >
                    {nav.navLabel}
                  </td>
                  <td className="py-3 px-4 font-mono whitespace-nowrap">
                    {nav.targetModuleIds.join(', ')}
                  </td>
                  <td className="py-3 px-4 font-mono whitespace-nowrap">
                    {isVisible ? 'Shown' : 'Not Shown'}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {nav.branchFilterRequired ? 'Branch Required' : 'Org / Self Scope'}
                  </td>
                  <td className="py-3 px-6">{nav.gatingRule}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="Admin Central Catalogue Governance &amp; Publication Readiness"
        subtitle="Configurable rates, branch availability, and fasting vs RBS clarifications before live activation (single source reused by web, booking, POS, and admin)."
        rightMeta={`${branchScopedCatalogue.length} Branch Items`}
      >
        <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/70 space-y-2 text-xs">
          {!canManageCatalogue && (
            <div className="text-[#334E68]">
              Viewing read-only as <strong>{activeRole.label}</strong>; Super Admin or Admin role required to confirm rates, availability, or live publication.
            </div>
          )}
          {governanceNotice && (
            <div
              className={
                governanceNotice.tone === 'error'
                  ? 'font-mono text-[#7F1D1D]'
                  : 'text-[#082447] font-medium'
              }
            >
              {governanceNotice.text}
            </div>
          )}
        </div>

        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Catalogue Item</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Price</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Gate Status</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Verification Toggles</th>
              <th className="py-2.5 px-6 text-right whitespace-nowrap">Live Activation</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {branchScopedCatalogue.map((item) => {
              const gate = canActivateCatalogueItemForProduction(item);
              return (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-6">
                    <div className="font-mono text-[11px] text-slate-500">
                      {item.id} · {item.category}
                    </div>
                    <div className="font-semibold text-[#082447]">{item.title}</div>
                    <div className="text-[11px] text-slate-500">{item.priceSourceNote}</div>
                  </td>
                  <td className="py-3 px-4 font-mono font-semibold text-[#082447] whitespace-nowrap">
                    {formatCataloguePrice(item.pricePaise)}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex flex-wrap gap-1.5">
                      {item.isOutsourced && (
                        <StatusChip tone="warning" label="Outsourced" />
                      )}
                      {item.publishedToLiveProd ? (
                        <StatusChip tone="success" label="Live Approved" />
                      ) : gate.eligible ? (
                        <StatusChip tone="navy" label="Ready to Publish" />
                      ) : (
                        <StatusChip tone="neutral" label="Blocked Pending Config" />
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={!canManageCatalogue}
                        title={
                          !canManageCatalogue
                            ? 'Requires Super Admin or Admin role'
                            : 'Toggle price confirmation'
                        }
                        onClick={() =>
                          handleGovernancePatch(item.id, {
                            priceConfirmed: !item.priceConfirmed,
                            ...(item.priceConfirmed ? { publishedToLiveProd: false } : {}),
                          })
                        }
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                          item.priceConfirmed
                            ? 'bg-[#082447] text-white border-[#082447]'
                            : 'bg-white text-[#334E68] border-[#D8D0BE] hover:bg-[#F3EFE4]'
                        }`}
                      >
                        {item.priceConfirmed ? 'Price Confirmed' : 'Confirm Price'}
                      </button>

                      <button
                        type="button"
                        disabled={!canManageCatalogue}
                        title={
                          !canManageCatalogue
                            ? 'Requires Super Admin or Admin role'
                            : 'Toggle branch availability confirmation'
                        }
                        onClick={() => {
                          const nextAvail = !item.availabilityConfirmed;
                          handleGovernancePatch(item.id, {
                            availabilityConfirmed: nextAvail,
                            availabilityStatus: nextAvail
                              ? 'CONFIRMED_AVAILABLE'
                              : item.id === 'LAB-PFT-10'
                                ? 'UNVERIFIED_AVAILABILITY'
                                : 'PENDING_CONFIRMATION',
                            ...(!nextAvail ? { publishedToLiveProd: false } : {}),
                          });
                        }}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                          item.availabilityConfirmed
                            ? 'bg-[#082447] text-white border-[#082447]'
                            : 'bg-white text-[#334E68] border-[#D8D0BE] hover:bg-[#F3EFE4]'
                        }`}
                      >
                        {item.availabilityConfirmed ? 'Avail. Confirmed' : 'Confirm Avail.'}
                      </button>

                      {item.requiresFastingVsRbsClarification && (
                        <button
                          type="button"
                          disabled={!canManageCatalogue}
                          title={
                            !canManageCatalogue
                              ? 'Requires Super Admin or Admin role'
                              : 'Clarify fasting vs random glucose (RBS)'
                          }
                          onClick={() =>
                            handleGovernancePatch(item.id, {
                              fastingVsRbsClarified: !item.fastingVsRbsClarified,
                              ...(item.fastingVsRbsClarified
                                ? { publishedToLiveProd: false }
                                : {}),
                            })
                          }
                          className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                            item.fastingVsRbsClarified
                              ? 'bg-[#082447] text-white border-[#082447]'
                              : 'bg-white text-[#8A4B08] border-[#D8D0BE] hover:bg-[#F3EFE4]'
                          }`}
                        >
                          {item.fastingVsRbsClarified
                            ? 'Fasting/RBS Clarified'
                            : 'Clarify Fasting vs RBS'}
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-6 text-right whitespace-nowrap">
                    <button
                      type="button"
                      disabled={!canManageCatalogue}
                      title={
                        !canManageCatalogue
                          ? 'Requires Super Admin or Admin role'
                          : gate.reason
                      }
                      onClick={() =>
                        handleGovernancePatch(item.id, {
                          publishedToLiveProd: !item.publishedToLiveProd,
                        })
                      }
                      className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                        item.publishedToLiveProd
                          ? 'bg-[#166534] text-white border-[#166534]'
                          : 'bg-white text-[#082447] border-[#082447] hover:bg-[#082447] hover:text-white'
                      }`}
                    >
                      {item.publishedToLiveProd ? 'Unpublish' : 'Publish Live'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="Five Primary Roles & Dietitian Scoping"
        subtitle="Super Admin, Admin, Staff, Doctor (including scope-limited Dietitian workspace), and Patient."
        rightMeta="5 Primary Roles · 2 Devices Max"
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Role</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Scope</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Prescribing / Authority Boundary</th>
              <th className="py-2.5 px-6">Responsibilities</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {ROLE_DEFINITIONS.map((role) => (
              <tr key={role.role} className="hover:bg-slate-50/70">
                <td className="py-3 px-6 font-medium text-slate-900 whitespace-nowrap">
                  {role.label}
                </td>
                <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                  {role.scopeType === 'ORGANIZATION'
                    ? 'Organization (Both Branches)'
                    : role.scopeType === 'PATIENT_SELF_AND_FAMILY'
                      ? 'Own / Authorized Family'
                      : 'Assigned Branch Only'}
                </td>
                <td className="py-3 px-4 text-slate-700">{role.prescribingAuthorityNote}</td>
                <td className="py-3 px-6 text-slate-600">
                  {role.description}
                  {role.subWorkspaceNote ? ` ${role.subWorkspaceNote}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>
    </div>
  );
}
