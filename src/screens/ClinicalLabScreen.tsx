import { useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  FlaskConical,
  Lock,
  ScanBarcode,
  Stethoscope,
} from 'lucide-react';
import { useOperationKey } from '../core/useOperationKey';
import { apiClient } from '../api/apiClient';
import { Button } from '../components/shared/Button';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import { TableCard } from '../components/shared/TableCard';
import { AppStructuredError } from '../core/errors';
import {
  evaluateDoctorDiagnosticReferral,
  evaluateLabStageTransition,
  LabWorkflowStage,
} from '../modules/appWorkflows';
import {
  CENTRAL_CATALOGUE_ITEMS,
  CentralCatalogueItem,
  formatCataloguePrice,
} from '../modules/centralCatalogue';
import {
  evaluateClinicalAmendment,
  evaluateRecallEligibility,
  formatQueueToken,
} from '../modules/policyEngine';
import { ScreenRegistryEntry } from '../modules/screenRegistry';
import { formatInrFromPaise, formatKolkataDateTime, upcomingClinicDates } from '../modules/sharedPolicies';
import { BranchId, DiagnosticOrderStatus, PaymentAllocationMode, RoleDefinition, UserRole } from '../types/domain';

interface ClinicalLabScreenProps {
  route: ScreenRegistryEntry;
  subView: 'doctor' | 'lab';
  catalogueItems?: readonly CentralCatalogueItem[];
  activeBranchScope: 'ALL' | BranchId;
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
}

const stageByStatus: Record<DiagnosticOrderStatus, LabWorkflowStage> = {
  [DiagnosticOrderStatus.REGISTERED]: 'ORDERED',
  [DiagnosticOrderStatus.SAMPLE_COLLECTED]: 'BARCODE_COLLECTED',
  [DiagnosticOrderStatus.PROCESSING]: 'PROCESSING',
  [DiagnosticOrderStatus.REPORT_READY]: 'VERIFIED',
  [DiagnosticOrderStatus.RELEASED]: 'RELEASED',
};

