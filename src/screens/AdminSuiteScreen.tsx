import { useState } from 'react';
import {
  Activity,
  BadgePercent,
  Download,
  FileSpreadsheet,
  Lock,
  Megaphone,
  Receipt,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useOperationKey } from '../core/useOperationKey';
import { apiClient } from '../api/apiClient';
import { Button } from '../components/shared/Button';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import { TableCard } from '../components/shared/TableCard';
import { canExportCsv, ROLE_DEFINITIONS } from '../core/auth';
import { FEATURE_FLAGS } from '../core/config';
import { AppStructuredError, buildSafeCsv, createCorrelationId } from '../core/errors';
import { CIRCUIT_BREAKER_DEFAULTS } from '../modules/apiContracts';
import {
  CENTRAL_CATALOGUE_ITEMS,
  CentralCatalogueItem,
  formatCataloguePrice,
} from '../modules/centralCatalogue';
import {
  updateVersionedBranchSettings,
  VersionedBranchSettings,
} from '../modules/implementationRoadmap';
import { BRANCH_DEFINITIONS, ORGANIZATION_PROFILE } from '../modules/moduleRegistry';
import {
  evaluateIncentivePolicy,
  evaluateMarketingAnnouncement,
  evaluatePatientCancellation,
  evaluateTaxConfiguration,
} from '../modules/policyEngine';
import { ScreenRegistryEntry } from '../modules/screenRegistry';
import {
  formatInrFromPaise,
  isCashfreeStandardReference,
} from '../modules/sharedPolicies';
import {
  AppointmentStatus,
  BranchId,
  RoleDefinition,
  UserRole,
} from '../types/domain';
import { OverviewScreen } from './OverviewScreen';

export type AdminSubView =
  | 'overview'
  | 'crm'
  | 'campaigns'
  | 'pos'
  | 'invoices'
  | 'staff'
  | 'reports'
  | 'settings';

interface AdminSuiteScreenProps {
  route: ScreenRegistryEntry;
  subView: AdminSubView;
  catalogueItems: readonly CentralCatalogueItem[];
  onUpdateCatalogueItems: (next: readonly CentralCatalogueItem[]) => void;
  activeBranchScope: 'ALL' | BranchId;
  onSelectBranchScope: (scope: 'ALL' | BranchId) => void;
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
}

const SYNTHETIC_CRM_PATIENTS = [
  {
    ref: 'SYN-PAT-0101',
    branch: BranchId.JHOTWARA,
    visits: 4,
    netSpendPaise: 320_000,
    vipFlag: true,
    marketingConsent: true,
    optedOut: false,
  },
  {
    ref: 'SYN-PAT-0102',
    branch: BranchId.VAISHALI_NAGAR,
    visits: 2,
    netSpendPaise: 249_900,
    vipFlag: false,
    marketingConsent: true,
    optedOut: false,
  },
  {
    ref: 'SYN-PAT-0103',
    branch: BranchId.VAISHALI_NAGAR,
    visits: 1,
    netSpendPaise: 39_900,
    vipFlag: false,
    marketingConsent: false,
    optedOut: false,
  },
];

const SYNTHETIC_ATTENDANCE = [
  { staffId: 'STF-SYN-01', role: 'Desk Receptionist', branch: BranchId.JHOTWARA, shift: '09:00–17:30 IST', status: 'CHECKED_IN' },
  { staffId: 'STF-SYN-02', role: 'Phlebotomy Technician', branch: BranchId.VAISHALI_NAGAR, shift: '08:00–16:30 IST', status: 'CHECKED_IN' },
];

