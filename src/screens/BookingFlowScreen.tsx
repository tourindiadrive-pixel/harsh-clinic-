import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  Clock,
  CreditCard,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { Button } from '../components/shared/Button';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import { AppStructuredError, createCorrelationId } from '../core/errors';
import { reserveSlotViaUnifiedEngine } from '../modules/appWorkflows';
import {
  CentralCatalogueItem,
  formatCataloguePrice,
} from '../modules/centralCatalogue';
import { BRANCH_DEFINITIONS, SYNTHETIC_RESOURCES } from '../modules/moduleRegistry';
import {
  PAYMENT_MODE_LABELS,
  validateHoldConfirmation,
} from '../modules/policyEngine';
import {
  clearPendingBookingIntent,
  loadPendingBookingIntent,
  savePendingBookingIntent,
  ScreenRegistryEntry,
} from '../modules/screenRegistry';
import {
  computePercentagePaise,
  computeSlotCapacity,
  formatInrFromPaise,
} from '../modules/sharedPolicies';
import {
  BranchId,
  PaymentAllocationMode,
  ResourceCategory,
  RoleDefinition,
  UserRole,
} from '../types/domain';

interface BookingFlowScreenProps {
  route: ScreenRegistryEntry;
  stepMode: 'book' | 'checkout';
  catalogueItems: readonly CentralCatalogueItem[];
  initialBranchId: BranchId;
  initialItemId?: string | null;
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
}

const IST_BOOKING_DATES = [
  { label: '2026-12-13 (Tomorrow)', datePrefix: '2026-12-13' },
  { label: '2026-12-14 (Monday)', datePrefix: '2026-12-14' },
  { label: '2026-12-15 (Tuesday)', datePrefix: '2026-12-15' },
];

const IST_30M_WINDOWS = [
  { label: '09:30 – 10:00 IST', timeUtcSuffix: 'T04:00:00.000Z' },
  { label: '10:00 – 10:30 IST', timeUtcSuffix: 'T04:30:00.000Z' },
  { label: '11:30 – 12:00 IST', timeUtcSuffix: 'T06:00:00.000Z' },
  { label: '17:00 – 17:30 IST', timeUtcSuffix: 'T11:30:00.000Z' },
];

const SYNTHETIC_FAMILY_PROFILES = [
  { id: 'fam-self', label: 'Self (Primary Account Holder · Synthetic)' },
  { id: 'fam-spouse', label: 'Authorized Family Member A (Consent Verified)' },
  { id: 'fam-parent', label: 'Senior Parent Profile B (Consent Verified)' },
];

