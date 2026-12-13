import { useState } from 'react';
import { Bot, Headphones, MessageCircle, PhoneCall, ShieldAlert } from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { Button } from '../components/shared/Button';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import { AppStructuredError, createCorrelationId } from '../core/errors';
import { buildClinicWhatsAppHref, validateContactInquiry } from '../modules/centralCatalogue';
import { BRANCH_DEFINITIONS, ORGANIZATION_PROFILE } from '../modules/moduleRegistry';
import { ScreenRegistryEntry } from '../modules/screenRegistry';
import { BranchId, RoleDefinition, UserRole } from '../types/domain';

interface SupportScreenProps {
  route: ScreenRegistryEntry;
  activeBranchScope: 'ALL' | BranchId;
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
  onOpenAiReceptionist?: () => void;
}

export function SupportScreen({
  route,
  activeBranchScope,
  activeRole,
  onSelectRole,
  onNavigate,
  onOpenAiReceptionist,
}: SupportScreenProps) {
  const defaultBranch =
    activeBranchScope === 'ALL' ? BranchId.JHOTWARA : activeBranchScope;

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [branchId, setBranchId] = useState<BranchId>(defaultBranch);
  const [topic, setTopic] = useState<'APPOINTMENT' | 'DIAGNOSTIC_TEST' | 'GENERAL'>(
    'GENERAL'
  );
  const [message, setMessage] = useState('');
  const [consentToContact, setConsentToContact] = useState(false);

  const [validationIssues, setValidationIssues] = useState<readonly string[]>([]);
  const [gatewayError, setGatewayError] = useState<AppStructuredError | null>(null);
  const [verifiedInquirySuccess, setVerifiedInquirySuccess] = useState<string | null>(
    null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmitInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    setGatewayError(null);
    setVerifiedInquirySuccess(null);
    const check = validateContactInquiry({
      fullName,
      phone,
      branchId,
      preferredTopic: topic,
      message,
      consentToContact,
    });
    if (!check.valid) {
      setValidationIssues(check.issues);
      return;
    }
    setValidationIssues([]);
    setIsSubmitting(true);
    try {
      const res = await apiClient.requestWithTimeout('/api/v1/support/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        idempotencyKey: createCorrelationId('sup_inq'),
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone,
          branchId,
          topic,
          message: message.trim(),
          consentToContact,
        }),
      });
      if (!res.ok) {
        setGatewayError(res.error);
      } else {
        setVerifiedInquirySuccess(
          `Support inquiry durably persisted (${res.correlationId}) and assigned to human desk.`
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-[1180px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div>
        <p className="text-xs font-semibold text-[#7A5912]">
          Human Clinic Desk · Inquiries &amp; Feedback Policy · P2 AI Voice Disabled
        </p>
        <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
          {route.title}
        </h1>
      </div>

      <ScreenStateShell
        route={route}
        activeRole={activeRole}
        onNavigate={onNavigate}
        onSelectRole={onSelectRole}
        liveError={gatewayError}
        onRetry={() => setGatewayError(null)}
        successNotice={verifiedInquirySuccess}
      >
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <section className="lg:col-span-2 rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-5">
            <h2 className="text-lg font-bold text-[#082447]">
              Submit Support or Callback Inquiry
            </h2>

            <form onSubmit={handleSubmitInquiry} className="space-y-4" noValidate>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="sup-name"
                    className="block text-xs font-semibold text-[#082447] mb-1"
                  >
                    Your Name
                  </label>
                  <input
                    id="sup-name"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-sm text-[#082447]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sup-phone"
                    className="block text-xs font-semibold text-[#082447] mb-1"
                  >
                    10-Digit Mobile Number
                  </label>
                  <input
                    id="sup-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-sm text-[#082447]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="sup-branch"
                    className="block text-xs font-semibold text-[#082447] mb-1"
                  >
                    Jaipur Branch
                  </label>
                  <select
                    id="sup-branch"
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value as BranchId)}
                    className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-sm text-[#082447]"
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
                    htmlFor="sup-topic"
                    className="block text-xs font-semibold text-[#082447] mb-1"
                  >
                    Topic
                  </label>
                  <select
                    id="sup-topic"
                    value={topic}
                    onChange={(e) =>
                      setTopic(
                        e.target.value as 'APPOINTMENT' | 'DIAGNOSTIC_TEST' | 'GENERAL'
                      )
                    }
                    className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-sm text-[#082447]"
                  >
                    <option value="GENERAL">General Clinic &amp; Pricing Support</option>
                    <option value="APPOINTMENT">Appointment / Reschedule / Refund</option>
                    <option value="DIAGNOSTIC_TEST">Diagnostic Test / Lab Report</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="sup-message"
                  className="block text-xs font-semibold text-[#082447] mb-1"
                >
                  How can clinic staff help?
                </label>
                <textarea
                  id="sup-message"
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3 py-2 text-sm text-[#082447]"
                />
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#334E68]">
                <input
                  type="checkbox"
                  checked={consentToContact}
                  onChange={(e) => setConsentToContact(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[#D8D0BE]"
                />
                <span>
                  I explicitly consent to PRECURE staff contacting me by phone or WhatsApp regarding this inquiry.
                </span>
              </label>

              {validationIssues.length > 0 && (
                <ul className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#7F1D1D] space-y-1">
                  {validationIssues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              )}

              <Button type="submit" variant="primary" disabled={isSubmitting}>
                <Headphones className="w-4 h-4" aria-hidden="true" />
                <span>
                  {isSubmitting
                    ? 'Submitting Inquiry...'
                    : 'Submit to Human Clinic Desk'}
                </span>
              </Button>
            </form>
          </section>

          <aside className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4 text-xs text-[#334E68]">
            <h2 className="text-base font-bold text-[#082447]">
              Direct Human Handoff
            </h2>
            <p className="leading-relaxed">
              Automated P2 AI voice assistants remain disabled behind fail-closed feature flags. All support and refund escalation requests route directly to clinic staff.
            </p>
            <StatusChip
              tone="warning"
              label="Telephony / Outbound Calls Disabled · Web Voice & Chat Live"
            />

            {onOpenAiReceptionist && (
              <Button
                variant="outline"
                onClick={onOpenAiReceptionist}
                className="w-full flex items-center justify-center gap-2 border-[#C99A38] text-[#082447] bg-[#FFFDF7]"
              >
                <Bot className="w-4 h-4 text-[#C99A38]" aria-hidden="true" />
                <span>Launch AI Receptionist (Voice &amp; Chat)</span>
              </Button>
            )}

            <div className="space-y-2.5 pt-2">
              <a
                href={`tel:+91${ORGANIZATION_PROFILE.flyerPhone}`}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[#082447] text-[#082447] font-semibold flex items-center justify-center gap-2 hover:bg-[#F3EFE4]"
              >
                <PhoneCall className="w-4 h-4" aria-hidden="true" />
                <span>Call +91 {ORGANIZATION_PROFILE.flyerPhone}</span>
              </a>

              <a
                href={buildClinicWhatsAppHref(branchId, 'clinic support & pricing')}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#082447] text-white font-semibold flex items-center justify-center gap-2 hover:bg-[#0D3466]"
              >
                <MessageCircle className="w-4 h-4 text-[#C99A38]" aria-hidden="true" />
                <span>WhatsApp Human Desk</span>
              </a>
            </div>

            <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-3.5 space-y-1">
              <div className="font-semibold text-[#082447] flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-[#7A5912]" aria-hidden="true" />
                <span>Feedback Moderation Rule</span>
              </div>
              <p>
                Verified visit feedback filters privacy/abuse only (never positive-only filtering).
              </p>
            </div>
          </aside>
        </div>
      </ScreenStateShell>
    </div>
  );
}
