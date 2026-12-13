import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Headphones,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AgentChatMessage,
  AgentLanguage,
  processAgentUtterance,
} from '../../modules/aiAgent';
import { Button } from './Button';

interface AiReceptionistModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateToBooking?: () => void;
  onNavigateToQueue?: () => void;
  onNavigateToSupport?: () => void;
}

const QUICK_SUGGESTIONS: Record<
  AgentLanguage,
  readonly { label: string; text: string }[]
> = {
  en: [
    { label: 'Check Availability', text: 'When is Dr. Harsh available for diet consult?' },
    { label: 'Book Package', text: 'I want to book Full Body Care package' },
    { label: 'Live Queue', text: 'What is my queue token status?' },
    { label: 'Lab Rates', text: 'What is the price of HbA1c and Lipid Profile?' },
    { label: 'Human Desk', text: 'Connect me to human support desk' },
  ],
  hi: [
    { label: 'उपलब्धता जाँचें', text: 'डॉ. हर्ष की अपॉइंटमेंट कब उपलब्ध है?' },
    { label: 'पैकेज बुक करें', text: 'मुझे फुल बॉडी केयर पैकेज बुक करना है' },
    { label: 'क्यू टोकन', text: 'मेरा टोकन नंबर और वेटिंग समय क्या है?' },
    { label: 'लैब जांच फीस', text: 'सीबीसी और थायराइड टेस्ट का क्या रेट है?' },
    { label: 'मानव सहायता', text: 'मुझे क्लिनिक रिसेप्शन से बात करनी है' },
  ],
  hinglish: [
    { label: 'Doctor Availability', text: 'Dr. Harsh ka next available slot kab hai?' },
    { label: 'Book Appointment', text: 'Mujhe preventive health package book karna hai' },
    { label: 'Queue Status', text: 'Mera live queue token kya hai?' },
    { label: 'Lab Test Rates', text: 'Lipid profile aur HbA1c ka rate kya hai?' },
    { label: 'Human Support', text: 'Mujhe front desk staff se baat karni hai' },
  ],
};

// Browser speech recognition type declaration helper
interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onend: (() => void) | null;
}

interface SpeechRecognitionEvent {
  results: {
    [index: number]: {
      [index: number]: {
        transcript: string;
      };
    };
  };
}

