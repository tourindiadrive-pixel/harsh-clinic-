import { PRIVATE_DOCUMENT_POLICY } from '../modules/apiContracts';
import { FEATURE_FLAGS } from '../core/config';
import { useOperationKey } from '../core/useOperationKey';
import { patientsAhead, type QueueUpdates } from '../modules/queueSnapshot';
import { useState } from 'react';
import {
  CalendarClock,
  Download,
  FileText,
  Lock,
  MessageSquarePlus,
  RefreshCw,
  Star,
  Users,
} from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { Button } from '../components/shared/Button';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import { TableCard } from '../components/shared/TableCard';
import { AppStructuredError } from '../core/errors';
import { evaluatePrivateDocumentDownload } from '../core/security';
import { evaluateRescheduleOrRefundWorkflow } from '../modules/appWorkflows';
import { BRANCH_DEFINITIONS, SYNTHETIC_APPOINTMENTS, SYNTHETIC_FAMILY } from '../modules/moduleRegistry';
import {
  evaluateFeedbackSubmission,
  evaluatePatientCancellation,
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
  DiagnosticOrderStatus,
  BranchId,
  RoleDefinition,
  UserRole,
} from '../types/domain';

interface PatientPortalScreenProps {
  queueStates: QueueUpdates;
  route: ScreenRegistryEntry;
  subView: 'home' | 'booking_detail' | 'reports';
  bookingIdParam?: string;
  activeBranchScope: 'ALL' | BranchId;
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
}

function rescheduleWindows() {
  const [tomorrow, next] = upcomingClinicDates();
  return [
    { label: 'Next Day · 10:30 – 11:00 IST', utcIso: `${tomorrow.datePrefix}T05:00:00.000Z` },
    { label: 'Next Day · 17:00 – 17:30 IST', utcIso: `${tomorrow.datePrefix}T11:30:00.000Z` },
    { label: 'In 2 Days · 09:30 – 10:00 IST', utcIso: `${next.datePrefix}T04:00:00.000Z` },
  ];
}

