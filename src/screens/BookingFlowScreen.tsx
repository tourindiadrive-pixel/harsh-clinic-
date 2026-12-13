import { familySchema } from './workspace/Family';
import {SessionRef,Boundary,useRead,field} from './workspace/shared';
import { runSandboxCheckout, sandboxCheckoutEnabled, sandboxNotice, syncSandboxOrder } from '../api/sandboxCheckout';
import type { PublicConsultation } from '../modules/publicCatalogue';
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
import { useOperationKey } from '../core/useOperationKey';
import { apiClient } from '../api/apiClient';
import { Button } from '../components/shared/Button';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import { AppStructuredError } from '../core/errors';
import { reserveSlotViaUnifiedEngine } from '../modules/appWorkflows';
import {
  bookingResources,
  CentralCatalogueItem,
  formatCataloguePrice,
} from '../modules/centralCatalogue';
import { CLIENT_RUNTIME_CONFIG } from '../core/config';
import { BRANCH_DEFINITIONS } from '../modules/moduleRegistry';
import {
  PAYMENT_MODE_LABELS,
} from '../modules/policyEngine';
import {
  PendingBookingIntent,
  clearPendingBookingIntent,
  loadPendingBookingIntent,
  savePendingBookingIntent,
  ScreenRegistryEntry,
} from '../modules/screenRegistry';
import {
  upcomingClinicDates,
  computePercentagePaise,
  computeSlotCapacity,
  formatInrFromPaise,
} from '../modules/sharedPolicies';
import {
  BranchId,
  PaymentAllocationMode,
  RoleDefinition,
  UserRole,
} from '../types/domain';