export function ClinicalLabScreen({
  route,
  subView,
  catalogueItems = CENTRAL_CATALOGUE_ITEMS,
  activeBranchScope,
  activeRole,
  onSelectRole,
  onNavigate,
}: ClinicalLabScreenProps) {
  const [practitionerMode, setPractitionerMode] = useState<'DOCTOR' | 'DIETITIAN'>(
    'DIETITIAN'
  );
  const [scheduleGranularity, setScheduleGranularity] = useState<'DAILY' | 'MONTHLY'>(
    'DAILY'
  );
  const [vitalsDraft, setVitalsDraft] = useState({ bp: '', weightKg: '', bmi: '' });
  const [amendmentReason, setAmendmentReason] = useState('');
  const [prescriptionSigned, setPrescriptionSigned] = useState(false);
  const [selectedTestIds, setSelectedTestIds] = useState<string[]>([]);
  const [patientAcceptedInternalLab, setPatientAcceptedInternalLab] = useState(false);
  const [recallApproved, setRecallApproved] = useState(false);

  const [labStages, setLabStages] = useState<Record<string, LabWorkflowStage>>({});
  const [gatewayError, setGatewayError] = useState<AppStructuredError | null>(null);
  const [verifiedSuccess, setVerifiedSuccess] = useState<string | null>(null);
  const [clinicalInfoNotice, setClinicalInfoNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const appointments = apiClient.getSyntheticAppointments(
    activeBranchScope,
    activeRole.role
  );
  const [visitId, setVisitId] = useState('');
  const visit = appointments.find(a => a.id === visitId) ?? appointments[0];
  const orderKey = useOperationKey('clinical');
  const labOrders = apiClient.getSyntheticDiagnosticOrders(
    activeBranchScope,
    activeRole.role
  );
  const labTestsOnly = catalogueItems.filter(
    (c) =>
      c.stream === 'DIAGNOSTIC_LAB' &&
      c.availabilityStatus !== 'UNVERIFIED_AVAILABILITY'
  );

  const toggleLabPanelSelection = (id: string) => {
    setPatientAcceptedInternalLab(false);
    setPrescriptionSigned(false);
    setSelectedTestIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const referralDecision = evaluateDoctorDiagnosticReferral({
    selectedTestIds,
    patientAcceptedInternalLab,
    prescriptionSigned,
  });

  const handleSaveClinicalEncounter = async (e: React.FormEvent) => {
    e.preventDefault();
    setGatewayError(null);
    setVerifiedSuccess(null);
    setClinicalInfoNotice(null);

    if (!visit || !prescriptionSigned || isSubmitting) {
      setClinicalInfoNotice('Choose a visit and sign the plan before saving.');
      return;
    }
    const amend = evaluateClinicalAmendment({
      signedByClinicianId: activeRole.role === UserRole.DOCTOR ? 'DOC-SYN-01' : '',
      amendmentReason: amendmentReason.trim(),
      mutatesFinancialState: false,
    });
    if (!amend.allowed) {
      setClinicalInfoNotice(`[${amend.code}] ${amend.reason}`);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiClient.requestWithTimeout('/api/v1/clinical/encounters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        idempotencyKey: orderKey({visit: visit.id,vitalsDraft,selectedTestIds,patientAcceptedInternalLab,amendmentReason}),
        body: JSON.stringify({
          appointmentId: visit.id,
          prescriptionSigned,
          amendmentReason: amendmentReason.trim(),
          vitals: vitalsDraft,
          selectedTestIds,
          patientAcceptedInternalLab,
          createsInternalOrder: false, // Only the explicit order action may create a payable order.
        }),
      });
      if (!res.ok) {
        setGatewayError(res.error);
      } else {
        setVerifiedSuccess('Encounter request received. Check its signed status in the clinical record.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateSingleInternalOrder = async () => {
    setGatewayError(null);
    setVerifiedSuccess(null);
    setClinicalInfoNotice(null);

    if (!visit || practitionerMode !== 'DOCTOR' || activeRole.role !== UserRole.DOCTOR || isSubmitting) return;
    if (!referralDecision.allowed || !referralDecision.data?.createsPayableInternalOrder) {
      setClinicalInfoNotice(`[${referralDecision.code}] ${referralDecision.reason}`);
      return;
    }

    setIsSubmitting(true);
    try {
      const targetBranch = visit.branchId;
      if (targetBranch !== BranchId.VAISHALI_NAGAR) {
        setClinicalInfoNotice('No laboratory resource is configured at this branch. Use an external referral.');
        return;
      }
      const collectionWindowIso = `${upcomingClinicDates()[0].datePrefix}T04:00:00.000Z`;
      const res = await apiClient.submitDiagnosticOrder({
        context: {
          orgId: 'org-precure-healthcare',
          branchId: targetBranch,
          assignedBranchId: targetBranch,
          channel: 'STAFF_PORTAL',
          actorRole: activeRole.role,
          idempotencyKey: orderKey({ visitId: visit.id, selectedTestIds, collectionWindowIso }),
        },
        patientId: visit.patientRef,
        labResourceId: 'res-syn-04',
        panelCodes: selectedTestIds,
        collectionWindowIso,
        durationMinutes: 30,
        paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_30,
      });
      if (!res.ok) {
        setGatewayError(res.error);
      } else {
        setVerifiedSuccess(
          `Single internal diagnostic order (${selectedTestIds.length} panels) created for laboratory collection.`
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLabTransition = async (
    orderId: string,
    currentStage: LabWorkflowStage,
    targetStage: LabWorkflowStage,
    paidPaise: number
  ) => {
    setGatewayError(null);
    setVerifiedSuccess(null);
    setClinicalInfoNotice(null);

    const check = evaluateLabStageTransition({
      currentStage,
      targetStage,
      actorRole: activeRole.role,
      barcodeAssigned: currentStage !== 'ORDERED' || targetStage === 'BARCODE_COLLECTED',
      paymentCollectedOrWaived: paidPaise > 0,
    });
    if (!check.allowed) {
      setClinicalInfoNotice(`[${check.code}] ${check.reason}`);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiClient.requestWithTimeout(
        `/api/v1/lab/orders/${encodeURIComponent(orderId)}/${targetStage.toLowerCase()}`,
        {
          method: 'POST',
          idempotencyKey: orderKey({orderId,currentStage,targetStage}),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentStage, targetStage }),
        }
      );
      if (!res.ok) {
        setGatewayError(res.error);
        setClinicalInfoNotice(
          `[${check.code}] ${check.reason} Durable stage update failed closed without FastAPI; lab stage unchanged.`
        );
        return;
      }
      if (!res.data || typeof res.data !== 'object' || !('stage' in res.data) || res.data.stage !== targetStage) {
        setClinicalInfoNotice('Laboratory stage not confirmed. Refresh the order before retrying.');
        return;
      }
      setLabStages((prev) => ({ ...prev, [orderId]: targetStage }));
      setVerifiedSuccess(`Lab order ${orderId} transitioned to ${targetStage}.`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const recallCheck = evaluateRecallEligibility({
    daysSinceLastVisit: 45,
    patientConsented: true,
    clinicianAppropriateApproved: recallApproved,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#7A5912]">
            {subView === 'doctor'
              ? 'Encounter -> Signed Plan -> Internal Lab vs External Referral -> Single Diagnostic Order'
              : 'Collection -> Processing -> Result Verification -> Authorized Release -> Private PDF'}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#082447]">
            {route.title}
          </h1>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant={subView === 'doctor' ? 'primary' : 'outline'}
            onClick={() => onNavigate('/doctor')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Doctor / Dietitian
          </Button>
          <Button
            variant={subView === 'lab' ? 'primary' : 'outline'}
            onClick={() => onNavigate('/lab')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Laboratory (PATHLAB)
          </Button>
          <Button
            variant="outline"
            onClick={() => onNavigate('/patient/reports')}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            Patient Private Reports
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
        infoNotice={clinicalInfoNotice}
      >
        {subView === 'doctor' ? (
          <>
            <div className="rounded-xl border border-[#E2DDD0] bg-white p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-sm font-bold text-[#082447] flex items-center gap-2">
                  <Stethoscope className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                  <span>Active Practitioner Mode &amp; Credential Scope</span>
                </div>
                <p className="text-xs text-[#334E68]">
                  {practitionerMode === 'DIETITIAN'
                    ? 'Dietitian workspace operates under Doctor role with scope-limited meal planning and non-drug guidance only (medication prescribing locked).'
                    : 'Medical Doctor mode subject to verified registration credentials (currently unpublished placeholder).'}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <div className="flex items-center gap-1 p-1 bg-[#F3EFE4] rounded-xl border border-[#E2DDD0]">
                  {(['DIETITIAN', 'DOCTOR'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        if (m === practitionerMode) return;
                        setPractitionerMode(m);
                        setPrescriptionSigned(false);
                        setPatientAcceptedInternalLab(false);
                        setSelectedTestIds([]);
                      }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                        practitionerMode === m
                          ? 'bg-[#082447] text-white'
                          : 'text-[#334E68]'
                      }`}
                    >
                      {m === 'DIETITIAN' ? 'Dietitian Workspace' : 'Medical Doctor'}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 p-1 bg-[#F3EFE4] rounded-xl border border-[#E2DDD0]">
                  {(['DAILY', 'MONTHLY'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setScheduleGranularity(g)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                        scheduleGranularity === g
                          ? 'bg-white text-[#082447]'
                          : 'text-[#334E68]'
                      }`}
                    >
                      {g === 'DAILY' ? 'Daily Queue' : 'Monthly Calendar'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <section className="lg:col-span-2 rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-5">
                <h2 className="text-base font-bold text-[#082447]">
                  Encounter, Signed Plan &amp; Single Internal Diagnostic Order Gate
                </h2>

                <form onChange={e => { if (!(e.target instanceof HTMLInputElement) || e.target.type !== 'checkbox') setPrescriptionSigned(false); }} onSubmit={handleSaveClinicalEncounter} className="space-y-4">
                  <label className="block text-xs font-semibold">Visit
                    <select value={visit?.id ?? ''} className="block w-full min-h-11 border rounded-xl px-3" onChange={e => {
                      setVisitId(e.target.value);
                      setRecallApproved(false);
                      setPrescriptionSigned(false);
                      setPatientAcceptedInternalLab(false);
                      setSelectedTestIds([]);
                      setAmendmentReason('');
                      setVitalsDraft({ bp: '', weightKg: '', bmi: '' });
                    }}>
                      {appointments.map(apt => <option key={apt.id} value={apt.id}>{apt.id} · {apt.practitionerLabel}</option>)}
                    </select>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label
                        htmlFor="doc-bp"
                        className="block text-xs font-semibold text-[#082447] mb-1"
                      >
                        Blood Pressure (Vitals)
                      </label>
                      <input
                        id="doc-bp"
                        type="text"
                        value={vitalsDraft.bp}
                        onChange={(e) =>
                          setVitalsDraft((p) => ({ ...p, bp: e.target.value }))
                        }
                        className="w-full min-h-[40px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 text-xs font-mono text-[#082447]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="doc-wt"
                        className="block text-xs font-semibold text-[#082447] mb-1"
                      >
                        Weight (kg)
                      </label>
                      <input
                        id="doc-wt"
                        type="text"
                        value={vitalsDraft.weightKg}
                        onChange={(e) =>
                          setVitalsDraft((p) => ({ ...p, weightKg: e.target.value }))
                        }
                        className="w-full min-h-[40px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 text-xs font-mono text-[#082447]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="doc-bmi"
                        className="block text-xs font-semibold text-[#082447] mb-1"
                      >
                        BMI
                      </label>
                      <input
                        id="doc-bmi"
                        type="text"
                        value={vitalsDraft.bmi}
                        onChange={(e) =>
                          setVitalsDraft((p) => ({ ...p, bmi: e.target.value }))
                        }
                        className="w-full min-h-[40px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-1.5 text-xs font-mono text-[#082447]"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="font-semibold text-[#082447]">
                      Select Recommended Diagnostic Tests ({selectedTestIds.length} Selected)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                      {labTestsOnly.slice(0, 8).map((t) => {
                        const checked = selectedTestIds.includes(t.id);
                        return (
                          <label
                            key={t.id}
                            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 cursor-pointer ${
                              checked
                                ? 'border-[#082447] bg-[#F3EFE4]'
                                : 'border-[#E2DDD0] bg-[#F9F7F1]'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                disabled={practitionerMode !== 'DOCTOR'}
                                checked={checked}
                                onChange={() => toggleLabPanelSelection(t.id)}
                                className="h-4 w-4 accent-[#082447]"
                              />
                              <span className="truncate font-medium text-[#082447]">
                                {t.title}
                              </span>
                            </span>
                            <span className="font-mono text-[11px] text-[#4A5D75] shrink-0">
                              {formatCataloguePrice(t.pricePaise)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-3.5 space-y-2">
                      <div className="font-semibold text-[#082447]">
                        Patient Lab Choice (Internal Order vs External Referral)
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setPatientAcceptedInternalLab(true)}
                          className={`flex-1 min-h-[36px] px-2.5 py-1 rounded-lg border font-semibold ${
                            patientAcceptedInternalLab
                              ? 'bg-[#082447] text-white border-[#082447]'
                              : 'bg-white text-[#334E68] border-[#D8D0BE]'
                          }`}
                        >
                          Accept Internal Lab
                        </button>
                        <button
                          type="button"
                          onClick={() => setPatientAcceptedInternalLab(false)}
                          className={`flex-1 min-h-[36px] px-2.5 py-1 rounded-lg border font-semibold ${
                            !patientAcceptedInternalLab
                              ? 'bg-[#082447] text-white border-[#082447]'
                              : 'bg-white text-[#334E68] border-[#D8D0BE]'
                          }`}
                        >
                          External Referral Only
                        </button>
                      </div>
                      <div className="text-[11px] text-[#334E68]">
                        <strong className="font-mono">[{referralDecision.code}]</strong>{' '}
                        {referralDecision.reason}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="doc-amend"
                        className="block text-xs font-semibold text-[#082447] mb-1"
                      >
                        Signed Prescription / Amendment Audit Reason
                      </label>
                      <input
                        id="doc-amend"
                        type="text"
                        value={amendmentReason}
                        onChange={(e) => setAmendmentReason(e.target.value)}
                        placeholder="Required for post-sign-off clinical edits"
                        className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-xs text-[#082447]"
                      />
                      <label className="mt-2 flex items-center gap-2 text-xs text-[#334E68]">
                        <input
                          type="checkbox"
                          checked={prescriptionSigned}
                          onChange={(e) => setPrescriptionSigned(e.target.checked)}
                          className="h-4 w-4 rounded border-[#D8D0BE]"
                        />
                        <span>Clinician / Dietitian Plan Signed</span>
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2DDD0]">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#334E68]">
                      {practitionerMode === 'DIETITIAN' && (
                        <StatusChip
                          tone="warning"
                          label="Drug Prescribing Locked (Dietitian Scope)"
                        />
                      )}
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={recallApproved}
                          onChange={(e) => setRecallApproved(e.target.checked)}
                          className="h-4 w-4 rounded border-[#D8D0BE]"
                        />
                        <span>30-Day Recall Appropriate ({recallCheck.code})</span>
                      </label>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="gold"
                        disabled={
                          isSubmitting || !visit || practitionerMode !== 'DOCTOR' || activeRole.role !== UserRole.DOCTOR || !referralDecision.data?.createsPayableInternalOrder
                        }
                        title={
                          !referralDecision.data?.createsPayableInternalOrder
                            ? 'External referrals never create payable internal diagnostic orders'
                            : 'Create one unified internal diagnostic order'
                        }
                        onClick={handleCreateSingleInternalOrder}
                      >
                        <FlaskConical className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {patientAcceptedInternalLab
                            ? `Create Single Lab Order (${selectedTestIds.length})`
                            : 'External Referral (No Internal Order)'}
                        </span>
                      </Button>
                      <Button type="submit" variant="primary" disabled={isSubmitting || !visit || !prescriptionSigned || activeRole.role !== UserRole.DOCTOR}>
                        <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {isSubmitting ? 'Saving...' : 'Sign & Save Encounter'}
                        </span>
                      </Button>
                    </div>
                  </div>
                </form>
              </section>

              <aside className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-3 text-xs">
                <div className="font-bold text-base text-[#082447]">
                  {scheduleGranularity === 'DAILY'
                    ? 'Today IST Queue Slots'
                    : 'Monthly Roster Summary'}
                </div>
                {appointments.map((apt) => (
                  <div
                    key={apt.id}
                    className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-3 space-y-1"
                  >
                    <div className="flex justify-between font-mono font-bold text-[#082447]">
                      <span>{formatQueueToken(apt.queueSequence)}</span>
                      <span>{apt.status}</span>
                    </div>
                    <div className="text-[#334E68]">{apt.practitionerLabel}</div>
                    <div className="font-mono text-[11px] text-[#4A5D75]">
                      {formatKolkataDateTime(apt.slotStartUtcIso)}
                    </div>
                  </div>
                ))}
              </aside>
            </div>
          </>
        ) : (
          <TableCard
            title="Unified Diagnostic Laboratory Workflow (Collection &amp; Payment Independent)"
            subtitle="Order -> Barcode Collection -> Processing -> Result Verification -> Authorized Release -> Private PDF."
            rightMeta={`${labOrders.length} Synthetic Lab Orders`}
          >
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-6">Order &amp; Barcode</th>
                  <th className="py-2.5 px-4">Panel &amp; Bay</th>
                  <th className="py-2.5 px-4">Collection Stage (Independent)</th>
                  <th className="py-2.5 px-4">Payment State (Independent)</th>
                  <th className="py-2.5 px-6 text-right">Sequential Lab Transitions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {labOrders.map((ord, idx) => {
                  const stage = labStages[ord.id] ?? stageByStatus[ord.status];
                  return (
                    <tr key={ord.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6 font-mono text-[#082447]">
                        {ord.id}
                        <span className="block text-[11px] text-slate-500">
                          BAR-VN-261212-0{idx + 1} · {ord.patientRef}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#082447] flex items-center gap-1.5">
                          <FlaskConical
                            className="w-3.5 h-3.5 text-[#7A5912]"
                            aria-hidden="true"
                          />
                          <span>{ord.panelTitle}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {ord.labResourceLabel}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <StatusChip
                          tone={stage === 'RELEASED' ? 'success' : 'navy'}
                          label={`${stage} (${ord.reportState})`}
                        />
                      </td>
                      <td className="py-3 px-4 font-mono text-[#334E68]">
                        {formatInrFromPaise(ord.paidPaise)} paid ·{' '}
                        {ord.paidPaise >= ord.amountPaise ? 'SETTLED' : 'PARTIAL'}
                      </td>
                      <td className="py-3 px-6">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isSubmitting || stage !== 'BARCODE_COLLECTED'}
                            onClick={() =>
                              handleLabTransition(
                                ord.id,
                                stage,
                                'PROCESSING',
                                ord.paidPaise
                              )
                            }
                            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] font-semibold text-[#082447] hover:bg-[#F3EFE4] inline-flex items-center gap-1"
                          >
                            <ScanBarcode className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Mark Processing</span>
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting || stage !== 'PROCESSING' || activeRole.role === UserRole.STAFF}
                            onClick={() =>
                              handleLabTransition(
                                ord.id,
                                stage,
                                'VERIFIED',
                                ord.paidPaise
                              )
                            }
                            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#D8D0BE] text-[11px] font-semibold text-[#082447] hover:bg-[#F3EFE4] inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Verify Results</span>
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting || stage !== 'VERIFIED' || activeRole.role === UserRole.STAFF}
                            onClick={() =>
                              handleLabTransition(
                                ord.id,
                                stage,
                                'RELEASED',
                                ord.paidPaise
                              )
                            }
                            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#082447] text-[11px] font-semibold text-white hover:bg-[#0D3466] inline-flex items-center gap-1"
                          >
                            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Authorize Private PDF</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableCard>
        )}
      </ScreenStateShell>
    </div>
  );
}