export function PatientPortalScreen({
  queueStates,
  route,
  subView,
  bookingIdParam,
  activeBranchScope,
  activeRole,
  onSelectRole,
  onNavigate,
}: PatientPortalScreenProps) {
  const [selectedFamilyId, setSelectedFamilyId] = useState('ALL');
  const [cancelCutoffMode, setCancelCutoffMode] = useState<'GE_5H' | 'LT_5H'>('GE_5H');
  const [windows] = useState(rescheduleWindows);
  const [rescheduleTargetSlot, setRescheduleTargetSlot] = useState(
    windows[0].utcIso
  );
  const actionKey = useOperationKey('booking_change');
  const [resolved, setResolved] = useState(false);
  const [confirmPolicyIntent, setConfirmPolicyIntent] = useState(false);

  const [feedbackRating, setFeedbackRating] = useState<number>(5);
  const [feedbackDraft, setFeedbackDraft] = useState('');
  const [consentPublicReview, setConsentPublicReview] = useState(false);

  const [gatewayError, setGatewayError] = useState<AppStructuredError | null>(null);
  const [verifiedSuccess, setVerifiedSuccess] = useState<string | null>(null);
  const [policyInfoNotice, setPolicyInfoNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const appointments = apiClient.getSyntheticAppointments(activeBranchScope, activeRole.role).map(apt => {
    const state = queueStates[apt.id];
    return {...apt, status: Object.values(AppointmentStatus).find(s => s === state) ?? apt.status};
  });
  const diagnosticOrders = apiClient.getSyntheticDiagnosticOrders(
    activeBranchScope,
    activeRole.role
  );

  const visibleAppointments =
    selectedFamilyId === 'ALL'
      ? appointments
      : appointments.filter((a) => a.patientRef === selectedFamilyId);

  const visibleOrders =
    selectedFamilyId === 'ALL'
      ? diagnosticOrders
      : diagnosticOrders.filter((o) => o.patientRef === selectedFamilyId);

  const selectedBooking = subView === 'booking_detail'
    ? visibleAppointments.find(a => a.id === bookingIdParam)
    : visibleAppointments.find(a => ['BOOKED','CONFIRMED','CHECKED_IN','CALLED'].includes(a.status));
  const feedbackVisit = visibleAppointments.find(a => a.status === AppointmentStatus.COMPLETED);
  const [reviewed, setReviewed] = useState<string[]>([]);
  const queueAheadCount = selectedBooking ? patientsAhead(SYNTHETIC_APPOINTMENTS, selectedBooking, queueStates) : null;

  const cancellationPreview = selectedBooking
    ? evaluatePatientCancellation({
        appointmentStatus: selectedBooking.status,
        appointmentStartUtc: '2026-12-13T10:00:00.000Z',
        cancelledAtUtc:
          cancelCutoffMode === 'GE_5H'
            ? '2026-12-13T03:00:00.000Z'
            : '2026-12-13T07:30:00.000Z',
        paidPaise: selectedBooking.advancePaidPaise,
      })
    : null;

  const feedbackEligibility = evaluateFeedbackSubmission({
    visitStatus: feedbackVisit?.status ?? AppointmentStatus.BOOKED,
    feedbackAlreadySubmitted: !!feedbackVisit && reviewed.includes(feedbackVisit.id),
    moderationRule: 'PRIVACY_AND_ABUSE_ONLY',
  });

  const handleRequestSignedReport = async (orderId: string, patientRef: string) => {
    setGatewayError(null);
    setVerifiedSuccess(null);
    setPolicyInfoNotice(null);
    const document = visibleOrders.find(o => o.id === orderId && o.patientRef === patientRef);
    if (!FEATURE_FLAGS.privatePdfDownloads.enabled || !document?.reportId || document.status !== DiagnosticOrderStatus.RELEASED) {
      setPolicyInfoNotice('Report unavailable until release is verified.');
      return;
    }
    const guard = evaluatePrivateDocumentDownload({
      actorRole: activeRole.role,
      actorUserId: SYNTHETIC_FAMILY[0].id,
      documentBranchId: document.branchId,
      documentOwnerPatientId: patientRef,
      authorizedFamilyPatientIds: SYNTHETIC_FAMILY.slice(1).map(p => p.id),
      tokenIssuedAtUtc: new Date().toISOString(), // preflight only; server authorizes every download
      nowUtc: new Date().toISOString(),
      storedInsidePublicStatic: false,
    });
    if (!guard.allowed) {
      setPolicyInfoNotice(`[${guard.code}] ${guard.reason}`);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiClient.requestWithTimeout(
        `/api/v1/reports/${encodeURIComponent(document.reportId)}/download`,
        {
          method: 'GET',
        }
      );
      if (!res.ok) {
        setGatewayError(res.error);
      } else {
        const data = res.data as {signed_url?: unknown; expires_at?: unknown} | null;
        const url = typeof data?.signed_url === 'string' && URL.canParse(data.signed_url) ? new URL(data.signed_url) : null;
        const remaining = typeof data?.expires_at === 'string' ? Date.parse(data.expires_at) - Date.now() : NaN;
        if (!url || url.protocol !== 'https:' || url.username || url.password || !(remaining > 0 && remaining <= PRIVATE_DOCUMENT_POLICY.signedUrlTtlSeconds * 1000)) {
          setPolicyInfoNotice('Missing or expired private download. Request a new link from the desk.');
          return;
        }
        const link = window.document.createElement('a');
        link.href = url.href;
        link.rel = 'noopener noreferrer';
        link.target = '_blank';
        link.click();
        setVerifiedSuccess('Private report requested. Check browser download permissions if it does not open.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitRescheduleOrCancel = async (action: 'RESCHEDULE' | 'REFUND') => {
    if (!selectedBooking || isSubmitting || resolved || !confirmPolicyIntent) return;
    setGatewayError(null);
    setVerifiedSuccess(null);
    setPolicyInfoNotice(null);

    const check = evaluateRescheduleOrRefundWorkflow({
      action,
      appointmentStatus: selectedBooking.status,
      appointmentStartUtc: selectedBooking.slotStartUtcIso,
      actionAtUtc: new Date().toISOString(),
      paidPaise: selectedBooking.advancePaidPaise,
      currentSlotUtc: selectedBooking.slotStartUtcIso,
      targetSlotUtc: action === 'RESCHEDULE' ? rescheduleTargetSlot : undefined,
      intentConfirmed: confirmPolicyIntent,
      paymentMode: selectedBooking.paymentMode,
      hasVerifiedPayoutDetails: false,
    });

    if (!check.allowed) {
      setPolicyInfoNotice(`[${check.code}] ${check.reason}`);
      return;
    }

    setIsSubmitting(true);
    try {
      const endpointAction = action === 'RESCHEDULE' ? 'reschedule' : 'cancel';
      const res = await apiClient.requestWithTimeout(
        `/api/v1/appointments/${encodeURIComponent(selectedBooking.id)}/${endpointAction}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          idempotencyKey: actionKey({ id: selectedBooking.id, action, slot: action === 'RESCHEDULE' ? rescheduleTargetSlot : null }),
          body: JSON.stringify({
            targetSlotUtc: action === 'RESCHEDULE' ? rescheduleTargetSlot : undefined,
            intentConfirmed: confirmPolicyIntent,
          }),
        }
      );
      if (!res.ok) {
        setGatewayError(res.error);
        setPolicyInfoNotice(
          `[${check.code}] Policy pre-check passed (${check.reason}), but mutation failed closed without FastAPI.`
        );
      } else {
        setResolved(true);
        setConfirmPolicyIntent(false);
        setVerifiedSuccess(
          action === 'RESCHEDULE'
            ? `Reschedule request received for ${selectedBooking.id}. Check the updated slot before travel.`
            : `Cancellation request received for ${selectedBooking.id}. Verify any refund separately.`
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    setGatewayError(null);
    setVerifiedSuccess(null);
    setPolicyInfoNotice(null);
    if (!feedbackVisit || !feedbackEligibility.allowed || isSubmitting) {
      setPolicyInfoNotice(
        `[${feedbackEligibility.code}] ${feedbackEligibility.reason}`
      );
      return;
    }
    if (feedbackDraft.trim().length < 5) {
      setPolicyInfoNotice('Please enter at least 5 characters of visit feedback.');
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await apiClient.requestWithTimeout('/api/v1/patient/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        idempotencyKey: actionKey({feedback: feedbackVisit.id,feedbackRating, feedbackDraft, consentPublicReview}),
        body: JSON.stringify({
          appointmentId: feedbackVisit.id,
          rating: feedbackRating,
          comment: feedbackDraft.trim(),
          consentPublicReview,
        }),
      });
      if (!res.ok) {
        setGatewayError(res.error);
      } else {
        setReviewed(prev => [...prev, feedbackVisit.id]);
        setVerifiedSuccess(
          'Feedback request received. Check its moderation status separately.'
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#7A5912]">
            Own &amp; Authorized Family Scope · Isolated PHI Access
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#082447]">
            {route.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={subView === 'home' ? 'primary' : 'outline'}
            onClick={() => onNavigate('/patient')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Dashboard
          </Button>
          <Button
            variant={subView === 'booking_detail' ? 'primary' : 'outline'}
            disabled={!selectedBooking}
            onClick={() => selectedBooking && onNavigate(buildBookingDetailPath(selectedBooking.id))}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Booking Detail
          </Button>
          <Button
            variant={subView === 'reports' ? 'primary' : 'outline'}
            onClick={() => onNavigate('/patient/reports')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Reports &amp; Downloads
          </Button>
          <Button
            variant="gold"
            onClick={() => onNavigate('/book')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            New Booking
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
        infoNotice={policyInfoNotice}
      >
        {subView === 'booking_detail' && !selectedBooking && (
          <div role="alert">Booking unavailable. Check your profile and branch or return to the dashboard.</div>
        )}
        {subView === 'booking_detail' && selectedBooking && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section className="lg:col-span-2 rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-mono text-[#4A5D75]">
                    Booking {selectedBooking.id} ·{' '}
                    {formatQueueToken(selectedBooking.queueSequence)}
                  </div>
                  <h2 className="mt-1 text-lg font-bold text-[#082447]">
                    {selectedBooking.practitionerLabel}
                  </h2>
                  <p className="text-xs text-[#334E68] mt-1">
                    {formatKolkataDateTime(selectedBooking.slotStartUtcIso)} ·{' '}
                    {BRANCH_DEFINITIONS.find((b) => b.id === selectedBooking.branchId)?.locality}
                  </p>
                </div>
                <StatusChip
                  tone="neutral"
                  label={`${selectedBooking.status} (Synthetic Preview)`}
                />
              </div>

              <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#082447]">
                    5-Hour Cancellation Policy Preview (not a refund quote)
                  </span>
                  <div className="flex items-center gap-1 p-1 bg-white rounded-lg border border-[#D8D0BE]">
                    <button
                      type="button"
                      onClick={() => { setCancelCutoffMode('GE_5H'); setConfirmPolicyIntent(false); }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        cancelCutoffMode === 'GE_5H'
                          ? 'bg-[#082447] text-white'
                          : 'text-[#334E68]'
                      }`}
                    >
                      &ge; 5h Before Visit
                    </button>
                    <button
                      type="button"
                      onClick={() => { setCancelCutoffMode('LT_5H'); setConfirmPolicyIntent(false); }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        cancelCutoffMode === 'LT_5H'
                          ? 'bg-[#082447] text-white'
                          : 'text-[#334E68]'
                      }`}
                    >
                      &lt; 5h Before Visit
                    </button>
                  </div>
                </div>

                {cancellationPreview && (
                  <div className="space-y-1 text-[#334E68]">
                    <div className="font-mono text-[#082447]">
                      [{cancellationPreview.code}] Paid:{' '}
                      {formatInrFromPaise(selectedBooking.advancePaidPaise)} · Refundable:{' '}
                      {formatInrFromPaise(
                        cancellationPreview.data?.refundablePaise ?? 0
                      )}
                    </div>
                    <p>{cancellationPreview.reason}</p>
                  </div>
                )}
              </div>

              <div className="space-y-2 text-xs">
                <label
                  htmlFor="reschedule-window-select"
                  className="block font-semibold text-[#082447]"
                >
                  Target 30-Minute Window for Atomic Reschedule (Reserves New Slot &amp; Releases Old — Never Issues Refund Simultaneously)
                </label>
                <select
                  id="reschedule-window-select"
                  value={rescheduleTargetSlot}
                  onChange={(e) => { setRescheduleTargetSlot(e.target.value); setConfirmPolicyIntent(false); }}
                  className="w-full min-h-[42px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-xs font-mono text-[#082447]"
                >
                  {windows.map((win) => (
                    <option key={win.utcIso} value={win.utcIso}>
                      {win.label}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#334E68]">
                <input
                  type="checkbox"
                  disabled={resolved || isSubmitting}
                  checked={confirmPolicyIntent}
                  onChange={(e) => setConfirmPolicyIntent(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[#D8D0BE]"
                />
                <span>
                  I have reviewed the 5-hour refund rule, paid advance ({formatInrFromPaise(selectedBooking.advancePaidPaise)}), and confirm either slot reschedule or cancellation refund (mutually exclusive).
                </span>
              </label>

              <div className="flex flex-wrap gap-3">
                <Button
                  variant="primary"
                  disabled={isSubmitting || resolved || !confirmPolicyIntent}
                  onClick={() => handleSubmitRescheduleOrCancel('RESCHEDULE')}
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>Atomic Reschedule Slot</span>
                </Button>
                <Button
                  variant="outline"
                  disabled={isSubmitting || resolved || !confirmPolicyIntent}
                  onClick={() => handleSubmitRescheduleOrCancel('REFUND')}
                >
                  Confirm Cancellation &amp; Refund
                </Button>
              </div>
            </section>

            <aside className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4 text-xs text-[#334E68]">
              <h3 className="text-base font-bold text-[#082447]">
                Payment, Refund &amp; Receipt
              </h3>
              <div className="space-y-2 rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 font-mono">
                <div className="flex justify-between">
                  <span>Reference</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{selectedBooking.paymentReference}</span>
                </div>
                <div className="flex justify-between">
                  <span>Paid Advance</span>
                  <span>{formatInrFromPaise(selectedBooking.advancePaidPaise)}</span>
                </div>
                <div className="flex justify-between font-bold text-[#082447]">
                  <span>Invoice Stream</span>
                  <span>{selectedBooking.invoiceType}</span>
                </div>
              </div>
              <Button
                variant="outline"
                className="w-full"
                disabled
                title="No signed invoice is attached to this synthetic booking."
              >
                <FileText className="w-4 h-4" aria-hidden="true" />
                <span>Receipt unavailable · no signed invoice</span>
              </Button>
            </aside>
          </div>
        )}

        {subView === 'reports' && (
          <TableCard
            title="Private Diagnostic Reports &amp; Release Status"
            subtitle="Short-TTL signed URL download authorization via Private Object Storage (zero public static links)."
            rightMeta={`${visibleOrders.length} Orders`}
          >
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-6">Order &amp; Profile</th>
                  <th className="py-2.5 px-4">Diagnostic Panel</th>
                  <th className="py-2.5 px-4">Release Status</th>
                  <th className="py-2.5 px-6 text-right">Signed Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {visibleOrders.map((ord) => (
                  <tr key={ord.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-mono text-[#082447]">
                      {ord.id}
                      <span className="block text-[11px] text-slate-500">
                        {ord.patientRef}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-medium text-[#082447]">
                      {ord.panelTitle}
                    </td>
                    <td className="py-3 px-4">
                      <StatusChip
                        tone={
                          ord.reportState === 'SYNTHETIC_SAMPLE_ONLY' ? 'navy' : 'warning'
                        }
                        label={`${ord.reportState} (Synthetic)`}
                      />
                    </td>
                    <td className="py-3 px-6 text-right">
                      <Button
                        variant="outline"
                        disabled={
                          isSubmitting || !FEATURE_FLAGS.privatePdfDownloads.enabled || !ord.reportId || ord.status !== DiagnosticOrderStatus.RELEASED
                        }
                        title={
                          ord.status !== DiagnosticOrderStatus.RELEASED
                            ? 'Report not yet verified and released by pathologist'
                            : 'Verify fail-closed signed download gate'
                        }
                        onClick={() =>
                          handleRequestSignedReport(ord.id, ord.patientRef)
                        }
                        className="min-h-[36px] px-3 py-1 text-xs"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {ord.status === DiagnosticOrderStatus.RELEASED
                            ? 'Download private PDF'
                            : 'Pending Release'}
                        </span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableCard>
        )}

        {subView === 'home' && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl border border-[#E2DDD0] bg-white p-5 space-y-1">
                <div className="text-xs text-[#4A5D75] flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                  <span>Live Queue Token (Privacy Safe)</span>
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[#082447]">
                  {selectedBooking ? formatQueueToken(selectedBooking.queueSequence) : 'No booking'}
                </div>
                <div className="text-xs text-[#334E68]">
                  {queueAheadCount !== null && `Snapshot patients ahead: ${queueAheadCount}`}
                </div>
              </div>

              <div className="rounded-xl border border-[#E2DDD0] bg-white p-5 space-y-1">
                <div className="text-xs text-[#4A5D75] flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                  <span>Authorized Family Scope</span>
                </div>
                <select
                  aria-label="Filter by authorized family profile"
                  value={selectedFamilyId}
                  onChange={(e) => setSelectedFamilyId(e.target.value)}
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1 text-xs font-semibold text-[#082447]"
                >
                  <option value="ALL">All Authorized Family Profiles (2)</option>
                  {SYNTHETIC_FAMILY.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id} — {f.relation}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-xl border border-[#E2DDD0] bg-white p-5 space-y-1">
                <div className="text-xs text-[#4A5D75] flex items-center gap-1.5">
                  <Lock className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                  <span>Separate Invoices &amp; Reports</span>
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[#082447]">
                  {visibleOrders.length} Lab · {visibleAppointments.length} Consult
                </div>
                <div className="text-xs text-[#334E68]">
                  Diagnostic &amp; consultation bills never merged
                </div>
              </div>
            </div>

            <TableCard
              title="Upcoming &amp; Past Appointments (Own &amp; Authorized Family)"
              subtitle="Click Manage Booking to open /patient/bookings/:id for 5-hour refund preview, reschedule, or receipt."
              rightMeta={`${visibleAppointments.length} Synthetic Visits`}
            >
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-6">Booking &amp; Token</th>
                    <th className="py-2.5 px-4">Practitioner &amp; Branch</th>
                    <th className="py-2.5 px-4">IST Window</th>
                    <th className="py-2.5 px-4">Status (Synthetic)</th>
                    <th className="py-2.5 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {visibleAppointments.map((apt) => (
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
                        <StatusChip tone="neutral" label={apt.status} />
                      </td>
                      <td className="py-3 px-6 text-right">
                        <Button
                          variant="outline"
                          onClick={() => onNavigate(buildBookingDetailPath(apt.id))}
                          className="min-h-[36px] px-3 py-1 text-xs"
                        >
                          Manage Booking
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableCard>

            <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#082447]">
                    Completed-Visit Feedback &amp; Consented Public Review (POL-07)
                  </h2>
                  <p className="text-xs text-[#334E68]">
                    Completed visit required; moderated for privacy/abuse only (never positive-only); public display only when patient consents.
                  </p>
                </div>
                <StatusChip
                  tone={feedbackEligibility.allowed ? 'success' : 'warning'}
                  label={feedbackEligibility.code}
                />
              </div>

              <form onSubmit={handleSubmitFeedback} className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-[#082447]">Visit Rating:</span>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setFeedbackRating(star)}
                      aria-label={`Rate ${star} out of 5`}
                      className={`min-h-[34px] px-2.5 py-1 rounded-lg border inline-flex items-center gap-1 font-mono ${
                        feedbackRating === star
                          ? 'bg-[#082447] text-white border-[#082447]'
                          : 'bg-[#F9F7F1] text-[#082447] border-[#D8D0BE]'
                      }`}
                    >
                      <Star className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{star}</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    value={feedbackDraft}
                    onChange={(e) => setFeedbackDraft(e.target.value)}
                    placeholder="Share experience after completed visit..."
                    aria-label="Visit feedback text"
                    className="flex-1 min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3.5 py-2 text-sm text-[#082447]"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={isSubmitting || !feedbackEligibility.allowed}
                    title={
                      !feedbackEligibility.allowed
                        ? feedbackEligibility.reason
                        : 'Submit feedback to backend'
                    }
                  >
                    <MessageSquarePlus className="w-4 h-4" aria-hidden="true" />
                    <span>Submit Feedback</span>
                  </Button>
                </div>

                <label className="flex items-start gap-2 text-xs text-[#334E68]">
                  <input
                    type="checkbox"
                    checked={consentPublicReview}
                    onChange={(e) => setConsentPublicReview(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[#D8D0BE]"
                  />
                  <span>
                    Optional consent: allow moderated anonymous review excerpt and rating contribution to aggregate rating once verified.
                  </span>
                </label>
              </form>
            </section>
          </>
        )}
      </ScreenStateShell>
    </div>
  );
}