export function BookingFlowScreen({
  route,
  stepMode,
  catalogueItems,
  initialBranchId,
  initialItemId,
  activeRole,
  onSelectRole,
  onNavigate,
}: BookingFlowScreenProps) {
  const savedIntent = loadPendingBookingIntent();
  const [branchId, setBranchId] = useState<BranchId>(savedIntent?.branchId ?? initialBranchId);
  const [selectedItemId, setSelectedItemId] = useState<string>(
    savedIntent?.itemId ?? initialItemId ?? 'SRV-DIET-01'
  );
  const [selectedResourceId, setSelectedResourceId] = useState<string>(
    savedIntent?.practitionerId ?? ''
  );
  const [selectedDateIdx, setSelectedDateIdx] = useState(() => {
    const idx = IST_BOOKING_DATES.findIndex((d) => d.datePrefix === savedIntent?.datePrefix);
    return idx >= 0 ? idx : 0;
  });
  const [selectedWindowIdx, setSelectedWindowIdx] = useState(() => {
    const idx = IST_30M_WINDOWS.findIndex((w) =>
      savedIntent?.slotUtcIso.endsWith(w.timeUtcSuffix)
    );
    return idx >= 0 ? idx : 0;
  });
  const [familyMemberId, setFamilyMemberId] = useState(
    savedIntent?.familyMemberId ?? SYNTHETIC_FAMILY_PROFILES[0].id
  );
  const [holdSecondsLeft, setHoldSecondsLeft] = useState(300);
  const [rebookingConsent, setRebookingConsent] = useState(
    savedIntent?.rebookingConsent ?? false
  );

  const [paymentMode, setPaymentMode] = useState<PaymentAllocationMode>(
    PaymentAllocationMode.CASHFREE_ONLINE_30
  );
  const [resumePaymentRef, setResumePaymentRef] = useState(
    savedIntent?.pendingBookingReference ?? 'PG261212_A1B2C3D4E5F6'
  );
  const [reconcilePreviewState, setReconcilePreviewState] = useState<
    'IDLE' | 'PENDING_VERIFICATION' | 'FAILED_HOLD_RELEASED'
  >('IDLE');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [gatewayError, setGatewayError] = useState<AppStructuredError | null>(null);
  const [verifiedSuccess, setVerifiedSuccess] = useState<string | null>(null);
  const [flowInfo, setFlowInfo] = useState<string | null>(
    savedIntent ? `Restored saved booking intent (${savedIntent.itemId} · ${savedIntent.familyMemberLabel}).` : null
  );

  useEffect(() => {
    if (initialItemId && !loadPendingBookingIntent()) {
      setSelectedItemId(initialItemId);
    }
  }, [initialItemId]);

  useEffect(() => {
    if (!loadPendingBookingIntent()) {
      setBranchId(initialBranchId);
    }
  }, [initialBranchId]);

  useEffect(() => {
    if (holdSecondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setHoldSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [holdSecondsLeft]);

  const branchServices = catalogueItems.filter((item) => item.branches.includes(branchId));
  const selectedItem =
    branchServices.find((item) => item.id === selectedItemId) ?? branchServices[0];

  const matchingPractitioners = SYNTHETIC_RESOURCES.filter(
    (res) =>
      res.branchId === branchId &&
      (selectedItem?.stream === 'DIAGNOSTIC_LAB'
        ? res.category === ResourceCategory.LAB_RESOURCE
        : res.category !== ResourceCategory.LAB_RESOURCE)
  );
  const activeResource =
    matchingPractitioners.find((r) => r.id === selectedResourceId) ??
    matchingPractitioners[0] ??
    SYNTHETIC_RESOURCES[0];

  const capacitySample = computeSlotCapacity(
    selectedItem?.stream === 'DIAGNOSTIC_LAB' ? 10 : 15
  );

  const slotUtcIso = `${IST_BOOKING_DATES[selectedDateIdx].datePrefix}${IST_30M_WINDOWS[selectedWindowIdx].timeUtcSuffix}`;

  const totalPaise = selectedItem?.pricePaise ?? null;
  const dueNowPaise =
    totalPaise === null
      ? null
      : paymentMode === PaymentAllocationMode.CASHFREE_ONLINE_30
        ? computePercentagePaise(totalPaise, 30)
        : paymentMode === PaymentAllocationMode.CASHFREE_ONLINE_100
          ? totalPaise
          : paymentMode === PaymentAllocationMode.CASHFREE_BUSY_SLOT_ADVANCE
            ? computePercentagePaise(totalPaise, 30)
            : 0;

  const holdExpired = holdSecondsLeft <= 0;
  const holdEval = validateHoldConfirmation({
    holdExpiresAtUtc: holdExpired
      ? '2026-12-12T00:00:00.000Z'
      : '2026-12-12T23:59:59.000Z',
    paymentConfirmedAtUtc: '2026-12-12T12:00:00.000Z',
    remainingWindowCapacity: holdExpired ? 0 : capacitySample.capacityPerWindow,
  });

  const buildCurrentIntent = (
    returnPath: '/book' | '/checkout'
  ): {
    mode: 'APPOINTMENT' | 'DIAGNOSTIC_TEST';
    branchId: BranchId;
    itemId: string;
    practitionerId: string;
    datePrefix: string;
    slotUtcIso: string;
    familyMemberId: string;
    familyMemberLabel: string;
    rebookingConsent: boolean;
    pendingBookingReference: string;
    returnPath: '/book' | '/checkout';
    savedAtIso: string;
  } | null => {
    if (!selectedItem) return null;
    const famLabel =
      SYNTHETIC_FAMILY_PROFILES.find((f) => f.id === familyMemberId)?.label ?? 'Self';
    return {
      mode:
        selectedItem.stream === 'DIAGNOSTIC_LAB' ? 'DIAGNOSTIC_TEST' : 'APPOINTMENT',
      branchId,
      itemId: selectedItem.id,
      practitionerId: activeResource.id,
      datePrefix: IST_BOOKING_DATES[selectedDateIdx].datePrefix,
      slotUtcIso,
      familyMemberId,
      familyMemberLabel: famLabel,
      rebookingConsent,
      pendingBookingReference: resumePaymentRef.trim(),
      returnPath,
      savedAtIso: new Date().toISOString(),
    };
  };

  const handleSaveAndLogin = () => {
    const intent = buildCurrentIntent('/checkout');
    if (!intent) return;
    savePendingBookingIntent(intent);
    onNavigate('/login');
  };

  const handleContinueToCheckout = () => {
    if (!selectedItem || selectedItem.availabilityStatus === 'UNVERIFIED_AVAILABILITY') {
      return;
    }
    const intent = buildCurrentIntent('/checkout');
    if (intent) savePendingBookingIntent(intent);
    onNavigate('/checkout');
  };

  const handleRevalidateCapacityHold = async () => {
    if (!selectedItem || isSubmitting) return;
    setIsSubmitting(true);
    setGatewayError(null);
    setVerifiedSuccess(null);
    try {
      const res = await apiClient.requestWithTimeout(
        `/api/v1/branches/${encodeURIComponent(branchId)}/slots/revalidate-hold`,
        {
          method: 'POST',
          idempotencyKey: createCorrelationId('reval_hold'),
        }
      );
      if (!res.ok) {
        setGatewayError(res.error);
        setFlowInfo(
          'Local timer refreshed, but server-side capacity revalidation failed closed without FastAPI.'
        );
      } else {
        setHoldSecondsLeft(300);
        setVerifiedSuccess('Slot capacity revalidated and hold locked by server.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResumePendingReference = async () => {
    if (!resumePaymentRef.trim() || isSubmitting) return;
    setIsSubmitting(true);
    setGatewayError(null);
    setVerifiedSuccess(null);
    setReconcilePreviewState('PENDING_VERIFICATION');
    try {
      const res = await apiClient.requestWithTimeout(
        `/api/v1/payments/${encodeURIComponent(resumePaymentRef.trim())}/reconcile`,
        {
          method: 'GET',
        }
      );
      if (!res.ok) {
        setGatewayError(res.error);
      } else {
        setVerifiedSuccess(
          `Payment reference ${resumePaymentRef.trim()} reconciled from server webhook ledger.`
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyServerCheckout = async () => {
    if (!selectedItem || isSubmitting || holdExpired) return;
    setIsSubmitting(true);
    setGatewayError(null);
    setVerifiedSuccess(null);

    try {
      const result = await reserveSlotViaUnifiedEngine({
        channel: 'PUBLIC_WEB',
        actorRole: activeRole.role,
        branchId,
        assignedBranchId: branchId,
        item: selectedItem,
        resourceId: activeResource.id,
        patientId: familyMemberId,
        slotStartUtcIso: slotUtcIso,
        durationMinutes: 30,
        paymentMode,
        rebookingAfter30DaysConsent: rebookingConsent,
        idempotencyKey: createCorrelationId(
          selectedItem.stream === 'DIAGNOSTIC_LAB' ? 'chk_ord' : 'chk_apt'
        ),
      });
      if (!result.ok) {
        setGatewayError(result.error);
      } else {
        clearPendingBookingIntent();
        setVerifiedSuccess(
          `Confirmed by server (${result.correlationId}). View live token, separate receipt, and queue inside Patient Portal.`
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const holdMin = String(Math.floor(holdSecondsLeft / 60)).padStart(2, '0');
  const holdSec = String(holdSecondsLeft % 60).padStart(2, '0');

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#7A5912]">
            {stepMode === 'book'
              ? 'Step 1 of 2 · Service, Practitioner, Hold Timer & Family Profile'
              : 'Step 2 of 2 · Advance Payment, 5-Hour Policy & Reconciliation'}
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
            {route.title}
          </h1>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#F3EFE4] rounded-xl border border-[#E2DDD0] shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('/book')}
            className={`min-h-[40px] px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              stepMode === 'book'
                ? 'bg-[#082447] text-white'
                : 'text-[#334E68] hover:text-[#082447]'
            }`}
          >
            1. Slot &amp; Hold
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/checkout')}
            className={`min-h-[40px] px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              stepMode === 'checkout'
                ? 'bg-[#082447] text-white'
                : 'text-[#334E68] hover:text-[#082447]'
            }`}
          >
            2. Checkout &amp; Policy
          </button>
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
        infoNotice={flowInfo}
      >
        {/* Hold countdown banner */}
        <div className="rounded-xl border border-[#E2DDD0] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs">
            <Clock className="w-4 h-4 text-[#7A5912] shrink-0" aria-hidden="true" />
            <div>
              <span className="font-semibold text-[#082447]">
                Slot Hold Protection Timer:{' '}
              </span>
              <span className="font-mono font-bold tabular-nums text-[#082447]">
                {holdExpired ? '00:00 (EXPIRED)' : `${holdMin}:${holdSec}`}
              </span>
              <span className="text-[#4A5D75] ml-2">
                {holdEval.reason}
              </span>
            </div>
          </div>
          <Button
            variant="outline"
            disabled={isSubmitting}
            onClick={handleRevalidateCapacityHold}
            className="min-h-[36px] px-3 py-1 text-xs shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Revalidate Capacity &amp; Hold</span>
          </Button>
        </div>

        {stepMode === 'book' ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="book-branch"
                    className="block text-xs font-semibold text-[#082447] mb-1.5"
                  >
                    Jaipur Branch
                  </label>
                  <select
                    id="book-branch"
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value as BranchId)}
                    className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                  >
                    {BRANCH_DEFINITIONS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.locality} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="book-service"
                    className="block text-xs font-semibold text-[#082447] mb-1.5"
                  >
                    Service / Diagnostic Package
                  </label>
                  <select
                    id="book-service"
                    value={selectedItem?.id ?? ''}
                    onChange={(e) => setSelectedItemId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                  >
                    {branchServices.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} — {formatCataloguePrice(s.pricePaise)}
                        {s.isOutsourced ? ' (Outsourced)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="book-resource"
                    className="block text-xs font-semibold text-[#082447] mb-1.5"
                  >
                    Practitioner / Laboratory Resource
                  </label>
                  <select
                    id="book-resource"
                    value={activeResource.id}
                    onChange={(e) => setSelectedResourceId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                  >
                    {matchingPractitioners.map((res) => (
                      <option key={res.id} value={res.id}>
                        {res.displayLabel}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="book-date"
                    className="block text-xs font-semibold text-[#082447] mb-1.5"
                  >
                    Date (Asia/Kolkata IST)
                  </label>
                  <select
                    id="book-date"
                    value={selectedDateIdx}
                    onChange={(e) => setSelectedDateIdx(Number(e.target.value))}
                    className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                  >
                    {IST_BOOKING_DATES.map((d, idx) => (
                      <option key={d.datePrefix} value={idx}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="book-family"
                    className="block text-xs font-semibold text-[#082447] mb-1.5"
                  >
                    Patient / Authorized Family Member
                  </label>
                  <div className="relative">
                    <select
                      id="book-family"
                      value={familyMemberId}
                      onChange={(e) => setFamilyMemberId(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                    >
                      {SYNTHETIC_FAMILY_PROFILES.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-[#082447] mb-2">
                  30-Minute Capacity Window ({capacitySample.capacityPerWindow} slots/window)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {IST_30M_WINDOWS.map((win, idx) => (
                    <button
                      key={win.timeUtcSuffix}
                      type="button"
                      onClick={() => setSelectedWindowIdx(idx)}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-mono font-semibold transition-colors ${
                        selectedWindowIdx === idx
                          ? 'bg-[#082447] text-white border-[#082447]'
                          : 'bg-[#F9F7F1] text-[#082447] border-[#D8D0BE] hover:bg-[#F3EFE4]'
                      }`}
                    >
                      {win.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#334E68] pt-1">
                <input
                  type="checkbox"
                  checked={rebookingConsent}
                  onChange={(e) => setRebookingConsent(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[#D8D0BE]"
                />
                <span>
                  Optional recall/follow-up consent: if this is a repeat visit beyond 30 days, I consent to clinic follow-up subject to clinician appropriateness review (POL-06).
                </span>
              </label>
            </div>

            <aside className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4 flex flex-col justify-between">
              <div className="space-y-3 text-xs text-[#334E68]">
                <div className="text-base font-bold text-[#082447]">Booking Summary</div>
                <div className="rounded-xl bg-[#F9F7F1] border border-[#E2DDD0] p-4 space-y-2">
                  <div className="font-semibold text-[#082447]">{selectedItem?.title}</div>
                  <div>Practitioner / Resource: {activeResource.displayLabel}</div>
                  <div className="font-mono text-[#082447]">
                    {IST_BOOKING_DATES[selectedDateIdx].label} ·{' '}
                    {IST_30M_WINDOWS[selectedWindowIdx].label}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#7A5912]" aria-hidden="true" />
                    <span>
                      {SYNTHETIC_FAMILY_PROFILES.find((f) => f.id === familyMemberId)?.label}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[#E2DDD0] flex items-center justify-between font-mono font-bold text-[#082447]">
                    <span>Catalogue Rate</span>
                    <span>{formatCataloguePrice(totalPaise)}</span>
                  </div>
                </div>

                {selectedItem?.availabilityStatus === 'UNVERIFIED_AVAILABILITY' && (
                  <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-[#7F1D1D]">
                    PFT availability is unverified and blocked from booking until confirmed.
                  </div>
                )}

                {selectedItem?.isOutsourced && (
                  <StatusChip tone="warning" label="Outsourced Imaging Partner Service" />
                )}
              </div>

              <div className="space-y-2.5 pt-2">
                <Button
                  variant="primary"
                  className="w-full"
                  disabled={
                    holdExpired ||
                    selectedItem?.availabilityStatus === 'UNVERIFIED_AVAILABILITY'
                  }
                  onClick={handleContinueToCheckout}
                >
                  <CalendarCheck2 className="w-4 h-4" aria-hidden="true" />
                  <span>Proceed to Checkout</span>
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={handleSaveAndLogin}
                >
                  Save Intent &amp; Sign In (/login)
                </Button>
              </div>
            </aside>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-5">
              <div>
                <h2 className="text-lg font-bold text-[#082447]">
                  Select Advance Payment Policy &amp; Inspect Reconciliation States
                </h2>
                <p className="text-xs text-[#334E68] mt-1">
                  Server-verified Cashfree PG order &amp; webhook reconciliation only; production transactions are never confirmed locally.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  PaymentAllocationMode.CASHFREE_ONLINE_30,
                  PaymentAllocationMode.CASHFREE_ONLINE_100,
                  PaymentAllocationMode.CASHFREE_BUSY_SLOT_ADVANCE,
                  PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH,
                ].map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPaymentMode(mode)}
                    className={`min-h-[54px] p-3 rounded-xl border text-left text-xs transition-colors ${
                      paymentMode === mode
                        ? 'bg-[#082447] text-white border-[#082447]'
                        : 'bg-[#F9F7F1] text-[#082447] border-[#D8D0BE] hover:bg-[#F3EFE4]'
                    }`}
                  >
                    <div className="font-semibold">{PAYMENT_MODE_LABELS[mode]}</div>
                    <div
                      className={`mt-0.5 text-[11px] ${
                        paymentMode === mode ? 'text-[#E2DDD0]' : 'text-[#4A5D75]'
                      }`}
                    >
                      {mode === PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH
                        ? 'Staff/Admin receipt authorization required'
                        : 'PG{YYMMDD}_{12 HEX} webhook verified'}
                    </div>
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 space-y-2 text-xs text-[#334E68]">
                <div className="font-semibold text-[#082447]">
                  5-Hour Cancellation &amp; Separate Invoice Rules
                </div>
                <p>
                  Cancel &ge; 5 hours before visit for automatic refund of paid amount (subject to payout verification for cash); &lt; 5 hours yields zero automatic refund. Diagnostic lab orders and clinical consultations issue strictly separate PDF invoices.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#082447]">
                  Inspect Pending / Failed / Retry Reconciliation States
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setReconcilePreviewState('PENDING_VERIFICATION')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#D8D0BE] bg-white text-xs font-semibold text-[#082447] hover:bg-[#F3EFE4]"
                  >
                    Preview Pending Webhook
                  </button>
                  <button
                    type="button"
                    onClick={() => setReconcilePreviewState('FAILED_HOLD_RELEASED')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#D8D0BE] bg-white text-xs font-semibold text-[#082447] hover:bg-[#F3EFE4]"
                  >
                    Preview Failed &amp; Hold Released
                  </button>
                  {reconcilePreviewState !== 'IDLE' && (
                    <button
                      type="button"
                      onClick={() => setReconcilePreviewState('IDLE')}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] text-xs font-semibold text-[#334E68]"
                    >
                      Clear Preview
                    </button>
                  )}
                </div>

                {reconcilePreviewState === 'PENDING_VERIFICATION' && (
                  <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#78350F] flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Pending Reconciliation: Waiting for signed Cashfree webhook inbox verification. Hold remains active until expiry; never treat client redirect as paid.
                    </span>
                  </div>
                )}

                {reconcilePreviewState === 'FAILED_HOLD_RELEASED' && (
                  <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#7F1D1D] flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Payment Failed / Expired Hold: Hold capacity was safely released without overbooking. Use a fresh idempotency key to retry slot hold.
                    </span>
                  </div>
                )}

                <div className="pt-3 border-t border-[#E2DDD0] space-y-2">
                  <label
                    htmlFor="resume-payment-ref"
                    className="block text-xs font-semibold text-[#082447]"
                  >
                    Resume Pending Payment by Booking / PG Reference (Pending is NOT Success)
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="resume-payment-ref"
                      type="text"
                      value={resumePaymentRef}
                      onChange={(e) => setResumePaymentRef(e.target.value)}
                      placeholder="PG261212_A1B2C3D4E5F6 or APT-SYN-01"
                      className="flex-1 min-h-[40px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 font-mono text-xs text-[#082447]"
                    />
                    <Button
                      variant="outline"
                      disabled={isSubmitting || !resumePaymentRef.trim()}
                      onClick={handleResumePendingReference}
                      className="min-h-[40px] px-4 py-1.5 text-xs shrink-0"
                    >
                      Verify / Resume Payment
                    </Button>
                  </div>
                </div>
              </div>
            </div>

            <aside className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4 flex flex-col justify-between">
              <div className="space-y-3 text-xs text-[#334E68]">
                <div className="text-base font-bold text-[#082447]">Checkout Snapshot</div>
                <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 space-y-2">
                  <div className="font-semibold text-[#082447]">{selectedItem?.title}</div>
                  <div>Invoice Stream: {selectedItem?.stream}</div>
                  <div className="flex justify-between font-mono">
                    <span>Catalogue Total</span>
                    <span>{formatCataloguePrice(totalPaise)}</span>
                  </div>
                  <div className="flex justify-between font-mono font-bold text-[#082447] pt-2 border-t border-[#E2DDD0]">
                    <span>Due Now</span>
                    <span>
                      {dueNowPaise === null
                        ? 'Contact for Pricing'
                        : formatInrFromPaise(dueNowPaise)}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-[#4A5D75]">
                  Tax configuration remains unverified pending accountant approval (POL-08). Confirming checkout verifies server availability and fails closed without a live FastAPI/Cashfree server.
                </p>
              </div>

              <div className="space-y-2.5">
                <Button
                  variant="gold"
                  className="w-full"
                  disabled={isSubmitting || holdExpired}
                  onClick={handleVerifyServerCheckout}
                >
                  <CreditCard className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {isSubmitting
                      ? 'Submitting to FastAPI...'
                      : 'Submit Verified Server Checkout'}
                  </span>
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => onNavigate('/book')}
                >
                  Back to Booking Options
                </Button>
              </div>
            </aside>
          </div>
        )}
      </ScreenStateShell>
    </div>
  );
}