export function AiReceptionistModal({
  isOpen,
  onClose,
  onNavigateToBooking,
  onNavigateToQueue,
  onNavigateToSupport,
}: AiReceptionistModalProps) {
  const [language, setLanguage] = useState<AgentLanguage>('en');
  const [inputText, setInputText] = useState('');
  const [messages, setMessages] = useState<AgentChatMessage[]>([
    {
      id: 'msg-init',
      sender: 'agent',
      text: 'Hello! I am the PRECURE AI Clinic Receptionist. How can I assist you with doctor availability, diagnostic packages, or queue status today?',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [isListening, setIsListening] = useState(false);
  const [isSpeakingEnabled, setIsSpeakingEnabled] = useState(true);
  const [pendingConfirmation, setPendingConfirmation] = useState<Record<string, unknown> | null>(null);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, messages]);

  // Clean up speech synthesis / recognition on unmount
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (recognitionRef.current) {
        recognitionRef.current.abort();
      }
    };
  }, []);

  if (!isOpen) return null;

  const speakReply = (text: string, lang: AgentLanguage) => {
    if (!isSpeakingEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
      utterance.rate = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Audio speech playback blocked by browser user gesture policy
    }
  };

  const handleSendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || isProcessing) return;

    const userMsg: AgentChatMessage = {
      id: `usr-${Date.now()}`,
      sender: 'user',
      text: trimmed,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText('');
    setIsProcessing(true);
    setSpeechNotice(null);

    try {
      const outcome = await processAgentUtterance(trimmed, language, pendingConfirmation);

      const agentMsg: AgentChatMessage = {
        id: `agt-${Date.now()}`,
        sender: 'agent',
        text: outcome.replyText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        requiresConfirmation: outcome.requiresConfirmation,
        toolPayload: outcome.toolPayload,
      };

      setMessages((prev) => [...prev, agentMsg]);
      setPendingConfirmation(outcome.requiresConfirmation ? (outcome.toolPayload ?? null) : null);
      speakReply(outcome.replyText, language);
    } catch {
      const errorMsg: AgentChatMessage = {
        id: `err-${Date.now()}`,
        sender: 'system',
        text: 'Request failed to process safely. Please try again or speak with our human desk.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleToggleVoiceInput = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const SpeechRecognition =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setSpeechNotice(
        'Speech recognition is unavailable in this browser. Please use text chat.'
      );
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = language === 'hi' ? 'hi-IN' : 'en-IN';

      recognition.onresult = (event: SpeechRecognitionEvent) => {
        const transcript = event.results[0]?.[0]?.transcript;
        if (transcript) {
          setInputText(transcript);
          handleSendMessage(transcript);
        }
      };

      recognition.onerror = () => {
        setIsListening(false);
        setSpeechNotice('Voice input was cancelled or interrupted.');
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
      setSpeechNotice(
        language === 'hi'
          ? 'बोलिए, मैं सुन रहा हूँ...'
          : 'Listening... please speak clearly into your microphone.'
      );
    } catch {
      setIsListening(false);
      setSpeechNotice('Could not start microphone input.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-receptionist-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#082447]/65 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl h-[90vh] max-h-[700px] flex flex-col rounded-2xl border border-[#E2DDD0] bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <header className="px-5 py-3.5 bg-[#082447] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#C99A38] text-[#082447] flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="ai-receptionist-modal-title" className="text-sm sm:text-base font-bold truncate">
                PRECURE AI Receptionist
              </h2>
              <p className="text-[11px] text-[#E2DDD0] truncate">
                Hindi · Hinglish · English · Browser Voice &amp; Chat
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsSpeakingEnabled((prev) => !prev)}
              aria-label={isSpeakingEnabled ? 'Mute AI voice' : 'Enable AI voice'}
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-white/20 text-[#E2DDD0] hover:text-white hover:bg-white/10"
            >
              {isSpeakingEnabled ? (
                <Volume2 className="w-4 h-4 text-[#C99A38]" aria-hidden="true" />
              ) : (
                <VolumeX className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Receptionist"
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-white/20 text-[#E2DDD0] hover:text-white hover:bg-white/10"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Telephony Blocker & Language Controls Toolbar */}
        <div className="px-4 py-2.5 bg-[#F9F7F1] border-b border-[#E2DDD0] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 text-xs text-[#7A5912]">
            <PhoneOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="font-medium">Telephony Disabled · Browser Voice &amp; Chat Active</span>
          </div>

          <div className="flex items-center gap-1">
            {(['en', 'hi', 'hinglish'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLanguage(lang)}
                className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors ${
                  language === lang
                    ? 'bg-[#082447] text-white'
                    : 'text-[#334E68] hover:bg-[#E2DDD0]'
                }`}
              >
                {lang === 'en' ? 'English' : lang === 'hi' ? 'हिंदी' : 'Hinglish'}
              </button>
            ))}
          </div>
        </div>

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FCFBF8]">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${
                m.sender === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm leading-relaxed ${
                  m.sender === 'user'
                    ? 'bg-[#082447] text-white rounded-br-xs'
                    : m.sender === 'system'
                      ? 'bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D]'
                      : 'bg-white border border-[#E2DDD0] text-[#082447] shadow-xs rounded-bl-xs'
                }`}
              >
                {m.text}
              </div>
              <span className="text-[10px] text-[#94A3B8] px-1 mt-0.5">{m.timestamp}</span>
            </div>
          ))}

          {/* Pending Confirmation Banner */}
          {pendingConfirmation && (
            <div className="p-3.5 rounded-xl border border-[#C99A38] bg-[#FFFDF7] space-y-2 text-xs">
              <div className="font-semibold text-[#082447] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[#7A5912]" aria-hidden="true" />
                <span>Explicit Confirmation Required</span>
              </div>
              <p className="text-[#334E68]">
                Please confirm before any booking, rescheduling, or cancellation mutation is committed.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  variant="gold"
                  className="min-h-[36px] px-3 text-xs"
                  onClick={() => handleSendMessage('yes, confirm')}
                >
                  Yes, Confirm
                </Button>
                <Button
                  variant="outline"
                  className="min-h-[36px] px-3 text-xs"
                  onClick={() => handleSendMessage('no, cancel')}
                >
                  Cancel Action
                </Button>
              </div>
            </div>
          )}

          {speechNotice && (
            <div
              role="status"
              className="text-xs p-2 rounded-lg bg-[#EFF6FF] text-[#1E3A8A] border border-[#BFDBFE]"
            >
              {speechNotice}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Quick Suggestion Chips */}
        <div className="px-4 py-2 border-t border-[#E2DDD0] bg-[#F9F7F1] flex items-center gap-1.5 overflow-x-auto shrink-0">
          {QUICK_SUGGESTIONS[language].map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => handleSendMessage(chip.text)}
              className="min-h-[32px] px-2.5 py-1 text-[11px] font-medium rounded-full bg-white border border-[#D8D0BE] text-[#082447] hover:bg-[#F3EFE4] whitespace-nowrap shrink-0 transition-colors"
            >
              {chip.label}
            </button>
          ))}
        </div>

        {/* Input Bar */}
        <footer className="p-3 border-t border-[#E2DDD0] bg-white shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMessage(inputText);
            }}
            className="flex items-center gap-2"
          >
            <button
              type="button"
              onClick={handleToggleVoiceInput}
              aria-label={isListening ? 'Stop voice recording' : 'Start voice input'}
              className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border transition-colors shrink-0 ${
                isListening
                  ? 'bg-[#EF4444] text-white border-[#DC2626] animate-pulse'
                  : 'bg-[#F9F7F1] text-[#082447] border-[#D8D0BE] hover:bg-[#F3EFE4]'
              }`}
            >
              {isListening ? (
                <MicOff className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Mic className="w-5 h-5 text-[#7A5912]" aria-hidden="true" />
              )}
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'संदेश लिखें या माइक से बोलें...'
                  : language === 'hinglish'
                    ? 'Message type karein ya mic use karein...'
                    : 'Type a message or click mic to speak...'
              }
              className="flex-1 min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] px-3.5 py-2 text-xs sm:text-sm text-[#082447] focus:bg-white"
            />

            <Button
              type="submit"
              variant="primary"
              disabled={!inputText.trim() || isProcessing}
              className="min-h-[44px] px-3.5 sm:px-4 text-xs font-semibold shrink-0"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Send</span>
            </Button>
          </form>

          {/* Quick Handoff Shortcuts */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-[#4A5D75]">
            <div className="flex items-center gap-2">
              {onNavigateToBooking && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateToBooking();
                  }}
                  className="hover:text-[#082447] underline underline-offset-2"
                >
                  Direct Booking Form
                </button>
              )}
              {onNavigateToQueue && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateToQueue();
                  }}
                  className="hover:text-[#082447] underline underline-offset-2"
                >
                  Live Queue TV
                </button>
              )}
            </div>

            {onNavigateToSupport && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateToSupport();
                }}
                className="font-semibold text-[#7A5912] hover:text-[#082447] flex items-center gap-1"
              >
                <Headphones className="w-3 h-3" aria-hidden="true" />
                <span>Escalate to Human Desk</span>
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
