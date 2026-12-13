import { useEffect, useState } from 'react';
import { AlertTriangle, CalendarCheck2, FlaskConical, ShieldAlert, X } from 'lucide-react';
import { AppStructuredError, createCorrelationId } from '../../core/errors';
import { reserveSlotViaUnifiedEngine } from '../../modules/appWorkflows';
import {
  CENTRAL_CATALOGUE_ITEMS,
  CentralCatalogueItem,
  formatCataloguePrice,
} from '../../modules/centralCatalogue';
import { BRANCH_DEFINITIONS, SYNTHETIC_RESOURCES } from '../../modules/moduleRegistry';
import {
  PendingBookingIntent,
  savePendingBookingIntent,
} from '../../modules/screenRegistry';
import {
  computePercentagePaise,
  computeSlotCapacity,
  formatInrFromPaise,
} from '../../modules/sharedPolicies';
import {
  BranchId,
  PaymentAllocationMode,
  ResourceCategory,
  UserRole,
} from '../../types/domain';
import { Button } from './Button';
import { StatusChip } from './StatusChip';

export type BookingIntentMode = 'APPOINTMENT' | 'DIAGNOSTIC_TEST';

interface BookingCheckoutModalProps {
  isOpen: boolean;
  mode: BookingIntentMode;
  initialBranchId: BranchId;
  initialItemId?: string | null;
  catalogueItems?: readonly CentralCatalogueItem[];
  onClose: () => void;
  onSwitchMode: (nextMode: BookingIntentMode) => void;
  onContinueFullFlow?: (targetPath: '/book' | '/login') => void;
}

const SAMPLE_IST_WINDOWS = [
  { label: 'Tomorrow · 09:30 – 10:00 IST', utcIso: '2026-12-13T04:00:00.000Z' },
  { label: 'Tomorrow · 10:00 – 10:30 IST', utcIso: '2026-12-13T04:30:00.000Z' },
  { label: 'Tomorrow · 11:30 – 12:00 IST', utcIso: '2026-12-13T06:00:00.000Z' },
];

