import { patientsAhead, queueState, type QueueUpdates } from '../modules/queueSnapshot';
import { useState } from 'react';
import { ArrowLeft, Monitor, Volume2, VolumeX } from 'lucide-react';
import { SYNTHETIC_APPOINTMENTS } from '../modules/moduleRegistry';
import { Button } from '../components/shared/Button';
import { PrecureLogo } from '../components/shared/PrecureLogo';
import { StatusChip } from '../components/shared/StatusChip';
import { BRANCH_DEFINITIONS } from '../modules/moduleRegistry';
import {
  formatQueueToken,
  sanitizePublicQueueEntry,
} from '../modules/policyEngine';
import { BranchId } from '../types/domain';

interface QueueDisplayScreenProps {
  queueStates: QueueUpdates;
  activeBranchScope: 'ALL' | BranchId;
  onSelectBranchScope: (scope: 'ALL' | BranchId) => void;
  onExitDisplay: () => void;
}

export function QueueDisplayScreen({
  queueStates,
  activeBranchScope,
  onSelectBranchScope,
  onExitDisplay,
}: QueueDisplayScreenProps) {
  const [speechLang, setSpeechLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [speechStatus, setSpeechStatus] = useState<string | null>(null);

  const appointments = SYNTHETIC_APPOINTMENTS.filter(apt =>
    (activeBranchScope === 'ALL' || apt.branchId === activeBranchScope) &&
    ['WAITING', 'CHECKED_IN', 'CALLED'].includes(queueStates[apt.id] ?? queueState(apt.status))
  );
  const sanitizedEntries = appointments.map(apt => {
    const state = queueStates[apt.id] ?? queueState(apt.status);
    const token = formatQueueToken(apt.queueSequence);
    const ahead = patientsAhead(appointments, apt, queueStates);
    const safe = sanitizePublicQueueEntry({
      token,
      statusLabel: state === 'CALLED' ? 'NOW CALLING' : state,
      patientsAhead: Math.max(0, ahead),
      patientName: 'WITHHELD',
      clinicalNotes: 'WITHHELD',
      diagnosis: 'WITHHELD',
    });

    const branchLocality =
      BRANCH_DEFINITIONS.find((b) => b.id === apt.branchId)?.locality ?? 'Jaipur';
    const roomLabel =
      apt.branchId === BranchId.VAISHALI_NAGAR
        ? 'Consult / Sample Bay 02'
        : 'Diet & Nutri Room 01';

    return {
      ...safe,
      sequenceScope: apt.practitionerId,
      roomLabel,
      branchLocality,
      practitionerLabel: apt.practitionerLabel,
    };
  });

  const handleAnnounceToken = (token: string, room: string) => {
    if (
      typeof window === 'undefined' ||
      !('speechSynthesis' in window) ||
      typeof window.SpeechSynthesisUtterance === 'undefined'
    ) {
      setSpeechStatus(
        'Browser Web Speech synthesis is unavailable on this device; visual token display remains active.'
      );
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const text =
        speechLang === 'hi-IN'
          ? `टोकन नंबर ${token}, कृपया ${room} में जाएं।`
          : `Token number ${token}, please proceed to ${room}.`;
      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.lang = speechLang;
      utterance.onend = () => setSpeechStatus(`Announced ${token}.`);
      utterance.onerror = () => setSpeechStatus('Announcement failed. Use the visual token display.');
      setSpeechStatus(`Requesting announcement for ${token}…`);
      window.speechSynthesis.speak(utterance);
    } catch {
      setSpeechStatus('Speech output blocked by browser audio policy.');
    }
  };

  return (
    <div className="min-h-screen bg-[#082447] text-white flex flex-col">
      <header className="border-b border-[#C99A38]/40 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <PrecureLogo size={36} variant="gold-on-navy" />
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
              <Monitor className="w-5 h-5 text-[#C99A38]" aria-hidden="true" />
              <span>PRECURE Live Queue Display (Privacy Safe)</span>
            </h1>
            <p className="text-xs text-[#E2DDD0]">
              Token, Room &amp; Practitioner only · Zero Patient Names, Phones, or Medical Details · Synthetic Preview
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Queue display branch filter"
            value={activeBranchScope}
            onChange={(e) => onSelectBranchScope(e.target.value as 'ALL' | BranchId)}
            className="min-h-[40px] rounded-xl border border-[#C99A38]/60 bg-[#0D3466] px-3 py-1.5 text-xs text-white"
          >
            <option value="ALL">Both Jaipur Branches</option>
            {BRANCH_DEFINITIONS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.locality}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0D3466] border border-white/15">
            {(['en-IN', 'hi-IN'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setSpeechLang(lang)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                  speechLang === lang
                    ? 'bg-[#C99A38] text-[#082447]'
                    : 'text-[#E2DDD0] hover:text-white'
                }`}
              >
                {lang === 'en-IN' ? 'English Voice' : 'Hindi Voice'}
              </button>
            ))}
          </div>

          <Button
            variant="gold"
            onClick={onExitDisplay}
            className="min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exit Display</span>
          </Button>
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto p-6 space-y-6">
        {speechStatus && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-[#C99A38]/50 bg-[#0D3466] px-4 py-3 text-xs text-[#F9F7F1] flex items-center gap-2"
          >
            <Volume2 className="w-4 h-4 text-[#C99A38]" aria-hidden="true" />
            <span>{speechStatus}</span>
          </div>
        )}

        {sanitizedEntries.length === 0 ? (
          <div className="rounded-xl border border-white/15 bg-[#0D3466] p-10 text-center space-y-2">
            <VolumeX className="w-6 h-6 text-[#C99A38] mx-auto" aria-hidden="true" />
            <div className="text-lg font-bold">No active tokens in selected branch</div>
            <p className="text-xs text-[#CBD5E1]">
              Switch branch scope or return to the Staff Queue Desk to check in patients.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {sanitizedEntries.map((item) => (
              <section
                key={`${item.token}-${item.sequenceScope}-${item.branchLocality}`}
                className="rounded-2xl border border-[#C99A38]/40 bg-[#0D3466] p-6 space-y-4 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-4xl font-bold font-mono tabular-nums text-[#C99A38]">
                      {item.token}
                    </span>
                    <StatusChip
                      tone={item.statusLabel === 'NOW CALLING' ? 'success' : 'navy'}
                      label={item.statusLabel}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="text-base font-bold text-white">{item.roomLabel}</div>
                    <div className="text-sm text-[#E2DDD0]">{item.practitionerLabel}</div>
                    <div className="text-xs text-[#CBD5E1] font-mono">
                      {item.branchLocality} · Patients Ahead: {item.patientsAhead}
                    </div>
                  </div>
                </div>

                <Button
                  variant="gold"
                  disabled={item.statusLabel !== 'NOW CALLING'}
                  onClick={() => handleAnnounceToken(item.token, item.roomLabel)}
                  className="w-full"
                >
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    Announce ({speechLang === 'hi-IN' ? 'Hindi' : 'English'})
                  </span>
                </Button>
              </section>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
