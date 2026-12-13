import { useState } from 'react';
import { apiClient } from '../api/apiClient';
import { StatusChip } from '../components/shared/StatusChip';
import { TableCard } from '../components/shared/TableCard';
import { canExportCsv } from '../core/auth';
import {
  AppStructuredError,
  createCorrelationId,
  createStructuredError,
} from '../core/errors';
import {
  CATALOGUE_CATEGORIES,
  CENTRAL_CATALOGUE_ITEMS,
  CentralCatalogueCategory,
  CentralCatalogueItem,
  filterCentralCatalogue,
  formatCataloguePrice,
} from '../modules/centralCatalogue';
import { BRANCH_DEFINITIONS } from '../modules/moduleRegistry';
import { formatQueueToken, PAYMENT_MODE_LABELS } from '../modules/policyEngine';
import {
  formatInrFromPaise,
  formatKolkataDateTime,
  isCashfreeStandardReference,
} from '../modules/sharedPolicies';
import {
  BranchId,
  PaymentAllocationMode,
  RoleDefinition,
  UserRole,
} from '../types/domain';

interface OperationsScreenProps {
  activeBranchScope: 'ALL' | BranchId;
  activeRole: RoleDefinition;
  catalogueItems?: readonly CentralCatalogueItem[];
}

export function OperationsScreen({
  activeBranchScope,
  activeRole,
  catalogueItems = CENTRAL_CATALOGUE_ITEMS,
}: OperationsScreenProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [posCategory, setPosCategory] = useState<'ALL' | CentralCatalogueCategory>('ALL');
  const [entityView, setEntityView] = useState<'BOTH' | 'APPOINTMENTS' | 'ORDERS'>('BOTH');
  const [scheduleMode, setScheduleMode] = useState<'LIST' | 'CALENDAR'>('LIST');
  const [gatewayError, setGatewayError] = useState<AppStructuredError | null>(null);
  const [csvPreviewStatus, setCsvPreviewStatus] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const exportAllowed = canExportCsv(activeRole.role);

  const query = searchTerm.trim().toLowerCase();

  const branchAppointments = apiClient.getSyntheticAppointments(
    activeBranchScope,
    activeRole.role
  );
  const branchOrders = apiClient.getSyntheticDiagnosticOrders(
    activeBranchScope,
    activeRole.role
  );

  const filteredAppointments = branchAppointments.filter((apt) => {
    return (
      !query ||
      apt.id.toLowerCase().includes(query) ||
      apt.patientRef.toLowerCase().includes(query) ||
      apt.paymentReference.toLowerCase().includes(query) ||
      apt.practitionerLabel.toLowerCase().includes(query)
    );
  });

  const filteredOrders = branchOrders.filter((ord) => {
    return (
      !query ||
      ord.id.toLowerCase().includes(query) ||
      ord.patientRef.toLowerCase().includes(query) ||
      ord.paymentReference.toLowerCase().includes(query) ||
      ord.panelTitle.toLowerCase().includes(query)
    );
  });

  const getBranchLocality = (branchId: BranchId) =>
    BRANCH_DEFINITIONS.find((b) => b.id === branchId)?.locality ?? branchId;

  const handleTestFailClosedGateway = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setGatewayError(null);
    setCsvPreviewStatus(null);
    try {
      const targetBranch =
        activeBranchScope === 'ALL' ? BranchId.JHOTWARA : activeBranchScope;
      const result = await apiClient.submitAppointment({
        context: {
          orgId: 'org-precure-healthcare',
          branchId: targetBranch,
          assignedBranchId: targetBranch,
          channel: 'PUBLIC_WEB',
          actorRole: activeRole.role,
          idempotencyKey: createCorrelationId('idem_ui'),
        },
        patientId: 'SYN-PAT-TEST',
        practitionerId: 'res-syn-01',
        slotStartIso: '2026-12-12T06:00:00.000Z',
        durationMinutes: 30,
        paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_30,
        rebookingAfter30DaysConsent: true,
      });
      if (!result.ok) {
        setGatewayError(result.error);
      } else {
        setCsvPreviewStatus(`Mutation dispatched (Correlation: ${result.correlationId}).`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDownloadSafeCsv = () => {
    if (!exportAllowed || isExporting) return;
    setIsExporting(true);
    setGatewayError(null);
    setCsvPreviewStatus(null);
    try {
      const result = apiClient.exportSafeSyntheticLedgerCsv(
        activeBranchScope,
        activeRole.role
      );
      if (!result.ok) {
        setGatewayError(result.error);
        return;
      }
      const blob = new Blob([result.data], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `precure_synthetic_${activeBranchScope}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setCsvPreviewStatus(
        `Exported RFC-4180 formula-safe synthetic CSV (${result.correlationId}).`
      );
    } catch {
      setGatewayError(
        createStructuredError({
          code: 'INTERNAL_ERROR',
          httpStatus: 500,
          safeMessage: 'Browser failed to trigger synthetic CSV download.',
          retryable: true,
        })
      );
    } finally {
      setIsExporting(false);
    }
  };

  const scopeEmptyLabel =
    activeBranchScope === 'ALL' ? 'Both Jaipur Branches' : getBranchLocality(activeBranchScope);

  const collectedTotalPaise =
    filteredAppointments.reduce((sum, a) => sum + a.advancePaidPaise, 0) +
    filteredOrders.reduce((sum, o) => sum + o.paidPaise, 0);

  const filteredPosCatalogue = filterCentralCatalogue({
    items: catalogueItems,
    branchScope: activeBranchScope,
    category: posCategory,
    searchQuery: searchTerm,
  });

  const handleVerifyPosCatalogueItem = async (item: CentralCatalogueItem) => {
    if (isSubmitting || item.availabilityStatus === 'UNVERIFIED_AVAILABILITY') return;
    setIsSubmitting(true);
    setGatewayError(null);
    setCsvPreviewStatus(null);
    try {
      const targetBranch =
        activeBranchScope === 'ALL' ? item.branches[0] : activeBranchScope;
      const posPaymentMode =
        activeRole.role === UserRole.STAFF ||
        activeRole.role === UserRole.ADMIN ||
        activeRole.role === UserRole.SUPER_ADMIN
          ? PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH
          : PaymentAllocationMode.CASHFREE_ONLINE_30;

      if (item.stream === 'CLINICAL_CONSULTATION') {
        const result = await apiClient.submitAppointment({
          context: {
            orgId: 'org-precure-healthcare',
            branchId: targetBranch,
            assignedBranchId: targetBranch,
            channel: 'STAFF_PORTAL',
            actorRole: activeRole.role,
            idempotencyKey: createCorrelationId('pos_apt'),
          },
          patientId: 'SYN-PAT-POS',
          practitionerId:
            targetBranch === BranchId.VAISHALI_NAGAR ? 'res-syn-03' : 'res-syn-01',
          slotStartIso: '2026-12-13T04:00:00.000Z',
          durationMinutes: 30,
          paymentMode: posPaymentMode,
          rebookingAfter30DaysConsent: true,
        });
        if (!result.ok) {
          setGatewayError(result.error);
        } else {
          setCsvPreviewStatus(
            `POS consultation order verified for ${item.title} (${result.correlationId}).`
          );
        }
      } else {
        const result = await apiClient.submitDiagnosticOrder({
          context: {
            orgId: 'org-precure-healthcare',
            branchId: targetBranch,
            assignedBranchId: targetBranch,
            channel: 'STAFF_PORTAL',
            actorRole: activeRole.role,
            idempotencyKey: createCorrelationId('pos_ord'),
          },
          patientId: 'SYN-PAT-POS',
          labResourceId: 'res-syn-04',
          panelCodes: [item.id],
          collectionWindowIso: '2026-12-13T04:00:00.000Z',
          durationMinutes: 30,
          paymentMode: posPaymentMode,
        });
        if (!result.ok) {
          setGatewayError(result.error);
        } else {
          setCsvPreviewStatus(
            `POS diagnostic order verified for ${item.title} (${result.correlationId}).`
          );
        }
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[#E2DDD0] bg-white p-4">
          <div className="text-xs text-[#4A5D75]">Synthetic Queue &amp; Visits</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#082447]">
            {filteredAppointments.length} Active Slots
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DDD0] bg-white p-4">
          <div className="text-xs text-[#4A5D75]">Synthetic Lab Orders</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#082447]">
            {filteredOrders.length} Diagnostic Orders
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DDD0] bg-white p-4">
          <div className="text-xs text-[#4A5D75]">Synthetic Collected (INR)</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#082447]">
            {formatInrFromPaise(collectedTotalPaise)}
          </div>
        </div>
      </div>

      <section className="border border-[#E2DDD0] bg-white rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#082447]">
              Appointments vs. Diagnostic Orders (Synthetic Preview)
            </h1>
            <p className="mt-1 text-xs text-[#334E68]">
              Integer paise INR formatting · UTC storage rendered in Asia/Kolkata (IST) · PG/Legacy references · Viewing as{' '}
              <strong className="font-medium text-[#082447]">{activeRole.label}</strong>
              {activeRole.role === UserRole.PATIENT
                ? ' (production records strictly isolated to own & authorized family profiles).'
                : '.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter ID, test, package or PG ref..."
              aria-label="Filter synthetic appointments, orders, and POS catalogue"
              className="w-60 min-h-[40px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-1.5 text-xs text-[#082447] placeholder:text-[#4A5D75]"
            />
            <button
              type="button"
              disabled={!exportAllowed || isExporting}
              title={
                !exportAllowed
                  ? `CSV ledger export is unavailable for ${activeRole.label}; requires Super Admin, Admin, or authorized Staff.`
                  : 'Download RFC-4180 formula-safe synthetic CSV'
              }
              onClick={handleDownloadSafeCsv}
              className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-[#082447] bg-white border border-[#D8D0BE] rounded-xl hover:bg-[#F3EFE4] transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {isExporting
                ? 'Exporting CSV...'
                : exportAllowed
                  ? 'Export Safe CSV'
                  : 'CSV Restricted'}
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleTestFailClosedGateway}
              className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-white bg-[#082447] rounded-xl hover:bg-[#0D3466] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-wait"
            >
              {isSubmitting ? 'Verifying API...' : 'Verify Fail-Closed API'}
            </button>
            <div className="flex items-center gap-1 p-1 bg-[#F3EFE4] rounded-xl border border-[#E2DDD0]">
              {(['LIST', 'CALENDAR'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setScheduleMode(mode)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    scheduleMode === mode
                      ? 'bg-[#082447] text-white'
                      : 'text-[#082447] hover:bg-white/60'
                  }`}
                >
                  {mode === 'LIST' ? 'List View' : '30m Calendar'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#F3EFE4] rounded-xl border border-[#E2DDD0]">
              {(['BOTH', 'APPOINTMENTS', 'ORDERS'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setEntityView(tab)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    entityView === tab
                      ? 'bg-white text-[#082447] shadow-xs'
                      : 'text-[#334E68] hover:text-[#082447]'
                  }`}
                >
                  {tab === 'BOTH' ? 'Both' : tab === 'APPOINTMENTS' ? 'Appointments' : 'Orders'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {(gatewayError || csvPreviewStatus) && (
          <div className="mt-4 pt-4 border-t border-[#E2DDD0] flex flex-col gap-1 text-xs">
            {gatewayError && (
              <div className="text-[#7F1D1D] font-mono">
                [{gatewayError.code} · HTTP {gatewayError.httpStatus} · {gatewayError.correlationId}]{' '}
                <span className="font-sans text-[#334E68]">{gatewayError.safeMessage}</span>
              </div>
            )}
            {csvPreviewStatus && <div className="text-[#082447]">{csvPreviewStatus}</div>}
          </div>
        )}
      </section>

      {scheduleMode === 'CALENDAR' && (
        <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#082447]">
                30-Minute IST Window Grid (List Fallback Active Below)
              </h2>
              <p className="text-xs text-[#4A5D75]">
                Calendar windows grouped by Asia/Kolkata 30-minute capacity slots; non-reusable T-01+ queue tokens.
              </p>
            </div>
            <span className="text-xs font-mono text-[#7A5912]">IST Timezone</span>
          </div>

          {filteredAppointments.length === 0 ? (
            <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-6 text-xs text-[#4A5D75]">
              No scheduled 30-minute appointment windows match {scopeEmptyLabel}.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {filteredAppointments.map((apt) => (
                <div
                  key={apt.id}
                  className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 font-mono font-semibold text-[#082447]">
                    <span>{formatKolkataDateTime(apt.slotStartUtcIso)}</span>
                    <span>{formatQueueToken(apt.queueSequence)}</span>
                  </div>
                  <div className="font-semibold text-[#082447]">{apt.practitionerLabel}</div>
                  <div className="text-[#334E68]">
                    {getBranchLocality(apt.branchId)} · {apt.patientRef}
                  </div>
                  <div className="pt-2 border-t border-[#E2DDD0] flex items-center justify-between font-mono text-[#082447]">
                    <span>{apt.status}</span>
                    <span>{formatInrFromPaise(apt.advancePaidPaise)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {(entityView === 'BOTH' || entityView === 'APPOINTMENTS') && (
        <TableCard
          title="Clinical & Nutrition Appointments (Consultation Invoice Stream)"
          subtitle="30-min windows · monotonic non-reusable queue sequence per doctor/IST date · integer paise snapshot"
          rightMeta={`${filteredAppointments.length} Synthetic Records`}
          isEmpty={filteredAppointments.length === 0}
          emptyMessage={`No synthetic appointments match the current branch scope (${scopeEmptyLabel}) and search filter.`}
        >
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-6 whitespace-nowrap">Appointment & Queue</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Jaipur Branch</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Practitioner</th>
                <th className="py-2.5 px-4 whitespace-nowrap">IST Slot (UTC Stored)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Payment & PG Ref</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Paid / Total (INR)</th>
                <th className="py-2.5 px-6 whitespace-nowrap">30-Day Rebook Gate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredAppointments.map((apt) => (
                <tr key={apt.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-6 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                    {apt.id} · {formatQueueToken(apt.queueSequence)}
                    <span className="block text-[11px] text-slate-500">
                      {apt.patientRef} · {apt.kolkataBusinessDate}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                    {getBranchLocality(apt.branchId)}
                  </td>
                  <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                    {apt.practitionerLabel}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {formatKolkataDateTime(apt.slotStartUtcIso)}
                    <span className="block text-[11px] text-slate-400">{apt.slotStartUtcIso}</span>
                  </td>
                  <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                    {PAYMENT_MODE_LABELS[apt.paymentMode]}
                    <span className="block text-[11px] font-mono text-slate-500">
                      {apt.paymentReference} (
                      {isCashfreeStandardReference(apt.paymentReference) ? 'PG Std' : 'Legacy Ref'})
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                    {formatInrFromPaise(apt.advancePaidPaise)} / {formatInrFromPaise(apt.amountPaise)}
                    <span className="block text-[11px] text-slate-500">{apt.invoiceType}</span>
                  </td>
                  <td className="py-3 px-6 text-slate-600 whitespace-nowrap">
                    {apt.rebookingAfter30DaysConsent && apt.clinicianApprovedAppropriate
                      ? 'Consent + Clinician Approved'
                      : 'Consent / Approval Required'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableCard>
      )}

      {(entityView === 'BOTH' || entityView === 'ORDERS') && (
        <TableCard
          title="Diagnostic Laboratory Orders (Diagnostic Invoice Stream)"
          subtitle="Unified lab workflow (reuses existing PATHLAB systems) · separate diagnostic invoicing & integer paise snapshots"
          rightMeta={`${filteredOrders.length} Synthetic Records`}
          isEmpty={filteredOrders.length === 0}
          emptyMessage={`No synthetic diagnostic orders match the current branch scope (${scopeEmptyLabel}) and search filter.`}
        >
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-6 whitespace-nowrap">Order ID</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Jaipur Branch</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Diagnostic Panel</th>
                <th className="py-2.5 px-4 whitespace-nowrap">IST Window & PG Ref</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Paid / Total (INR)</th>
                <th className="py-2.5 px-6 whitespace-nowrap">Order & Report State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredOrders.map((ord) => (
                <tr key={ord.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-6 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                    {ord.id}
                    <span className="block text-[11px] text-slate-500">
                      {ord.patientRef} · {ord.kolkataBusinessDate}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                    {getBranchLocality(ord.branchId)}
                  </td>
                  <td className="py-3 px-4 text-slate-800 font-medium">
                    {ord.panelTitle}
                    <span className="block text-[11px] font-normal text-slate-500">
                      {ord.labResourceLabel} · {ord.corporateBillingAccount ?? 'Self-Pay'}
                    </span>
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                    {formatKolkataDateTime(ord.collectionWindowUtcIso)}
                    <span className="block text-[11px] text-slate-500">
                      {ord.paymentReference} (
                      {isCashfreeStandardReference(ord.paymentReference) ? 'PG Std' : 'Legacy Ref'})
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                    {formatInrFromPaise(ord.paidPaise)} / {formatInrFromPaise(ord.amountPaise)}
                    <span className="block text-[11px] text-slate-500">{ord.invoiceType}</span>
                  </td>
                  <td className="py-3 px-6 text-slate-700 whitespace-nowrap">
                    {ord.status} · {ord.reportState}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableCard>
      )}

      <TableCard
        title="Central Branch Catalogue & POS Desk Rate Lookup"
        subtitle="Reuses the single central catalogue (src/modules/centralCatalogue.ts) across public website, booking, POS, and admin."
        rightMeta={`${filteredPosCatalogue.length} Catalogue Items`}
        isEmpty={filteredPosCatalogue.length === 0}
        emptyMessage={`No central catalogue services match "${searchTerm}" within ${scopeEmptyLabel}.`}
      >
        <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/50 flex flex-wrap items-center gap-1.5">
          {CATALOGUE_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setPosCategory(cat.id)}
              className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                posCategory === cat.id
                  ? 'bg-[#082447] text-white border-[#082447]'
                  : 'bg-white text-[#334E68] border-[#D8D0BE] hover:bg-[#F3EFE4]'
              }`}
            >
              {cat.shortLabel}
            </button>
          ))}
        </div>

        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Code &amp; Service / Package</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Branch Coverage</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Invoice Stream</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Rate (INR / Enquiry)</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Readiness &amp; Flags</th>
              <th className="py-2.5 px-6 text-right whitespace-nowrap">POS Desk Check</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {filteredPosCatalogue.map((item) => {
              const isUnverifiedAvail = item.availabilityStatus === 'UNVERIFIED_AVAILABILITY';
              return (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-6 text-slate-900">
                    <div className="font-mono text-[11px] text-slate-500">{item.id}</div>
                    <div className="font-semibold text-[#082447]">{item.title}</div>
                    {item.clarificationNote && (
                      <div className="mt-0.5 text-[11px] text-[#8A4B08]">
                        {item.clarificationNote}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                    {item.branches.map((b) => getBranchLocality(b)).join(' · ')}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                    {item.stream}
                  </td>
                  <td className="py-3 px-4 font-mono font-semibold text-[#082447] whitespace-nowrap">
                    {formatCataloguePrice(item.pricePaise)}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex flex-wrap gap-1.5">
                      {item.isOutsourced && (
                        <StatusChip tone="warning" label="Outsourced Service" />
                      )}
                      {isUnverifiedAvail ? (
                        <StatusChip tone="danger" label="Availability Unverified" />
                      ) : item.publishedToLiveProd ? (
                        <StatusChip tone="success" label="Confirmed Live" />
                      ) : (
                        <StatusChip tone="neutral" label="Confirm Before Publishing" />
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-6 text-right whitespace-nowrap">
                    <button
                      type="button"
                      disabled={isSubmitting || isUnverifiedAvail}
                      title={
                        isUnverifiedAvail
                          ? 'Blocked: PFT availability and fee unverified.'
                          : 'Test POS fail-closed order validation against central policy engine'
                      }
                      onClick={() => handleVerifyPosCatalogueItem(item)}
                      className="min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg border border-[#082447] text-[#082447] hover:bg-[#082447] hover:text-white transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      {isUnverifiedAvail ? 'Unavailable' : 'Verify POS Order'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableCard>
    </div>
  );
}