interface BookingFlowScreenProps {
  consultation?: PublicConsultation;
  sessionRef?: string;
  route: ScreenRegistryEntry;
  stepMode: 'book' | 'checkout';
  catalogueItems: readonly CentralCatalogueItem[];
  initialBranchId: BranchId;
  initialItemId?: string | null;
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
}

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
  consultation,
  sessionRef,
  route,
  stepMode,
  catalogueItems,
  initialBranchId,
  initialItemId,
  activeRole,
  onSelectRole,
  onNavigate,
}: BookingFlowScreenProps) {
  const [dates] = useState(() => upcomingClinicDates());
  const savedIntent = loadPendingBookingIntent();
  const operationKey = useOperationKey('checkout');
  const [verifiedHold, setVerifiedHold] = useState<{selection: string; id: string} | null>(null);
  const [reconciliationRequired, setReconciliationRequired] = useState(savedIntent?.reconciliationRequired ?? false);
  const [sandboxClosed, setSandboxClosed] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [branchId, setBranchId] = useState<BranchId>(savedIntent?.branchId ?? initialBranchId);
  const [selectedItemId, setSelectedItemId] = useState<string>(
    savedIntent?.itemId ?? initialItemId ?? 'SRV-DIET-01'
  );
  const [selectedResourceId, setSelectedResourceId] = useState<string>(
    savedIntent?.practitionerId ?? ''
  );
  const [selectedDateIdx, setSelectedDateIdx] = useState(() => {
    const idx = dates.findIndex((d) => d.datePrefix === savedIntent?.datePrefix);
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
  const [expiresAt, setExpiresAt] = useState(() => savedIntent?.expiresAt ?? Date.now() + 300_000);
  const [now, setNow] = useState(Date.now);
  const holdSecondsLeft = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const [rebookingConsent, setRebookingConsent] = useState(
    savedIntent?.rebookingConsent ?? false
  );

  const [paymentMode, setPaymentMode] = useState<PaymentAllocationMode>(
    savedIntent?.paymentMode ?? PaymentAllocationMode.CASHFREE_ONLINE_30
  );
  const [resumePaymentRef, setResumePaymentRef] = useState(
    savedIntent?.pendingBookingReference ?? ''
  );
  const [reconcilePreviewState, setReconcilePreviewState] = useState<
    'IDLE' | 'PENDING_VERIFICATION' | 'FAILED_HOLD_RELEASED'
  >('IDLE');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [gatewayError, setGatewayError] = useState<AppStructuredError | null>(null);
  const [verifiedSuccess, setVerifiedSuccess] = useState<string | null>(null);
  const [flowInfo, setFlowInfo] = useState<string | null>(
    savedIntent?.reconciliationRequired ? 'This request is unresolved. Return to checkout or contact the desk before booking again.' : consultation ? null : savedIntent ? `Restored saved booking intent (${savedIntent.itemId} · ${savedIntent.familyMemberLabel}).` : null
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
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const branchServices = catalogueItems.filter((item) => item.branches.includes(branchId));
  const previewItem =
    branchServices.find((item) => item.id === selectedItemId) ?? branchServices[0];

  const selectedItem = consultation ?? previewItem;
  const matchingPractitioners = previewItem ? bookingResources(previewItem, branchId) : [];
  const activeResource = consultation ? {id:consultation.resourceId,displayLabel:consultation.resourceId} : matchingPractitioners.find(r => r.id === selectedResourceId) ?? matchingPractitioners[0];
  const bookable = !!activeResource && selectedItem?.availabilityStatus !== 'UNVERIFIED_AVAILABILITY';

  const capacitySample = computeSlotCapacity(
    selectedItem?.stream === 'DIAGNOSTIC_LAB' ? 10 : 15
  );

  const slotUtcIso = consultation?.slotUtcIso ?? `${dates[selectedDateIdx].datePrefix}${IST_30M_WINDOWS[selectedWindowIdx].timeUtcSuffix}`;

  const selection = JSON.stringify([branchId, selectedItem?.id, activeResource?.id, familyMemberId, slotUtcIso]);
  const matchingDraft = savedIntent && savedIntent.branchId === branchId && savedIntent.itemId === selectedItem?.id &&
    savedIntent.practitionerId === activeResource?.id && savedIntent.familyMemberId === familyMemberId && savedIntent.slotUtcIso === slotUtcIso;
  const holdId = verifiedHold?.selection === selection ? verifiedHold.id : matchingDraft ? savedIntent.holdId : undefined;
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
  const buildCurrentIntent = (returnPath: '/book' | '/checkout'): PendingBookingIntent | null => {
    if (!bookable || !selectedItem || !activeResource) return null;
    const same = matchingDraft && savedIntent.holdId === holdId && savedIntent.paymentMode === paymentMode && savedIntent.rebookingConsent === rebookingConsent;
    const requestKey = (same && savedIntent.requestKey) || operationKey({ branchId, item: selectedItem.id,
      resource: activeResource.id, slotUtcIso, familyMemberId, paymentMode, rebookingConsent, holdId });
    const famLabel = consultation ? (familyMemberId==='fam-self'?'Self':'Dependent') :
      SYNTHETIC_FAMILY_PROFILES.find((f) => f.id === familyMemberId)?.label ?? 'Self';
    return {
      mode:
        selectedItem.stream === 'DIAGNOSTIC_LAB' ? 'DIAGNOSTIC_TEST' : 'APPOINTMENT',
      branchId,
      itemId: selectedItem.id,
      practitionerId: activeResource.id,
      datePrefix: slotUtcIso.slice(0,10),
      slotUtcIso,
      familyMemberId,
      familyMemberLabel: famLabel,
      rebookingConsent,
      requestKey, paymentMode, expiresAt, holdId, reconciliationRequired,
      quotedPaise: holdId && matchingDraft ? savedIntent.quotedPaise : undefined,
      pendingBookingReference: resumePaymentRef.trim(),
      returnPath,
      savedAtIso: new Date().toISOString(),
    };
  };

  const handleSaveAndLogin = () => {
    const intent = buildCurrentIntent('/checkout');
    if (!intent || isSubmitting || submitted || reconciliationRequired) return;
    savePendingBookingIntent(intent);
    onNavigate('/login');
  };

  const handleContinueToCheckout = () => {
    if (!bookable || holdExpired || submitted || isSubmitting || reconciliationRequired) {
      return;
    }
    const intent = buildCurrentIntent('/checkout');
    if (intent) savePendingBookingIntent(intent);
    onNavigate('/checkout');
  };

  const handleRevalidateCapacityHold = async () => {
    if (!bookable || !activeResource || isSubmitting || submitted || reconciliationRequired) return;
    setIsSubmitting(true);
    setGatewayError(null);
    setVerifiedSuccess(null);
    try {
      const res = await apiClient.requestWithTimeout(
        '/api/v1/booking-holds',
        {
          method: 'POST',
          idempotencyKey: operationKey({hold: true, branchId, service: selectedItem.id, resource: activeResource.id, familyMemberId, slotUtcIso, expiresAt}),
          headers: { 'Content-Type': 'application/json', ...(sessionRef?{'X-Workspace-Session':sessionRef}:{}) },
          body: JSON.stringify({ branchId, serviceId: selectedItem.id, practitionerId: activeResource.id, patientId: familyMemberId, slotStartIso: slotUtcIso }),
        }
      );
      if (!res.ok) {
        setGatewayError(res.error);
        setFlowInfo(
          'Capacity was not revalidated. The timer has not been extended.'
        );
      } else {
        const hold = res.data as {expires_at?: string; hold_id?: string; price_snapshot?: {price_paise?: number; currency?: string}} | null;
        const quotedPaise = hold?.price_snapshot?.price_paise;
        if (consultation && (!Number.isSafeInteger(quotedPaise) || !quotedPaise || quotedPaise < 0 || hold?.price_snapshot?.currency !== 'INR')) {
          setFlowInfo('Server price unavailable. Do not proceed to checkout.');
          return;
        }
        if (consultation && quotedPaise !== consultation.pricePaise) {
          setFlowInfo('The price changed. Return to booking options to review the latest price.');
          return;
        }
        const expiry = Date.parse(hold?.expires_at ?? '');
        if (typeof hold?.hold_id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(hold.hold_id) || !(expiry > Date.now())) {
          setFlowInfo('The server did not return a valid, unexpired hold.');
          return;
        }
        const intent = buildCurrentIntent('/checkout');
        if (intent) savePendingBookingIntent({...intent, holdId:hold.hold_id, expiresAt:expiry, quotedPaise, requestKey:undefined});
        setVerifiedHold({selection, id: hold.hold_id});
        setExpiresAt(expiry);
        setFlowInfo('Capacity revalidated. Review the updated expiry before checkout.');
      }
    } catch {
      setFlowInfo('Request not confirmed. Check existing activity before retrying.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const showSandboxStatus = (ref: string, status: string, bookingStatus: string) => {
    const current = loadPendingBookingIntent();
    // A late response must not clear a newer draft or an unrelated checkout.
    if (status === 'SUCCESS' && bookingStatus === 'CONFIRMED' &&
        current?.reconciliationRequired && current.pendingBookingReference === ref &&
        current === savedIntent) {
      clearPendingBookingIntent();
      setSubmitted(true);
      setReconciliationRequired(false);
      setResumePaymentRef('');
    }
    setSandboxClosed(['SUCCESS','REFUND_REQUIRED','EXPIRED','TERMINATED'].includes(status));
    setFlowInfo(sandboxNotice(status,bookingStatus));
  };
  const openSandbox = async (syncOnly: boolean) => {
    const ref = savedIntent?.pendingBookingReference;
    if (!ref || ref !== resumePaymentRef || isSubmitting || (!syncOnly && (holdExpired || sandboxClosed))) return;
    setIsSubmitting(true);
    setGatewayError(null);
    setFlowInfo(null);
    try {
      const result = syncOnly
        ? await syncSandboxOrder(ref, sessionRef)
        : await runSandboxCheckout(ref, operationKey({ sandbox: ref }), sessionRef);
      showSandboxStatus(ref, result.status, result.bookingStatus);
    } catch {
      setFlowInfo('Sandbox checkout could not be verified. Check the existing payment reference before retrying.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResumePendingReference = async () => {
    if (isSubmitting || submitted) return;
    const pattern = consultation ? /^PG[0-9]{6}_[A-F0-9]{12}$/ : /^[a-zA-Z0-9_-]{4,64}$/;
    if (!pattern.test(resumePaymentRef.trim())) {
      setFlowInfo('Enter a valid booking or payment reference.');
      return;
    }
    if (savedIntent?.reconciliationRequired && savedIntent.pendingBookingReference !== resumePaymentRef.trim()) {
      setFlowInfo('This reference cannot be matched to the unresolved request. Contact the desk before retrying.');
      return;
    }
    const pending = buildCurrentIntent('/checkout');
    // A consultation lookup is read-only: a mistyped reference must not
    // replace a valid hold or permanently lock a fresh draft.
    if (!consultation && pending && !savedIntent?.reconciliationRequired) {
      savePendingBookingIntent({...pending,reconciliationRequired:true});
      setReconciliationRequired(true);
    }
    setIsSubmitting(true);
    setGatewayError(null);
    setVerifiedSuccess(null);
    setReconcilePreviewState('IDLE');
    setFlowInfo(null);
    try {
      const res = await apiClient.requestWithTimeout(
        `/api/v1/payments/${encodeURIComponent(resumePaymentRef.trim())}/reconcile`,
        {
          method: 'GET',
          headers: sessionRef ? { 'X-Workspace-Session': sessionRef } : {},
          cache: 'no-store',
        }
      );
      if (!res.ok) {
        setGatewayError(res.error);
      } else {
        const payment = res.data as { status?: string; paymentReference?: string; environment?: string; bookingStatus?:string } | null;
        if (payment?.paymentReference !== resumePaymentRef.trim()) {
          setFlowInfo('Payment could not be matched. Check the reference with the desk before retrying.');
        } else if (payment.environment === 'sandbox') {
          showSandboxStatus(payment.paymentReference, payment.status ?? '', payment.bookingStatus ?? '');
        } else if (payment.status === 'SUCCESS' || payment.status === 'PAID') {
          setVerifiedSuccess('The server confirms payment. Check the booking separately; do not pay again.');
        } else {
          if (!consultation && payment.status === 'FAILED' && pending && (!savedIntent?.reconciliationRequired || savedIntent.pendingBookingReference === payment.paymentReference)) {
            setReconciliationRequired(false);
            savePendingBookingIntent({...pending,reconciliationRequired:false});
          }
          setFlowInfo(payment.status === 'FAILED' ? 'Payment failed. Check capacity before retrying.' : 'Payment is not settled. Do not start another payment.');
        }
      }
    } catch {
      setFlowInfo('Request not confirmed. Check existing activity before retrying.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyServerCheckout = async () => {
    const intent = buildCurrentIntent('/checkout');
    if (!intent || !activeResource || isSubmitting || submitted || reconciliationRequired || resumePaymentRef.trim() || Date.now() >= expiresAt) return;
    if (CLIENT_RUNTIME_CONFIG.backendConfigured && (!intent.holdId || (consultation && !totalPaise))) {
      setFlowInfo('Revalidate capacity to obtain a current hold for this selection before submitting.');
      return;
    }
    savePendingBookingIntent({...intent, reconciliationRequired:true});
    setIsSubmitting(true);
    setGatewayError(null);
    setVerifiedSuccess(null);

    try {
      const result = await reserveSlotViaUnifiedEngine({
        channel: 'PUBLIC_WEB',
        actorRole: UserRole.PATIENT,
        branchId,
        assignedBranchId: branchId,
        item: selectedItem,
        resourceId: activeResource.id,
        patientId: familyMemberId,
        slotStartUtcIso: slotUtcIso,
        durationMinutes: 30,
        paymentMode,
        rebookingAfter30DaysConsent: rebookingConsent,
        idempotencyKey: intent.requestKey,
        sessionRef,
        holdId: intent.holdId,
      });
      if (!result.ok) {
        if (result.error.httpStatus >= 500 && result.error.code !== 'BACKEND_NOT_CONFIGURED' && result.error.code !== 'FEATURE_DISABLED_FAIL_CLOSED') {
          setReconciliationRequired(true);
        } else {
          savePendingBookingIntent(intent);
        }
        setGatewayError(result.error);
      } else {
        if (consultation) {
          const pending = result.data as {status?: string; paymentReference?: string} | null;
          const ref = pending?.paymentReference;
          setReconciliationRequired(true);
          if (pending?.status !== 'PENDING_PAYMENT' || !ref || !/^PG\d{6}_[A-F0-9]{12}$/.test(ref)) {
            setFlowInfo('Booking outcome unknown. Check with the desk before retrying.');
            return;
          }
          savePendingBookingIntent({...intent, reconciliationRequired:true, pendingBookingReference:ref});
          setResumePaymentRef(ref);
          setFlowInfo(CLIENT_RUNTIME_CONFIG.fastApiBaseUrl === '/local-api' ? 'Local reservation pending payment. No charge was made or appointment confirmed.' : 'Reservation pending payment. No charge or confirmation yet.');
          return;
        }
        setSubmitted(true);
        clearPendingBookingIntent();
        setVerifiedSuccess(
          `Booking request received (${result.correlationId}). Check the patient portal for booking and payment status.`
        );
      }
    } catch {
      setReconciliationRequired(true);
      setFlowInfo('Request not confirmed. Check existing activity before retrying.');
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
            className={`min-h-[40px] px-2 sm:px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              stepMode === 'book'
                ? 'bg-[#082447] text-white'
                : 'text-[#334E68] hover:text-[#082447]'
            }`}
          >
            1. Slot &amp; Hold
          </button>
          <button
            type="button"
            disabled={!bookable || holdExpired || submitted || isSubmitting || reconciliationRequired}
            onClick={handleContinueToCheckout}
            className={`min-h-[40px] px-2 sm:px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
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
        {consultation&&sessionRef&&<SessionRef.Provider value={sessionRef}><PatientSelector branch={branchId} value={familyMemberId} disabled={isSubmitting||submitted||reconciliationRequired||!!holdId&&!holdExpired} change={setFamilyMemberId}/></SessionRef.Provider>}
        {/* Hold countdown banner */}
        <div className="rounded-xl border border-[#E2DDD0] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs">
            <Clock className="w-4 h-4 text-[#7A5912] shrink-0" aria-hidden="true" />
            <div>
              <span className="font-semibold text-[#082447]">
                Booking window:{' '}
              </span>
              <span className="font-mono font-bold tabular-nums text-[#082447]">
                {consultation && !holdId ? 'Not held' : holdExpired ? '00:00 (EXPIRED)' : `${holdMin}:${holdSec}`}
              </span>
              <span className="text-[#4A5D75] ml-2">
                {holdExpired ? 'Expired. Revalidate before checkout.' : holdId ? 'Server hold received for this selection.' : consultation ? 'Revalidate to request a hold.' : 'Preview only. A timer does not guarantee capacity.'}
              </span>
            </div>
          </div>
          <Button
            variant="outline"
            disabled={isSubmitting || !bookable || submitted || reconciliationRequired}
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
                    value={activeResource?.id ?? ''}
                    onChange={(e) => setSelectedResourceId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                  >
                    {!activeResource && <option value="">No matching resource at this branch</option>}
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
                    {dates.map((d, idx) => (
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
                  <div>Practitioner / Resource: {activeResource?.displayLabel ?? 'Unavailable — change branch or service'}</div>
                  <div className="font-mono text-[#082447]">
                    {dates[selectedDateIdx].label} ·{' '}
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
                    holdExpired || !bookable || submitted || isSubmitting || reconciliationRequired
                  }
                  onClick={handleContinueToCheckout}
                >
                  <CalendarCheck2 className="w-4 h-4" aria-hidden="true" />
                  <span>Proceed to Checkout</span>
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={!bookable || holdExpired || submitted || isSubmitting || reconciliationRequired}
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
                ].filter(mode => !consultation || mode !== PaymentAllocationMode.CASHFREE_BUSY_SLOT_ADVANCE).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={isSubmitting || submitted || reconciliationRequired}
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
                      Requires server verification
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
                {!consultation && <><div className="text-xs font-semibold text-[#082447]">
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
                      Payment Failed / Expired Hold: Hold capacity was safely released without overbooking. Reconcile the existing reference before retrying.
                    </span>
                  </div>
                )}

                </>}
                <div className="pt-3 border-t border-[#E2DDD0] space-y-2">
                  <label
                    htmlFor="resume-payment-ref"
                    className="block text-xs font-semibold text-[#082447]"
                  >
                    Resume Pending Payment by Booking / PG Reference (Pending is NOT Success)
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="resume-payment-ref" maxLength={64} disabled={isSubmitting || submitted}
                      type="text"
                      value={resumePaymentRef}
                      onChange={(e) => setResumePaymentRef(e.target.value)}
                      placeholder={consultation ? 'Payment reference' : 'PG261212_A1B2C3D4E5F6 or APT-SYN-01'}
                      className="flex-1 min-h-[40px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 font-mono text-xs text-[#082447]"
                    />
                    <Button
                      variant="outline"
                      disabled={isSubmitting || submitted || !resumePaymentRef.trim()}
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
                  {consultation && <div>{new Date(slotUtcIso).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST · {familyMemberId==='fam-self'?'Self':'Dependent'}</div>}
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
                {(resumePaymentRef.trim() || reconciliationRequired) && (
                  <p role="status" className="text-xs">Resolve the existing payment with the desk before a new checkout. Do not pay twice.</p>
                )}
                {consultation && sandboxCheckoutEnabled && reconciliationRequired && savedIntent?.pendingBookingReference && (
                  <div className="space-y-2">
                    <p className="text-xs">Sandbox only. Use test payment details. No live charges.</p>
                    <Button disabled={isSubmitting || sandboxClosed || holdExpired || resumePaymentRef !== savedIntent.pendingBookingReference}
                      onClick={() => openSandbox(false)}>Open Cashfree sandbox</Button>
                    <Button variant="outline" disabled={isSubmitting || resumePaymentRef !== savedIntent.pendingBookingReference}
                      onClick={() => openSandbox(true)}>Check sandbox status</Button>
                  </div>
                )}
                <Button
                  variant="gold"
                  className="w-full"
                  disabled={(!!consultation && (!holdId || savedIntent?.quotedPaise !== consultation.pricePaise)) || isSubmitting || submitted || reconciliationRequired || !!resumePaymentRef.trim() || !bookable || holdExpired || reconcilePreviewState !== 'IDLE'}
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

function PatientSelector({branch,value,disabled,change}:{branch:string;value:string;disabled:boolean;change:(v:string)=>void}){
 const list=useRead(`/branches/${branch}/family`,familySchema);
 const people=list.data?.links.filter(l=>l.patient)??[];
 return <Boundary load={list}><label>Booking for<select className={field} value={value} disabled={disabled} onChange={e=>change(e.target.value)}>
 <option value="fam-self">Self</option>{people.map(p=><option key={p.id} value={p.patient!}>{p.name} · {p.patient!.slice(0,8)}</option>)}
 {value!=='fam-self'&&!people.some(p=>p.patient===value)&&<option disabled value={value}>Dependent access unavailable</option>}
 </select></label></Boundary>
}