export function BookingCheckoutModal({
  isOpen,
  mode,
  initialBranchId,
  initialItemId,
  catalogueItems = CENTRAL_CATALOGUE_ITEMS,
  onClose,
  onSwitchMode,
  onContinueFullFlow,
}: BookingCheckoutModalProps) {
  const [branchId, setBranchId] = useState<BranchId>(initialBranchId);
  const [selectedServiceId, setSelectedServiceId] = useState<string>(
    initialItemId ?? (mode === 'APPOINTMENT' ? 'SRV-DIET-01' : 'PKG-WELLNESS')
  );
  const [slotUtcIso, setSlotUtcIso] = useState<string>(SAMPLE_IST_WINDOWS[0].utcIso);
  const [paymentMode, setPaymentMode] = useState<PaymentAllocationMode>(
    PaymentAllocationMode.CASHFREE_ONLINE_30
  );
  const [patientName, setPatientName] = useState('');
  const [phone, setPhone] = useState('');
  const [rebookingAfter30DaysConsent, setRebookingAfter30DaysConsent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [structuredError, setStructuredError] = useState<AppStructuredError | null>(null);
  const [validationIssue, setValidationIssue] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setBranchId(initialBranchId);
    setStructuredError(null);
    setValidationIssue(null);
    if (initialItemId) {
      setSelectedServiceId(initialItemId);
    } else {
      setSelectedServiceId(mode === 'APPOINTMENT' ? 'SRV-DIET-01' : 'PKG-WELLNESS');
    }
  }, [isOpen, initialBranchId, initialItemId, mode]);

  if (!isOpen) return null;

  const streamFilter =
    mode === 'APPOINTMENT' ? 'CLINICAL_CONSULTATION' : 'DIAGNOSTIC_LAB';
  const eligibleServices = catalogueItems.filter((s) => s.stream === streamFilter);
  const activeService =
    eligibleServices.find((s) => s.id === selectedServiceId) ?? eligibleServices[0];

  const matchingResources = SYNTHETIC_RESOURCES.filter((r) =>
    mode === 'APPOINTMENT'
      ? r.category !== ResourceCategory.LAB_RESOURCE && r.branchId === branchId
      : r.category === ResourceCategory.LAB_RESOURCE
  );
  const selectedResource = matchingResources[0] ?? SYNTHETIC_RESOURCES[0];

  const slotCapacity = computeSlotCapacity(activeService.slotMinutes);
  const payPercentage: 30 | 100 =
    paymentMode === PaymentAllocationMode.CASHFREE_ONLINE_100 ? 100 : 30;
  const dueNowPaise =
    activeService.pricePaise !== null
      ? computePercentagePaise(activeService.pricePaise, payPercentage)
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setValidationIssue(null);
    setStructuredError(null);

    if (patientName.trim().length < 2) {
      setValidationIssue('Please enter the patient name (at least 2 characters).');
      return;
    }
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) {
      setValidationIssue('Please enter a valid 10-digit mobile number.');
      return;
    }

    setIsSubmitting(true);
    try {
      const idempotencyKey = createCorrelationId('pub_bk');
      const targetBranch =
        mode === 'DIAGNOSTIC_TEST' && !activeService.branches.includes(branchId)
          ? activeService.branches[0]
          : branchId;
      const res = await reserveSlotViaUnifiedEngine({
        channel: 'PUBLIC_WEB',
        actorRole: UserRole.PATIENT,
        branchId: targetBranch,
        assignedBranchId: targetBranch,
        item: activeService,
        resourceId: selectedResource.id,
        patientId: `SYN-WEB-${digits.slice(-4)}`,
        slotStartUtcIso: slotUtcIso,
        durationMinutes: 30,
        paymentMode,
        rebookingAfter30DaysConsent,
        idempotencyKey,
      });
      if (!res.ok) {
        setStructuredError(res.error);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenFullWorkflow = (targetPath: '/book' | '/login') => {
    const targetBranch =
      mode === 'DIAGNOSTIC_TEST' && !activeService.branches.includes(branchId)
        ? activeService.branches[0]
        : branchId;
    const intent: PendingBookingIntent = {
      mode,
      branchId: targetBranch,
      itemId: activeService.id,
      practitionerId: selectedResource.id,
      datePrefix: slotUtcIso.slice(0, 10),
      slotUtcIso,
      familyMemberId: 'fam-self',
      familyMemberLabel:
        patientName.trim().length > 0
          ? `${patientName.trim()} (Draft)`
          : 'Self (Primary Account Holder)',
      rebookingConsent: rebookingAfter30DaysConsent,
      returnPath: '/checkout',
      savedAtIso: new Date().toISOString(),
    };
    savePendingBookingIntent(intent);
    onClose();
    onContinueFullFlow?.(targetPath);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#082447]/60 backdrop-blur-[2px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="booking-modal-title"
    >
      <div className="w-full max-w-xl rounded-2xl bg-white border border-[#E2DDD0] shadow-[0_10px_28px_-6px_rgba(8,36,71,0.22)] overflow-hidden my-auto">
        <div className="px-6 py-4 bg-[#082447] text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            {mode === 'APPOINTMENT' ? (
              <CalendarCheck2 className="w-5 h-5 text-[#C99A38] shrink-0" aria-hidden="true" />
            ) : (
              <FlaskConical className="w-5 h-5 text-[#C99A38] shrink-0" aria-hidden="true" />
            )}
            <h2
              id="booking-modal-title"
              className="text-base sm:text-lg font-bold text-white truncate"
            >
              {mode === 'APPOINTMENT'
                ? 'Book Consultation Appointment'
                : 'Book Diagnostic Test / Package'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close booking drawer"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-white/90 hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          <div className="flex items-center gap-2 p-1 rounded-xl bg-[#F3EFE4] border border-[#E2DDD0]">
            <button
              type="button"
              onClick={() => {
                setStructuredError(null);
                setValidationIssue(null);
                onSwitchMode('APPOINTMENT');
              }}
              className={`flex-1 min-h-[40px] px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                mode === 'APPOINTMENT'
                  ? 'bg-[#082447] text-white'
                  : 'text-[#082447] hover:bg-white/60'
              }`}
            >
              Consultation Slot
            </button>
            <button
              type="button"
              onClick={() => {
                setStructuredError(null);
                setValidationIssue(null);
                onSwitchMode('DIAGNOSTIC_TEST');
              }}
              className={`flex-1 min-h-[40px] px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                mode === 'DIAGNOSTIC_TEST'
                  ? 'bg-[#082447] text-white'
                  : 'text-[#082447] hover:bg-white/60'
              }`}
            >
              Diagnostic Test / Package
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StatusChip
              tone="warning"
              label="Fail-Closed Checkout: FastAPI & Cashfree Sandbox Disconnected"
            />
            {activeService.isOutsourced && (
              <StatusChip tone="warning" label="Outsourced Diagnostic Partner Order" />
            )}
            {activeService.availabilityStatus === 'UNVERIFIED_AVAILABILITY' && (
              <StatusChip tone="danger" label="Unverified Availability — Desk Confirmation Required" />
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="booking-branch"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  Jaipur Branch
                </label>
                <select
                  id="booking-branch"
                  value={mode === 'DIAGNOSTIC_TEST' && !activeService.branches.includes(branchId)
                    ? activeService.branches[0]
                    : branchId}
                  onChange={(e) => setBranchId(e.target.value as BranchId)}
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                >
                  {BRANCH_DEFINITIONS.filter((b) =>
                    activeService.branches.includes(b.id)
                  ).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.locality} ({b.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="booking-service"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  {mode === 'APPOINTMENT' ? 'Consultation Service' : 'Diagnostic Test / Package'}
                </label>
                <select
                  id="booking-service"
                  value={activeService.id}
                  onChange={(e) => setSelectedServiceId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                >
                  {eligibleServices.map((srv) => (
                    <option key={srv.id} value={srv.id}>
                      {srv.title} ({formatCataloguePrice(srv.pricePaise)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="booking-slot"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  30-Minute IST Window
                </label>
                <select
                  id="booking-slot"
                  value={slotUtcIso}
                  onChange={(e) => setSlotUtcIso(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                >
                  {SAMPLE_IST_WINDOWS.map((win) => (
                    <option key={win.utcIso} value={win.utcIso}>
                      {win.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="booking-payment-mode"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  Payment Allocation
                </label>
                <select
                  id="booking-payment-mode"
                  value={paymentMode}
                  onChange={(e) =>
                    setPaymentMode(e.target.value as PaymentAllocationMode)
                  }
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                >
                  <option value={PaymentAllocationMode.CASHFREE_ONLINE_30}>
                    Cashfree Online 30% Advance
                  </option>
                  <option value={PaymentAllocationMode.CASHFREE_ONLINE_100}>
                    Cashfree Online 100% Full
                  </option>
                  <option value={PaymentAllocationMode.CASHFREE_BUSY_SLOT_ADVANCE}>
                    Busy-Slot Advance Snapshot
                  </option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="booking-patient-name"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  Patient Full Name
                </label>
                <input
                  id="booking-patient-name"
                  type="text"
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                  placeholder="Enter patient name"
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447] placeholder:text-[#4A5D75]"
                />
              </div>

              <div>
                <label
                  htmlFor="booking-patient-phone"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  Mobile Number (India)
                </label>
                <input
                  id="booking-patient-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447] placeholder:text-[#4A5D75]"
                />
              </div>
            </div>

            <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 space-y-2 text-xs text-[#334E68]">
              <div className="flex items-center justify-between gap-4">
                <span>Catalogue Price ({activeService.priceSourceNote})</span>
                <span className="font-mono tabular-nums font-semibold text-[#082447] whitespace-nowrap">
                  {formatCataloguePrice(activeService.pricePaise)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span>Selected Online Advance ({payPercentage}%)</span>
                <span className="font-mono tabular-nums font-bold text-[#082447] whitespace-nowrap">
                  {dueNowPaise !== null
                    ? formatInrFromPaise(dueNowPaise)
                    : 'Contact for Pricing'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span>30-Min Window Capacity / Invoice Stream</span>
                <span className="font-mono tabular-nums text-[#082447]">
                  {slotCapacity.capacityPerWindow} slot ·{' '}
                  {mode === 'APPOINTMENT' ? 'CONSULTATION' : 'DIAGNOSTIC'}
                </span>
              </div>
              {activeService.clarificationNote && (
                <div className="pt-2 border-t border-[#E2DDD0] text-[11px] font-medium text-[#78350F]">
                  Note: {activeService.clarificationNote}
                </div>
              )}
              <p className="pt-2 border-t border-[#E2DDD0] text-[11px] leading-relaxed">
                5-hour cancellation policy: full paid refund if cancelled &gt;= 5 hours before visit; zero automatic refund &lt; 5 hours. Doctor unavailability grants free reschedule or full auto-refund at 5 hours.
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#334E68] cursor-pointer">
              <input
                type="checkbox"
                checked={rebookingAfter30DaysConsent}
                onChange={(e) => setRebookingAfter30DaysConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[#D8D0BE] accent-[#082447]"
              />
              <span>
                Opt-in to consented follow-up reminders after 30 days (subject to clinician appropriateness review; optional).
              </span>
            </label>

            {validationIssue && (
              <div
                role="alert"
                className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#7F1D1D] flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{validationIssue}</span>
              </div>
            )}

            {structuredError && (
              <div
                role="alert"
                className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#78350F] space-y-1"
              >
                <div className="font-mono font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {structuredError.code} · HTTP {structuredError.httpStatus} ·{' '}
                    {structuredError.correlationId}
                  </span>
                </div>
                <p className="leading-relaxed">{structuredError.safeMessage}</p>
              </div>
            )}

            <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
              {onContinueFullFlow ? (
                <button
                  type="button"
                  onClick={() => handleOpenFullWorkflow('/book')}
                  className="text-xs font-semibold text-[#082447] underline underline-offset-4 hover:text-[#7A5912] text-left"
                >
                  Open Step-by-Step Booking &amp; Family Flow
                </button>
              ) : (
                <span />
              )}
              <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-3">
                <Button variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={
                    isSubmitting ||
                    activeService.availabilityStatus === 'UNVERIFIED_AVAILABILITY'
                  }
                >
                  {isSubmitting
                    ? 'Checking FastAPI Gateway...'
                    : activeService.availabilityStatus === 'UNVERIFIED_AVAILABILITY'
                      ? 'Unavailable (Unverified)'
                      : activeService.pricePaise === null
                        ? 'Request Desk Scheduling'
                        : mode === 'APPOINTMENT'
                          ? 'Submit Appointment Request'
                          : 'Submit Diagnostic Order'}
                </Button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