export function AdminSuiteScreen({
  route,
  subView,
  catalogueItems,
  onUpdateCatalogueItems,
  activeBranchScope,
  onSelectBranchScope,
  activeRole,
  onSelectRole,
  onNavigate,
}: AdminSuiteScreenProps) {
  const [crmSearch, setCrmSearch] = useState('');
  const [campaignTitle, setCampaignTitle] = useState('Seasonal Preventive Nutrition Check');
  const [includeOptOutLink, setIncludeOptOutLink] = useState(true);
  const [posPatientRef, setPosPatientRef] = useState(SYNTHETIC_CRM_PATIENTS.find(p => p.branch === activeBranchScope)?.ref ?? SYNTHETIC_CRM_PATIENTS[0].ref);
  const [posBranchId, setPosBranchId] = useState<BranchId>(
    activeBranchScope === 'ALL' ? BranchId.VAISHALI_NAGAR : activeBranchScope
  );
  const [posLines, setPosLines] = useState<string[]>(['LAB-CBC-03', 'SRV-DIET-01']);
  const [cashInput, setCashInput] = useState('10000');
  const [incentiveClinicalTest, setIncentiveClinicalTest] = useState(false);

  const [branchSettings, setBranchSettings] = useState<VersionedBranchSettings>({
    orgId: 'org-precure-healthcare',
    branchId: BranchId.JHOTWARA,
    version: 3,
    reminderLeadMinutes: 60,
    liveQueueUpdateMinutes: 30,
    delayAlertThresholdMinutes: 15,
    ownerApprovalRecorded: false,
    updatedAtUtc: '2026-12-12T10:00:00.000Z',
  });

  const [gatewayError, setGatewayError] = useState<AppStructuredError | null>(null);
  const [verifiedSuccess, setVerifiedSuccess] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const appointments = apiClient.getSyntheticAppointments(
    activeBranchScope,
    activeRole.role
  );
  const orders = apiClient.getSyntheticDiagnosticOrders(
    activeBranchScope,
    activeRole.role
  );

  const visibleClients = SYNTHETIC_CRM_PATIENTS.filter(
    (p) => (activeBranchScope === 'ALL' || p.branch === activeBranchScope) &&
      p.ref.toLowerCase().includes(crmSearch.trim().toLowerCase())
  );

  const handleSafeCsvDownload = () => {
    if (!canExportCsv(activeRole.role) || !route.allowedRoles.includes(activeRole.role)) return;
    setGatewayError(null);
    setVerifiedSuccess(null);
    setInfoNotice(null);
    const res = subView === 'crm'
      ? {
          ok: true as const,
          correlationId: createCorrelationId('crm_csv'),
          data: buildSafeCsv(
            ['ClientRef', 'BranchID', 'Visits', 'NetSpendINR', 'VIP'],
            visibleClients.map((p) => [p.ref, p.branch, p.visits, formatInrFromPaise(p.netSpendPaise), p.vipFlag])
          ),
        }
      : apiClient.exportSafeSyntheticLedgerCsv(activeBranchScope, activeRole.role);
    if (!res.ok) {
      setGatewayError(res.error);
      return;
    }
    const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `precure_${subView}_${activeBranchScope}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setInfoNotice(
      `Generated local RFC-4180 formula-safe CSV preview (${res.correlationId}). Live ledger export awaits FastAPI.`
    );
  };

  const adminKey = useOperationKey('admin');
  const handleDispatchBackendMutation = async (
    path: string,
    idemPrefix: string,
    confirmedLabel = 'Request received. Verify the outcome before retrying.',
    payload?: Record<string, unknown>
  ) => {
    setGatewayError(null);
    setVerifiedSuccess(null);
    setInfoNotice(null);
    setIsSubmitting(true);
    try {
      const res = await apiClient.requestWithTimeout(path, {
        method: 'POST',
        idempotencyKey: adminKey({path, idemPrefix, payload, posBranchId}),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload ?? { branchId: posBranchId }),
      });
      if (!res.ok) {
        setGatewayError(res.error);
      } else {
        setVerifiedSuccess(`${confirmedLabel} (${res.correlationId})`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const posSelectedItems = posLines
    .map((id) => catalogueItems.find((c) => c.id === id))
    .filter((x): x is CentralCatalogueItem => Boolean(x));

  const posKnownTotalPaise = posSelectedItems.reduce(
    (sum, item) => sum + (item.pricePaise ?? 0),
    0
  );
  const parsedCash = Number(cashInput);
  const validCash = /^\d+$/.test(cashInput) && Number.isSafeInteger(parsedCash) && parsedCash <= posKnownTotalPaise;
  const fullyPriced = posSelectedItems.every(item => item.pricePaise !== null);
  const branchValid = posSelectedItems.every(item => item.branches.includes(posBranchId));
  const posCashPaise = validCash ? parsedCash : 0;
  const posSplitPgPaise = posKnownTotalPaise - posCashPaise;

  const taxGate = evaluateTaxConfiguration({
    accountantApproved: false,
    isBlanketGstRate: false,
    rateBasisPoints: 0,
  });

  const incentiveGate = evaluateIncentivePolicy({
    incentivizesUnnecessaryCareOrReferrals: incentiveClinicalTest,
  });

  const consentedAudience = SYNTHETIC_CRM_PATIENTS.filter(
    (p) =>
      (activeBranchScope === 'ALL' || p.branch === activeBranchScope) &&
      evaluateMarketingAnnouncement({
        hasExplicitMarketingConsent: p.marketingConsent,
        hasOptedOut: p.optedOut,
        optOutLinkIncluded: includeOptOutLink,
      }).allowed
  );

  const posRefundPreview = evaluatePatientCancellation({
    appointmentStatus: AppointmentStatus.CONFIRMED,
    appointmentStartUtc: '2026-12-13T10:00:00.000Z',
    cancelledAtUtc: '2026-12-13T03:00:00.000Z',
    paidPaise: posKnownTotalPaise,
  });

  const handleUpdateSettingsVersion = (patch: Partial<Pick<VersionedBranchSettings, 'delayAlertThresholdMinutes' | 'ownerApprovalRecorded'>>) => {
    setInfoNotice(null);
    setVerifiedSuccess(null);
    setGatewayError(null);
    const outcome = updateVersionedBranchSettings({
      current: branchSettings,
      actorRole: activeRole.role,
      expectedVersion: branchSettings.version,
      patch,
      nowUtc: new Date().toISOString(),
    });
    if (!outcome.ok) {
      setInfoNotice(`[${outcome.code}] ${outcome.reason}`);
      return;
    }
    setBranchSettings(outcome.next);
    setInfoNotice(
      `Settings optimistic lock validated to v${outcome.next.version} locally; server commit awaits FastAPI settings API.`
    );
  };

  const adminNavTabs: { sub: AdminSubView; path: string; label: string }[] = [
    { sub: 'overview', path: '/admin', label: 'Overview & KPIs' },
    { sub: 'crm', path: '/admin/crm', label: 'Client CRM' },
    { sub: 'campaigns', path: '/admin/campaigns', label: 'Campaigns' },
    { sub: 'pos', path: '/admin/pos', label: 'POS & Refunds' },
    { sub: 'invoices', path: '/admin/invoices', label: 'Invoices' },
    { sub: 'staff', path: '/admin/staff', label: 'Staff & Attendance' },
    { sub: 'reports', path: '/admin/reports', label: 'Financial Reports' },
    { sub: 'settings', path: '/admin/settings', label: 'Settings & Health' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3">
        <div>
          <p className="text-xs font-semibold text-[#7A5912]">
            Organization &amp; Operations Suite · Reusing Single Central Catalogue &amp; Policies
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#082447]">
            {route.title}
          </h1>
        </div>

        <div className="flex flex-wrap gap-1.5 p-1 bg-[#F3EFE4] rounded-xl border border-[#E2DDD0]">
          {adminNavTabs.map((t) => (
            <button
              key={t.path}
              type="button"
              onClick={() => onNavigate(t.path)}
              className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                subView === t.sub
                  ? 'bg-[#082447] text-white'
                  : 'text-[#334E68] hover:text-[#082447] hover:bg-white/60'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <ScreenStateShell
        route={route}
        activeRole={activeRole}
        onNavigate={onNavigate}
        onSelectRole={onSelectRole}
        liveError={gatewayError}
        onRetry={() => setGatewayError(null)}
        successNotice={verifiedSuccess}
        infoNotice={infoNotice}
      >
        {subView === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="rounded-xl border border-[#E2DDD0] bg-white p-4">
                <div className="text-xs text-[#4A5D75]">Synthetic Appointments</div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#082447]">
                  {appointments.length}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2DDD0] bg-white p-4">
                <div className="text-xs text-[#4A5D75]">Synthetic Lab Orders</div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#082447]">
                  {orders.length}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2DDD0] bg-white p-4">
                <div className="text-xs text-[#4A5D75]">Catalogue Services</div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#082447]">
                  {catalogueItems.length}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2DDD0] bg-white p-4">
                <div className="text-xs text-[#4A5D75]">Settings Version</div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#082447]">
                  v{branchSettings.version}
                </div>
              </div>
            </div>

            <OverviewScreen
              activeBranchScope={activeBranchScope}
              onSelectBranchScope={onSelectBranchScope}
              activeRole={activeRole}
              catalogueItems={catalogueItems}
              onUpdateCatalogueItems={onUpdateCatalogueItems}
            />
          </div>
        )}

        {subView === 'crm' && (
          <TableCard
            title="Client CRM (Masked Profiles, Net Spend, VIP Flag &amp; Formula-Safe CSV)"
            subtitle="Strictly excludes clinical PHI from CRM financial tables; VIP privileges are non-clinical only."
            rightMeta={`${SYNTHETIC_CRM_PATIENTS.length} Synthetic Clients`}
          >
            <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <input
                type="search"
                value={crmSearch}
                onChange={(e) => setCrmSearch(e.target.value)}
                placeholder="Search synthetic client ref..."
                aria-label="Search CRM client reference"
                className="w-60 min-h-[38px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-1 text-xs text-[#082447]"
              />
              <Button
                variant="outline"
                disabled={!canExportCsv(activeRole.role)}
                onClick={handleSafeCsvDownload}
                className="min-h-[38px] px-3 py-1 text-xs"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export Safe CRM CSV</span>
              </Button>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-6">Client Ref</th>
                  <th className="py-2.5 px-4">Branch</th>
                  <th className="py-2.5 px-4">Visits</th>
                  <th className="py-2.5 px-4">Net Spend (INR)</th>
                  <th className="py-2.5 px-6">VIP &amp; Consent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {visibleClients.map((p) => (
                  <tr key={p.ref} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-mono text-[#082447]">{p.ref}</td>
                    <td className="py-3 px-4">
                      {BRANCH_DEFINITIONS.find((b) => b.id === p.branch)?.locality}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums">{p.visits}</td>
                    <td className="py-3 px-4 font-mono font-semibold text-[#082447]">
                      {formatInrFromPaise(p.netSpendPaise)}
                    </td>
                    <td className="py-3 px-6">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1.5">
                          {p.vipFlag && <StatusChip tone="navy" label="VIP Non-Clinical" />}
                          <StatusChip
                            tone={p.marketingConsent ? 'success' : 'warning'}
                            label={
                              p.marketingConsent ? 'Marketing Opt-In' : 'Unconsented'
                            }
                          />
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setPosPatientRef(p.ref);
                              setPosBranchId(p.branch);
                              onNavigate('/admin/pos');
                            }}
                            className="min-h-[30px] px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] font-semibold text-[#082447] hover:bg-[#F3EFE4]"
                          >
                            Bill in POS
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate('/admin/campaigns')}
                            className="min-h-[30px] px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] font-semibold text-[#334E68] hover:bg-[#F3EFE4]"
                          >
                            Campaigns
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableCard>
        )}

        {subView === 'campaigns' && (
          <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#082447] flex items-center gap-2">
                  <Megaphone className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                  <span>Consented Bulk Announcements &amp; Recall Campaigns (POL-07)</span>
                </h2>
                <p className="text-xs text-[#334E68] mt-1">
                  Audience filtering requires explicit marketing opt-in plus active opt-out mechanism. Brevo WhatsApp/SMS remains unprovisioned in sandbox.
                </p>
              </div>
              <StatusChip
                tone={includeOptOutLink ? 'success' : 'danger'}
                label={`Eligible Audience: ${consentedAudience.length}`}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label
                  htmlFor="camp-title"
                  className="block font-semibold text-[#082447] mb-1"
                >
                  Campaign Message Subject
                </label>
                <input
                  id="camp-title"
                  type="text"
                  value={campaignTitle}
                  onChange={(e) => setCampaignTitle(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-sm text-[#082447]"
                />
              </div>
              <div className="flex items-end">
                <label className="flex items-center gap-2.5 text-xs text-[#334E68] min-h-[44px]">
                  <input
                    type="checkbox"
                    checked={includeOptOutLink}
                    onChange={(e) => setIncludeOptOutLink(e.target.checked)}
                    className="h-4 w-4 rounded border-[#D8D0BE]"
                  />
                  <span>Include Mandatory Opt-Out Mechanism (Required by POL-07)</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              <Button
                variant="primary"
                disabled={isSubmitting || !campaignTitle.trim() || !FEATURE_FLAGS.brevoNotifications.enabled || consentedAudience.length === 0}
                title="Requires a configured notification service, a subject and an opted-in audience"
                onClick={() =>
                  handleDispatchBackendMutation('/api/v1/admin/campaigns/approve', 'camp', 'Campaign approval request accepted.', { subject: campaignTitle.trim(), branchScope: activeBranchScope, includeOptOutLink })
                }
              >
                <span>Approve &amp; Queue Brevo Delivery</span>
              </Button>
            </div>
          </section>
        )}

        {subView === 'pos' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section className="lg:col-span-2 rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-5">
              <div>
                <h2 className="text-base font-bold text-[#082447]">
                  Point of Sale Line Items (Central Catalogue + Split Tender)
                </h2>
                <p className="text-xs text-[#334E68] mt-1">
                  Diagnostic tests and clinical consultations generate separate receipts; POS never invents prices for Contact-for-Pricing items.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label
                    htmlFor="pos-patient-ref"
                    className="block font-semibold text-[#082447] mb-1"
                  >
                    1. Patient / Authorized Profile
                  </label>
                  <select
                    id="pos-patient-ref"
                    value={posPatientRef}
                    onChange={(e) => setPosPatientRef(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 font-mono text-[#082447]"
                  >
                    {SYNTHETIC_CRM_PATIENTS.filter(p => activeBranchScope === "ALL" || p.branch === activeBranchScope).map((p) => (
                      <option key={p.ref} value={p.ref}>
                        {p.ref} ({p.visits} visits)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="pos-branch-select"
                    className="block font-semibold text-[#082447] mb-1"
                  >
                    2. Billing Branch
                  </label>
                  <select
                    id="pos-branch-select"
                    disabled={!activeRole.canSwitchAllBranches}
                    value={posBranchId}
                    onChange={(e) => setPosBranchId(e.target.value as BranchId)}
                    className="w-full min-h-[42px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 text-[#082447]"
                  >
                    {BRANCH_DEFINITIONS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.locality} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Add item from central catalogue to POS cart"
                  onChange={(e) => {
                    if (e.target.value && !posLines.includes(e.target.value)) {
                      setPosLines((prev) => [...prev, e.target.value]);
                    }
                  }}
                  value=""
                  className="max-w-full min-h-[42px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 text-xs text-[#082447]"
                >
                  <option value="">+ Add Service / Package from Central Catalogue</option>
                  {catalogueItems
                    .filter((i) => i.branches.includes(posBranchId) && i.availabilityStatus !== 'UNVERIFIED_AVAILABILITY')
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title} ({formatCataloguePrice(i.pricePaise)})
                      </option>
                    ))}
                </select>
              </div>

              <div className="divide-y divide-[#E2DDD0] border border-[#E2DDD0] rounded-xl">
                {posSelectedItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-[#082447]">{item.title}</div>
                      <div className="font-mono text-[11px] text-[#4A5D75]">
                        {item.id} · {item.stream}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-[#082447]">
                        {formatCataloguePrice(item.pricePaise)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setPosLines((prev) => prev.filter((id) => id !== item.id))
                        }
                        className="px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] text-[#7F1D1D] hover:bg-[#FEF2F2]"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 text-xs">
                <div>
                  <label
                    htmlFor="pos-cash-paise"
                    className="block font-semibold text-[#082447] mb-1"
                  >
                    Authorized Counter Cash Tender (Paise)
                  </label>
                  <input
                    id="pos-cash-paise"
                    type="number"
                    min={0}
                    max={posKnownTotalPaise}
                    step={1}
                    value={cashInput}
                    aria-invalid={!validCash}
                    onChange={(e) => setCashInput(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 font-mono text-[#082447]"
                  />
                </div>
                <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-3 space-y-1">
                  <div className="font-semibold text-[#082447]">
                    5-Hour Refund Guard Preview
                  </div>
                  <div className="font-mono text-[#334E68]">
                    Max Refundable: {formatInrFromPaise(posRefundPreview.data?.refundablePaise ?? 0)}
                  </div>
                </div>
              </div>
            </section>

            <aside className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4 text-xs">
              <h3 className="text-base font-bold text-[#082447]">
                Split Tender &amp; Register Summary
              </h3>
              {!validCash && <p role="alert">Enter whole paise between zero and the known catalogue sum.</p>}
              {!branchValid && <p role="status">Remove items not available at the selected branch.</p>}
              {!fullyPriced && <p role="status">Confirm all catalogue prices before recording payment.</p>}
              <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 space-y-2 font-mono">
                <div className="flex justify-between">
                  <span>Known Catalogue Sum</span>
                  <span>{formatInrFromPaise(posKnownTotalPaise)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Cash Tender</span>
                  <span>{validCash ? formatInrFromPaise(posCashPaise) : 'Invalid tender'}</span>
                </div>
                <div className="flex justify-between font-bold text-[#082447] pt-2 border-t border-[#E2DDD0]">
                  <span>Cashfree PG Remainder</span>
                  <span>{validCash && fullyPriced ? formatInrFromPaise(posSplitPgPaise) : 'Not calculated'}</span>
                </div>
              </div>

              <div className="space-y-2.5">
                <Button
                  variant="primary"
                  className="w-full"
                  disabled={isSubmitting || !validCash || !fullyPriced || !branchValid || posSelectedItems.length === 0 || !taxGate.allowed || !FEATURE_FLAGS.cashfreeCheckout.enabled}
                  title="Requires confirmed prices, approved tax settings and a connected checkout"
                  onClick={() =>
                    handleDispatchBackendMutation(
                      '/api/v1/pos/settle',
                      'pos_settle',
                      'Split tender request accepted.',
                      { branchId: posBranchId, patientRef: posPatientRef, itemIds: posLines, cashPaise: posCashPaise, onlinePaise: posSplitPgPaise }
                    )
                  }
                >
                  <Receipt className="w-4 h-4" aria-hidden="true" />
                  <span>Record Split Tender &amp; Issue Receipt</span>
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={isSubmitting}
                  onClick={() =>
                    handleDispatchBackendMutation(
                      '/api/v1/pos/registers/close',
                      'pos_close',
                      'Register close requested. Verify the shift ledger before treating it as reconciled.'
                    )
                  }
                >
                  <span>Close Register &amp; Reconcile Shift</span>
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => onNavigate('/admin/invoices')}
                >
                  <span>Inspect Separate Invoices (/admin/invoices)</span>
                </Button>
              </div>
            </aside>
          </div>
        )}

        {subView === 'invoices' && (
          <div className="space-y-5">
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#78350F]">
              <div>
                <strong className="font-semibold">[{taxGate.code}]</strong>{' '}
                {taxGate.reason} Separate Consultation &amp; Diagnostic invoice numbering strictly enforced.
              </div>
              <Button
                variant="outline"
                disabled={!canExportCsv(activeRole.role)}
                onClick={handleSafeCsvDownload}
                className="min-h-[38px] px-3 py-1 text-xs shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export Invoice CSV</span>
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {orders.slice(0, 1).map((ord) => (
                <section
                  key={ord.id}
                  className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-3 text-xs"
                >
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-sm text-[#082447]">
                      Diagnostic Invoice Series (Branded Escaped Preview)
                    </span>
                    <StatusChip tone="warning" label="Tax Unverified" />
                  </div>
                  <div className="font-mono text-[#334E68] space-y-1">
                    <div>Entity: PRECURE Diagnostic Centre</div>
                    <div>Order: {ord.id} · Ref: {ord.paymentReference}</div>
                    <div>Panel: {ord.panelTitle}</div>
                    <div>Paid: {formatInrFromPaise(ord.paidPaise)}</div>
                  </div>
                  <Button
                    variant="outline"
                    disabled={isSubmitting || !taxGate.allowed}
                    title="Credit notes require a verified invoice and tax settings"
                    onClick={() =>
                      handleDispatchBackendMutation(
                        `/api/v1/invoices/${ord.id}/credit-note`,
                        'inv_cn'
                      )
                    }
                  >
                    Issue Diagnostic Credit Note
                  </Button>
                </section>
              ))}

              {appointments.slice(0, 1).map((apt) => (
                <section
                  key={apt.id}
                  className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-3 text-xs"
                >
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-sm text-[#082447]">
                      Consultation Invoice Series (Branded Escaped Preview)
                    </span>
                    <StatusChip tone="warning" label="Tax Unverified" />
                  </div>
                  <div className="font-mono text-[#334E68] space-y-1">
                    <div>Entity: DR.HARSH DIET &amp; NUTRI CLINIC</div>
                    <div>Visit: {apt.id} · Ref: {apt.paymentReference}</div>
                    <div>Practitioner: {apt.practitionerLabel}</div>
                    <div>Paid Advance: {formatInrFromPaise(apt.advancePaidPaise)}</div>
                  </div>
                  <Button
                    variant="outline"
                    disabled={isSubmitting || !taxGate.allowed}
                    title="Credit notes require a verified invoice and tax settings"
                    onClick={() =>
                      handleDispatchBackendMutation(
                        `/api/v1/invoices/${apt.id}/credit-note`,
                        'inv_cn'
                      )
                    }
                  >
                    Issue Consultation Credit Note
                  </Button>
                </section>
              ))}
            </div>
          </div>
        )}

        {subView === 'staff' && (
          <div className="space-y-6">
            <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#082447] flex items-center gap-2">
                    <BadgePercent className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                    <span>Lawful Non-Clinical Staff Targets &amp; Tips Guardrail (POL-07)</span>
                  </h2>
                  <p className="text-xs text-[#334E68]">
                    Targets and tips may reward hospitality, turnaround, and attendance only — never unnecessary medical tests or prescriptions.
                  </p>
                </div>
                <StatusChip
                  tone={incentiveGate.allowed ? 'success' : 'danger'}
                  label={incentiveGate.code}
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#334E68]">
                <input
                  type="checkbox"
                  checked={incentiveClinicalTest}
                  onChange={(e) => setIncentiveClinicalTest(e.target.checked)}
                  className="h-4 w-4 rounded border-[#D8D0BE]"
                />
                <span>
                  Simulate disallowed rule (tie staff bonus to lab test upsell volume)
                </span>
              </label>

              <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-3 text-xs text-[#334E68]">
                {incentiveGate.reason}
              </div>
            </section>

            <TableCard
              title="Staff Permission Presets &amp; Shift Attendance"
              subtitle="Five role presets + active branch shift log."
              rightMeta={`${SYNTHETIC_ATTENDANCE.length} Active Shifts`}
            >
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-6">Staff Ref</th>
                    <th className="py-2.5 px-4">Role / Preset</th>
                    <th className="py-2.5 px-4">Branch</th>
                    <th className="py-2.5 px-6">Shift Window &amp; Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {SYNTHETIC_ATTENDANCE.map((s) => (
                    <tr key={s.staffId} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6 font-mono text-[#082447]">{s.staffId}</td>
                      <td className="py-3 px-4 font-semibold text-[#082447]">
                        {s.role}
                      </td>
                      <td className="py-3 px-4">
                        {BRANCH_DEFINITIONS.find((b) => b.id === s.branch)?.locality}
                      </td>
                      <td className="py-3 px-6 font-mono text-[#334E68]">
                        {s.shift} · {s.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableCard>
          </div>
        )}

        {subView === 'reports' && (
          <TableCard
            title="Payment Reconciliation, Revenue &amp; Practitioner Settlements (Non-PHI)"
            subtitle="Separates PG{YYMMDD}_{12 HEX} gateway references from LEGACY-PATHLAB records in integer paise."
            rightMeta={`${appointments.length + orders.length} Ledger Entries`}
          >
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-6">Record &amp; Stream</th>
                  <th className="py-2.5 px-4">Payment Reference</th>
                  <th className="py-2.5 px-4">Ref Classification</th>
                  <th className="py-2.5 px-6 text-right">Paid / Total (INR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {appointments.map((apt) => (
                  <tr key={apt.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-mono text-[#082447]">
                      {apt.id} · {apt.invoiceType}
                    </td>
                    <td className="py-3 px-4 font-mono">{apt.paymentReference}</td>
                    <td className="py-3 px-4">
                      <StatusChip
                        tone={
                          isCashfreeStandardReference(apt.paymentReference)
                            ? 'success'
                            : 'navy'
                        }
                        label={
                          isCashfreeStandardReference(apt.paymentReference)
                            ? 'Cashfree PG Std'
                            : 'Legacy PATHLAB Ref'
                        }
                      />
                    </td>
                    <td className="py-3 px-6 text-right font-mono font-bold text-[#082447]">
                      {formatInrFromPaise(apt.advancePaidPaise)} /{' '}
                      {formatInrFromPaise(apt.amountPaise)}
                    </td>
                  </tr>
                ))}
                {orders.map((ord) => (
                  <tr key={ord.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-mono text-[#082447]">
                      {ord.id} · {ord.invoiceType}
                    </td>
                    <td className="py-3 px-4 font-mono">{ord.paymentReference}</td>
                    <td className="py-3 px-4">
                      <StatusChip
                        tone={
                          isCashfreeStandardReference(ord.paymentReference)
                            ? 'success'
                            : 'navy'
                        }
                        label={
                          isCashfreeStandardReference(ord.paymentReference)
                            ? 'Cashfree PG Std'
                            : 'Legacy PATHLAB Ref'
                        }
                      />
                    </td>
                    <td className="py-3 px-6 text-right font-mono font-bold text-[#082447]">
                      {formatInrFromPaise(ord.paidPaise)} /{' '}
                      {formatInrFromPaise(ord.amountPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableCard>
        )}

        {subView === 'settings' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-[#082447] flex items-center gap-2">
                    <Settings className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                    <span>Versioned Branch Policy Settings (Optimistic Lock)</span>
                  </h2>
                  <span className="font-mono font-bold text-[#082447]">
                    v{branchSettings.version}
                  </span>
                </div>

                <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 space-y-1.5 font-mono text-[#334E68]">
                  <div>Brand: {ORGANIZATION_PROFILE.legalDisplayName}</div>
                  <div>
                    Reminder Policy: {branchSettings.reminderLeadMinutes}m +{' '}
                    {branchSettings.liveQueueUpdateMinutes}m queue update
                  </div>
                  <div>
                    Delay Threshold: {branchSettings.delayAlertThresholdMinutes} mins
                  </div>
                  <div>
                    Owner Approval Recorded:{' '}
                    {branchSettings.ownerApprovalRecorded ? 'YES' : 'NO (BLOCKED)'}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    onClick={() =>
                      handleUpdateSettingsVersion({
                        delayAlertThresholdMinutes:
                          branchSettings.delayAlertThresholdMinutes === 15 ? 20 : 15,
                      })
                    }
                  >
                    Toggle Delay Threshold (15m / 20m)
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() =>
                      handleUpdateSettingsVersion({
                        ownerApprovalRecorded: !branchSettings.ownerApprovalRecorded,
                      })
                    }
                  >
                    Toggle Owner Sign-Off
                  </Button>
                </div>
              </section>

              <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4 text-xs">
                <h2 className="text-base font-bold text-[#082447] flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                  <span>Fail-Closed Feature Flags &amp; Provider Circuit Breakers</span>
                </h2>
                <div className="space-y-2">
                  {Object.values(FEATURE_FLAGS).map((flag) => (
                    <div
                      key={flag.key}
                      className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-semibold text-[#082447]">{flag.label}</div>
                        <div className="text-[11px] text-[#4A5D75]">
                          {flag.reason} · {flag.envVarName}
                        </div>
                      </div>
                      <StatusChip
                        tone={flag.enabled ? 'success' : 'danger'}
                        label={flag.enabled ? 'Enabled' : 'Disabled'}
                      />
                    </div>
                  ))}
                </div>
              </section>
            </div>

            <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1 text-xs">
                <div className="font-bold text-sm text-[#082447] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                  <span>
                    Circuit Breakers ({CIRCUIT_BREAKER_DEFAULTS.length}) · Architecture Blueprint &amp; Master Blockers
                  </span>
                </div>
                <p className="text-[#334E68]">
                  Audit logs, R1–R7 scenario proofs, 9-phase roadmap, and 8-phase workflow remain linked cleanly inside the workspace.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <Button
                  variant="outline"
                  onClick={() => onNavigate('/admin/architecture')}
                >
                  Architecture Blueprint
                </Button>
                <Button variant="primary" onClick={() => onNavigate('/admin/rules')}>
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  <span>Rules &amp; Blockers</span>
                </Button>
              </div>
            </section>
          </div>
        )}
      </ScreenStateShell>
    </div>
  );
}
