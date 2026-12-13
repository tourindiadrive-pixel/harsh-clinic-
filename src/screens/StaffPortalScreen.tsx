import { getEndpointContract } from '../modules/apiContracts';
import { useOperationKey } from '../core/useOperationKey';
import { patientsAhead, queueState, type QueueUpdates } from '../modules/queueSnapshot';
import { useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CalendarPlus,
  CheckCircle2,
  Forward,
  PauseCircle,
  Play,
  ShieldAlert,
  UserCheck,
  UserX,
} from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { Button } from '../components/shared/Button';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import { TableCard } from '../components/shared/TableCard';
import { AppStructuredError } from '../core/errors';
import {
  evaluateQueueTransition,
  QueueWorkflowState,
  reserveSlotViaUnifiedEngine,
  selectNextEligibleQueuePatient,
} from '../modules/appWorkflows';
import {
  bookingResources,
  CENTRAL_CATALOGUE_ITEMS,
  CentralCatalogueItem,
  formatCataloguePrice,
} from '../modules/centralCatalogue';
import { BRANCH_DEFINITIONS, SYNTHETIC_RESOURCES } from '../modules/moduleRegistry';
import {
  evaluateDelayEvent,
  evaluateDoctorUnavailableAction,
  formatQueueToken,
} from '../modules/policyEngine';
import { buildBookingDetailPath, ScreenRegistryEntry } from '../modules/screenRegistry';
import {
  formatInrFromPaise,
  formatKolkataDateTime,
  upcomingClinicDates,
} from '../modules/sharedPolicies';
import {
  AppointmentStatus,
  BranchId,
  PaymentAllocationMode,
  ResourceCategory,
  RoleDefinition,
  UserRole,
} from '../types/domain';

interface StaffPortalScreenProps {
  queueStates: QueueUpdates;
  setQueueStates: React.Dispatch<React.SetStateAction<QueueUpdates>>;
  route: ScreenRegistryEntry;
  subView: 'bookings' | 'queue';
  catalogueItems?: readonly CentralCatalogueItem[];
  activeBranchScope: 'ALL' | BranchId;
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
}

export function StaffPortalScreen({
  queueStates,
  setQueueStates,
  route,
  subView,
  catalogueItems = CENTRAL_CATALOGUE_ITEMS,
  activeBranchScope,
  activeRole,
  onSelectRole,
  onNavigate,
}: StaffPortalScreenProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState<'LIST' | 'CALENDAR'>('LIST');
  const [manualServiceId, setManualServiceId] = useState(
    catalogueItems[0]?.id ?? 'SRV-DIET-01'
  );
  const [manualPatientRef, setManualPatientRef] = useState('SYN-PAT-DESK-01');
  const [manualResourceId, setManualResourceId] = useState(
    SYNTHETIC_RESOURCES[0].id
  );
  const [manualPaymentMode, setManualPaymentMode] = useState<PaymentAllocationMode>(
    PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH
  );
  const [delayMinutes, setDelayMinutes] = useState(20);
  const [delayThresholdConfigured, setDelayThresholdConfigured] = useState(false);
  const [queueAuditReason, setQueueAuditReason] = useState('');
  const [unavailableIds, setUnavailableIds] = useState<string[]>([]);
  const [practitionerId, setPractitionerId] = useState('');
  const practitioners = SYNTHETIC_RESOURCES.filter(r => r.category !== ResourceCategory.LAB_RESOURCE &&
    (activeBranchScope === 'ALL' || r.branchId === activeBranchScope));
  const practitioner = practitioners.find(r => r.id === practitionerId);
  const unavailable = practitioner && unavailableIds.includes(practitioner.id);

  const [gatewayError, setGatewayError] = useState<AppStructuredError | null>(null);
  const [verifiedSuccess, setVerifiedSuccess] = useState<string | null>(null);
  const [deskInfoNotice, setDeskInfoNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const appointments = apiClient.getSyntheticAppointments(
    activeBranchScope,
    activeRole.role
  );

  const query = subView === 'bookings' ? searchTerm.trim().toLowerCase() : '';
  const filtered = appointments.filter(
    (a) =>
      !query ||
      a.id.toLowerCase().includes(query) ||
      a.patientRef.toLowerCase().includes(query) ||
      a.practitionerLabel.toLowerCase().includes(query)
  );

  const getRowState = (id: string, status: AppointmentStatus): QueueWorkflowState => {
    return queueStates[id] ?? queueState(status);
  };

  const handleManualCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setGatewayError(null);
    setVerifiedSuccess(null);
    setDeskInfoNotice(null);

    try {
      const item = manualSelectedItem;
      if (!manualResource) {
        setDeskInfoNotice('No matching resource at this branch. Select another service.');
        return;
      }
      if (unavailableIds.includes(manualResource.id)) {
        setDeskInfoNotice('Choose an available practitioner.');
        return;
      }
      const targetBranch = manualResource.branchId;
      const slotStartUtcIso = `${upcomingClinicDates()[0].datePrefix}T04:00:00.000Z`;
      const res = await reserveSlotViaUnifiedEngine({
        channel: 'STAFF_PORTAL',
        actorRole: activeRole.role,
        branchId: targetBranch,
        assignedBranchId: activeBranchScope === 'ALL' ? targetBranch : activeBranchScope,
        item,
        resourceId: manualResource.id,
        patientId: manualPatientRef,
        slotStartUtcIso,
        durationMinutes: 30,
        paymentMode: manualPaymentMode,
        rebookingAfter30DaysConsent: false,
        idempotencyKey: reservationKey({ slotStartUtcIso, targetBranch, service: item.id, resource: manualResource.id, manualPatientRef, manualPaymentMode }),
      });
      if (!res.ok) {
        setGatewayError(res.error);
      } else {
        setVerifiedSuccess(
          `Manual booking request received. Verify appointment status (${res.correlationId}).`
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const transitionKey = useOperationKey('queue');
  const handleQueueTransition = async (
    id: string,
    fromState: QueueWorkflowState,
    toState: QueueWorkflowState,
    actionLabel: string
  ) => {
    if (isSubmitting) return;
    setGatewayError(null);
    setVerifiedSuccess(null);
    setDeskInfoNotice(null);

    const check = evaluateQueueTransition({
      fromState,
      toState,
      actorRole: activeRole.role,
      auditReason: queueAuditReason,
    });
    if (!check.allowed) {
      setDeskInfoNotice(`[${check.code}] ${check.reason}`);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiClient.requestWithTimeout(
        toState === 'CHECKED_IN' && fromState === 'WAITING'
          ? `/api/v1/appointments/${encodeURIComponent(id)}/check-in`
          : `/api/v1/staff/queue/${encodeURIComponent(id)}/transition`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          idempotencyKey: transitionKey({id,fromState,toState,reason: queueAuditReason.trim()}),
          body: JSON.stringify({
            fromState,
            toState,
            auditReason: queueAuditReason.trim() || undefined,
          }),
        }
      );
      if (!res.ok) {
        setGatewayError(res.error);
        setDeskInfoNotice(
          `Transition ${actionLabel} (${fromState} -> ${toState}) validated against queue rules, but durable persistence failed closed; queue state remains unchanged.`
        );
        return;
      }
      if (!res.data || typeof res.data !== 'object' || !('state' in res.data) || res.data.state !== toState) {
        setDeskInfoNotice('Queue transition not confirmed. Check the desk snapshot before retrying.');
        return;
      }
      setQueueStates((prev) => ({ ...prev, [id]: toState }));
      setQueueAuditReason('');
      setVerifiedSuccess(
        `${actionLabel} confirmed (${fromState} -> ${toState}).`
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAtomicCallNext = async () => {
    const queueCandidates = appointments.filter(apt => !practitioner || apt.practitionerId === practitioner.id).map((apt) => ({
      id: apt.id,
      queueSequence: apt.queueSequence,
      state: getRowState(apt.id, apt.status),
    }));
    if (new Set(appointments.map(a => a.practitionerId)).size > 1 && !practitioner) {
      setDeskInfoNotice('Choose a practitioner before calling the next token.');
      return;
    }
    const nextCandidate = selectNextEligibleQueuePatient(queueCandidates);
    if (!nextCandidate) {
      setDeskInfoNotice(
        'No eligible CHECKED_IN or WAITING patients remain in the current branch queue.'
      );
      return;
    }
    await handleQueueTransition(
      nextCandidate.id,
      nextCandidate.state,
      'CALLED',
      `Atomic Call Next (${formatQueueToken(nextCandidate.queueSequence)})`
    );
  };

  const handleToggleDoctorUnavailable = async () => {
    if (!practitioner || isSubmitting || unavailable) return;
    setGatewayError(null);
    setVerifiedSuccess(null);
    setDeskInfoNotice(null);
    setIsSubmitting(true);
    try {
      const res = await apiClient.requestWithTimeout(
        '/api/v1/staff/practitioners/unavailable',
        {
          method: 'POST',
          idempotencyKey: transitionKey({ unavailable: practitioner.id }),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ practitionerId: practitioner.id, branchId: practitioner.branchId }),
        }
      );
      if (!res.ok) {
        setGatewayError(res.error);
        setDeskInfoNotice(
          'Doctor unavailability lock & patient notification batch awaits FastAPI persistence; live schedule was not altered.'
        );
        return;
      }
      setUnavailableIds(previous => [...previous, practitioner.id]);
      setVerifiedSuccess('Unavailability request received. Check the schedule and notification status separately.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const delayEval = evaluateDelayEvent({
    actualDelayMinutes: delayMinutes,
    configuredThresholdMinutes: 15,
    thresholdConfiguredByOwner: delayThresholdConfigured,
  });

  const unavailableCashPreview = evaluateDoctorUnavailableAction({
    unavailableMarkedAtUtc: '2026-12-12T04:00:00.000Z',
    nowUtc: '2026-12-12T10:00:00.000Z',
    chosenAction: null,
    lockAcquired: true,
    existingActionCompleted: null,
    paymentMode: PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH,
    hasVerifiedPayoutDetails: false,
  });

  const reservationKey = useOperationKey('desk');
  const manualItems = catalogueItems.filter(item =>
    getEndpointContract(item.stream === 'DIAGNOSTIC_LAB' ? 'API-04' : 'API-03')?.allowedRoles.includes(activeRole.role) &&
    item.availabilityStatus !== 'UNVERIFIED_AVAILABILITY' && bookingResources(item, activeBranchScope).length > 0
  );
  const manualSelectedItem = manualItems.find(item => item.id === manualServiceId) ?? manualItems[0];
  const eligibleManualResources = manualSelectedItem ? bookingResources(manualSelectedItem, activeBranchScope) : [];
  const manualResource = eligibleManualResources.find(r => r.id === manualResourceId) ?? eligibleManualResources[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#7A5912]">
            Front Desk Operations · Unified Reservation Engine · Non-Reusable T-01+ Tokens
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#082447]">
            {route.title}
          </h1>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant={subView === 'bookings' ? 'primary' : 'outline'}
            onClick={() => onNavigate('/staff/bookings')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Bookings Desk
          </Button>
          <Button
            variant={subView === 'queue' ? 'primary' : 'outline'}
            onClick={() => onNavigate('/staff/queue')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Queue Desk
          </Button>
          <Button
            variant="outline"
            onClick={() => onNavigate('/admin/pos')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Desk POS
          </Button>
          <Button
            variant="gold"
            onClick={() => onNavigate('/display/queue')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Queue TV Display
          </Button>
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
        infoNotice={deskInfoNotice}
      >
        {subView === 'bookings' ? (
          <>
            <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-[#082447]">
                    Manual / Walk-In Desk Booking (Same Unified Reservation Engine)
                  </h2>
                  <p className="text-xs text-[#334E68]">
                    Reuses central catalogue pricing and the exact same server reservation engine as public web checkout; authorized Staff can record counter cash.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search ID, patient ref, doctor..."
                    aria-label="Search staff bookings"
                    className="w-56 min-h-[40px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 text-xs text-[#082447]"
                  />
                  <div className="flex items-center gap-1 p-1 bg-[#F3EFE4] rounded-xl border border-[#E2DDD0]">
                    {(['LIST', 'CALENDAR'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setViewMode(m)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                          viewMode === m
                            ? 'bg-[#082447] text-white'
                            : 'text-[#334E68] hover:text-[#082447]'
                        }`}
                      >
                        {m === 'LIST' ? 'List View' : '30m Calendar'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <form
                onSubmit={handleManualCreate}
                className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-[#E2DDD0]"
              >
                <select
                  aria-label="Manual desk service selection"
                  value={manualSelectedItem?.id ?? ''}
                  onChange={(e) => setManualServiceId(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-xs text-[#082447]"
                >
                  {manualItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} — {formatCataloguePrice(item.pricePaise)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Manual desk practitioner or lab resource"
                  value={manualResource?.id ?? ''}
                  onChange={(e) => setManualResourceId(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-xs text-[#082447]"
                >
                  {eligibleManualResources.map((res) => (
                    <option key={res.id} value={res.id}>
                      {res.displayLabel}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="Synthetic patient reference"
                  value={manualPatientRef}
                  onChange={(e) => setManualPatientRef(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-xs font-mono text-[#082447]"
                />
                <select
                  aria-label="Staff tender payment mode"
                  value={manualPaymentMode}
                  onChange={(e) =>
                    setManualPaymentMode(e.target.value as PaymentAllocationMode)
                  }
                  className="min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-xs text-[#082447]"
                >
                  <option value={PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH}>
                    Authorized Counter Cash
                  </option>
                  <option value={PaymentAllocationMode.CASHFREE_ONLINE_30}>
                    Cashfree 30% Advance
                  </option>
                  <option value={PaymentAllocationMode.CASHFREE_ONLINE_100}>
                    Cashfree 100% Full
                  </option>
                </select>
                <p className="text-xs">Requested window: tomorrow, 09:30–10:00 IST. Capacity requires server confirmation.</p>
                <Button type="submit" variant="primary" disabled={isSubmitting || !manualResource || !manualPatientRef.trim() || manualSelectedItem?.availabilityStatus === 'UNVERIFIED_AVAILABILITY'}>
                  <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {isSubmitting ? 'Validating...' : 'Reserve Desk Slot'}
                  </span>
                </Button>
              </form>
            </section>

            {viewMode === 'CALENDAR' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {filtered.map((apt) => (
                  <div
                    key={apt.id}
                    className="rounded-xl border border-[#E2DDD0] bg-white p-4 space-y-2 text-xs"
                  >
                    <div className="flex justify-between font-mono font-bold text-[#082447]">
                      <span>{formatKolkataDateTime(apt.slotStartUtcIso)}</span>
                      <span>{formatQueueToken(apt.queueSequence)}</span>
                    </div>
                    <div className="font-semibold text-[#082447]">
                      {apt.practitionerLabel}
                    </div>
                    <StatusChip
                      tone={
                        apt.status === AppointmentStatus.CONFIRMED
                          ? 'success'
                          : apt.status === AppointmentStatus.CANCELLED
                            ? 'danger'
                            : 'warning'
                      }
                      label={`${queueStates[apt.id] ?? apt.status} (Synthetic Server State)`}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <TableCard
                title="Staff Bookings Desk"
                subtitle="Server-sourced status badges (marked synthetic in prototype). Manage transitions in Queue Desk or Patient Booking Detail."
                rightMeta={`${filtered.length} Records`}
              >
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-6">Booking ID</th>
                      <th className="py-2.5 px-4">Branch &amp; Practitioner</th>
                      <th className="py-2.5 px-4">IST Window</th>
                      <th className="py-2.5 px-4">Status Badge</th>
                      <th className="py-2.5 px-6 text-right">Workflow Link</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {filtered.map((apt) => (
                      <tr key={apt.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-6 font-mono text-[#082447]">
                          {apt.id} · {formatQueueToken(apt.queueSequence)}
                          <span className="block text-[11px] text-slate-500">
                            {apt.patientRef}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#082447]">
                            {apt.practitionerLabel}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {BRANCH_DEFINITIONS.find((b) => b.id === apt.branchId)?.locality}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-[#334E68]">
                          {formatKolkataDateTime(apt.slotStartUtcIso)}
                        </td>
                        <td className="py-3 px-4">
                          <StatusChip
                            tone={
                              apt.status === AppointmentStatus.CONFIRMED
                                ? 'success'
                                : apt.status === AppointmentStatus.CANCELLED
                                  ? 'danger'
                                  : 'warning'
                            }
                            label={`${queueStates[apt.id] ?? apt.status} · ${formatInrFromPaise(apt.advancePaidPaise)}`}
                          />
                        </td>
                        <td className="py-3 px-6 text-right">
                          <Button
                            variant="outline"
                            onClick={() => onNavigate('/staff/queue')}
                            className="min-h-[34px] px-3 py-1 text-xs"
                          >
                            Queue Action
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableCard>
            )}
          </>
        ) : (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <section className="rounded-xl border border-[#E2DDD0] bg-white p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-sm text-[#082447] flex items-center gap-2">
                    <BellRing className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                    <span>Delay Alert Policy Gate (POL-06)</span>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[#334E68]">
                    <input
                      type="checkbox"
                      checked={delayThresholdConfigured}
                      onChange={(e) => setDelayThresholdConfigured(e.target.checked)}
                      className="h-4 w-4 rounded border-[#D8D0BE]"
                    />
                    <span>Owner Threshold Active (15m)</span>
                  </label>
                </div>
                <div className="flex items-center gap-3">
                  <label htmlFor="delay-mins" className="text-[#334E68]">
                    Clinic Delay (mins):
                  </label>
                  <input
                    id="delay-mins"
                    type="number"
                    min={0}
                    max={180}
                    value={delayMinutes}
                    onChange={(e) => setDelayMinutes(Number(e.target.value))}
                    className="w-24 min-h-[38px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1 font-mono text-[#082447]"
                  />
                </div>
                <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-3 text-[#334E68]">
                  <span className="font-mono font-semibold text-[#082447]">
                    [{delayEval.code}]
                  </span>{' '}
                  {delayEval.reason}
                </div>
              </section>

              <section className="rounded-xl border border-[#E2DDD0] bg-white p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-sm text-[#082447] flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                    <span>Doctor Unavailability &amp; Cash Payout Gate (POL-04)</span>
                  </div>
                  <select className="max-w-full min-h-10" aria-label="Practitioner for Call Next and availability"
                    value={practitioner?.id ?? ''} onChange={e => setPractitionerId(e.target.value)}>
                    <option value="">Choose practitioner for Call Next</option>
                    {practitioners.map(r => <option key={r.id} value={r.id}>{r.displayLabel}</option>)}
                  </select>
                  <Button
                    variant="outline"
                    disabled={isSubmitting || unavailable || !practitioner}
                    onClick={handleToggleDoctorUnavailable}
                    className="min-h-[34px] px-2.5 py-1 text-[11px]"
                  >
                    Mark Practitioner Unavailable
                  </Button>
                </div>
                <p className="text-[#334E68] leading-relaxed">
                  Blocks new bookings, alerts affected patients, and starts the 5-hour auto-refund timer. Cash payments without verified payout details become{' '}
                  <strong>Awaiting Payout Details</strong> instead of falsely claiming refunded:
                </p>
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-[#78350F] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong className="font-mono">
                      [{unavailableCashPreview.data?.outcome}]
                    </strong>{' '}
                    {unavailableCashPreview.reason}
                  </span>
                </div>
              </section>
            </div>

            <section className="rounded-xl border border-[#E2DDD0] bg-white p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
              <div className="flex flex-1 min-w-0 flex-col sm:flex-row sm:items-center gap-3">
                <label
                  htmlFor="queue-audit-reason"
                  className="font-semibold text-[#082447]"
                >
                  Audit Reason (Skip / Hold / No-Show / Cancel):
                </label>
                <input
                  id="queue-audit-reason"
                  type="text"
                  value={queueAuditReason}
                  onChange={(e) => setQueueAuditReason(e.target.value)}
                  placeholder="Required for Skip, Hold, No-Show, or Cancel transitions"
                  className="min-w-0 flex-1 min-h-[38px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 text-xs text-[#082447]"
                />
              </div>
              <Button
                variant="primary"
                disabled={isSubmitting}
                onClick={handleAtomicCallNext}
                className="min-h-[38px] px-4 py-1.5 text-xs shrink-0"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Atomic Call Next (Outbox + SSE)</span>
              </Button>
            </section>

            <TableCard
              title="Live Queue Desk (Check-In -> Waiting -> Called -> In Consultation -> Completed)"
              subtitle="Audited queue transitions never show confirmed status until FastAPI commits outbox + SSE event."
              rightMeta={`${filtered.length} Tokens`}
            >
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-6">Token</th>
                    <th className="py-2.5 px-4">Practitioner</th>
                    <th className="py-2.5 px-4">Patients Ahead</th>
                    <th className="py-2.5 px-4">Desk State</th>
                    <th className="py-2.5 px-6 text-right">Audited Queue Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {filtered.map((apt) => {
                    const token = formatQueueToken(apt.queueSequence);
                    const state = getRowState(apt.id, apt.status);
                    const ahead = patientsAhead(appointments, apt, queueStates);
                    return (
                      <tr key={apt.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-6 font-mono font-bold text-[#082447]">
                          {token}
                          <span className="block text-[11px] font-normal text-slate-500">
                            {apt.patientRef}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-medium text-[#082447]">
                          {apt.practitionerLabel}
                        </td>
                        <td className="py-3 px-4 font-mono text-[#334E68]">
                          {Math.max(0, ahead)} waiting
                        </td>
                        <td className="py-3 px-4">
                          <StatusChip
                            tone={
                              state === 'IN_CONSULT' || state === 'COMPLETED'
                                ? 'success'
                                : state === 'HELD' || state === 'SKIPPED' || state === 'NO_SHOW'
                                  ? 'warning'
                                  : 'navy'
                            }
                            label={state}
                          />
                        </td>
                        <td className="py-3 px-6">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() =>
                                handleQueueTransition(apt.id, state, 'CHECKED_IN', 'Check In')
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] font-semibold text-[#082447] hover:bg-[#F3EFE4] inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Check In</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() =>
                                handleQueueTransition(apt.id, state, 'IN_CONSULT', 'Start Consult')
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#082447] text-[11px] font-semibold text-white hover:bg-[#0D3466] inline-flex items-center gap-1"
                            >
                              <Play className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Start Consult</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() =>
                                handleQueueTransition(apt.id, state, 'COMPLETED', 'Complete Visit')
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] font-semibold text-[#14532D] hover:bg-[#ECFDF5] inline-flex items-center gap-1"
                            >
                              <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Complete</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() =>
                                handleQueueTransition(apt.id, state, 'HELD', 'Hold')
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] font-semibold text-[#334E68] hover:bg-[#F3EFE4] inline-flex items-center gap-1"
                            >
                              <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Hold</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() =>
                                handleQueueTransition(
                                  apt.id,
                                  state,
                                  state === 'SKIPPED' ? 'CHECKED_IN' : 'SKIPPED',
                                  state === 'SKIPPED' ? 'Recall' : 'Skip'
                                )
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] font-semibold text-[#334E68] hover:bg-[#F3EFE4] inline-flex items-center gap-1"
                            >
                              <Forward className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{state === 'SKIPPED' ? 'Recall' : 'Skip'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() =>
                                handleQueueTransition(apt.id, state, 'NO_SHOW', 'No-Show')
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#FECACA] text-[11px] font-semibold text-[#7F1D1D] hover:bg-[#FEF2F2] inline-flex items-center gap-1"
                            >
                              <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>No-Show</span>
                            </button>
                            {(activeRole.role === UserRole.ADMIN ||
                              activeRole.role === UserRole.SUPER_ADMIN) && (
                              <button
                                type="button"
                                onClick={() => onNavigate(buildBookingDetailPath(apt.id))}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] font-semibold text-[#082447] hover:bg-[#F3EFE4]"
                              >
                                Detail
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableCard>
          </>
        )}
      </ScreenStateShell>
    </div>
  );
}
