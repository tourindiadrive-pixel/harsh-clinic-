import { CENTRAL_CATALOGUE_ITEMS } from './centralCatalogue';
import type { Command } from './mcpContract';
import type { createMcpGateway } from './mcpGateway';

// Bound by a trusted host, never deserialized from chat or toolPayload.
export interface AgentBooking {
  gateway: ReturnType<typeof createMcpGateway>;
  approvedBooking: Extract<Command, { toolName: 'book_appointment' }>;
}

export type AgentLanguage = 'en' | 'hi' | 'hinglish';

export interface AgentChatMessage {
  id: string;
  sender: 'user' | 'agent' | 'system';
  text: string;
  timestamp: string;
  requiresConfirmation?: boolean;
  toolPayload?: Record<string, unknown>;
}

export interface AgentIntentResult {
  replyText: string;
  requiresConfirmation?: boolean;
  toolPayload?: Record<string, unknown>;
}

/**
 * Professional AI Receptionist (Agent.md Compliance)
 * Administrative assistant supporting Hindi, Hinglish, and English.
 * Only host-approved reservations use the shared booking gateway.
 * Strictly forbids diagnosis, prescriptions, or unverified success claims.
 */
export async function processAgentUtterance(
  utterance: string,
  language: AgentLanguage,
  pendingConfirmation: Record<string, unknown> | null,
  booking?: AgentBooking
): Promise<AgentIntentResult> {
  if (typeof utterance !== 'string' || !['hi', 'en', 'hinglish'].includes(language)) {
    return { replyText: 'Please contact the clinic desk.' };
  }
  const text = utterance.trim().toLowerCase();

  // Emergency Triage
  if (text.includes('emergency') || text.includes('heart attack') || text.includes('accident') || text.includes('सांस नहीं')) {
    return {
      replyText:
        language === 'hi'
          ? 'यह एक आपातकालीन स्थिति लग रही है! कृपया तुरंत नजदीकी अस्पताल या एम्बुलेंस (112) से संपर्क करें।'
          : language === 'hinglish'
            ? 'Yeh emergency lag rahi hai! Kripya turant nearest hospital ya ambulance (112) contact karein.'
            : 'This appears to be a medical emergency. Please contact emergency services or visit the nearest hospital immediately.',
    };
  }

  // Chat text alone cannot authorize a mutation. The host must already have
  // captured explicit approval for the exact hold, patient and quote.
  if (utterance.length > 512 || (pendingConfirmation &&
      (Object.keys(pendingConfirmation).length !== 1 || !Object.hasOwn(pendingConfirmation, 'action') || pendingConfirmation.action !== 'book'))) {
    return { replyText: 'No action taken. Please use the patient portal.' };
  }
  if (pendingConfirmation?.action === 'book') {
    if (!['yes', 'haan', 'confirm', 'sahi hai', 'हाँ'].includes(text)) {
      return { replyText: language === 'hi' ? 'कोई बुकिंग नहीं की गई।' :
        language === 'hinglish' ? 'Booking nahi ki gayi.' : 'No booking was made.' };
    }
    if (booking?.approvedBooking.toolName === 'book_appointment') {
      const result = await booking.gateway.executeTool(booking.approvedBooking);
      if (result.ok && 'accepted' in result.data && result.data.accepted) {
        return { replyText: language === 'hi' ? 'बुकिंग अनुरोध स्वीकार हुआ। पेशेंट पोर्टल देखें।' :
          language === 'hinglish' ? 'Booking request accept hui. Patient Portal check karein.' :
            'Booking request accepted. Check the patient portal for its status.' };
      }
    }
    return { replyText: language === 'hi' ? 'कृपया पेशेंट पोर्टल में बुकिंग की जाँच करें।' :
      language === 'hinglish' ? 'Please Patient Portal mein booking check karein.' :
        'I cannot verify a booking here. Please check the patient portal.' };
  }

  // Services & Packages Info
  if (text.includes('service') || text.includes('test') || text.includes('package') || text.includes('price') || text.includes('rate') || text.includes('फीस') || text.includes('जांच')) {
    // A sample catalogue is not evidence of branch availability or an approved quote.
    return {
      replyText: language === 'hi' ? 'वर्तमान सेवाएँ और शुल्क क्लिनिक के बुकिंग पेज पर देखें।' :
        language === 'hinglish' ? 'Current services aur fees clinic ke booking page par dekhein.' :
          'Please check the clinic booking page for current services and prices.',
    };
  }

  // Check Availability / Booking
  if (text.includes('book') || text.includes('appointment') || text.includes('available') || text.includes('समय') || text.includes('बुकिंग')) {
    const defaultItem = CENTRAL_CATALOGUE_ITEMS[0];
    return {
      replyText:
        language === 'hi'
          ? `क्या आप ${defaultItem.title} (वैशाली नगर / झोटवाड़ा) के लिए अपॉइंटमेंट बुक करना चाहते हैं?`
          : language === 'hinglish'
            ? `Kya aap ${defaultItem.title} (Vaishali Nagar / Jhotwara) ke liye appointment book karna chahte hain?`
            : `Would you like to book an appointment for ${defaultItem.title} at Vaishali Nagar or Jhotwara?`,
      requiresConfirmation: true,
      toolPayload: { action: 'book' },
    };
  }

  // Queue Status
  if (text.includes('queue') || text.includes('token') || text.includes('number') || text.includes('लाइन') || text.includes('वेटिंग')) {
    return {
      replyText:
        language === 'hi'
          ? 'आप अपने वर्तमान टोकन और लाइव क्यू स्थिति की जाँच के लिए पेशेंट पोर्टल या स्टाफ क्यू डेस्क देख सकते हैं।'
          : language === 'hinglish'
            ? 'Aap apna live queue status aur token number Patient Portal ya Staff Queue Desk par check kar sakte hain.'
            : 'You can check your live queue status, token number, and estimated wait time inside the Patient Portal.',
    };
  }

  // Human Support Handoff
  if (text.includes('human') || text.includes('person') || text.includes('talk') || text.includes('बात') || text.includes('सहायता')) {
    return {
      replyText:
        language === 'hi'
          ? 'कृपया क्लिनिक के सहायता डेस्क से सीधे संपर्क करें।'
          : language === 'hinglish'
            ? 'Kripya clinic ke front desk se seedha contact karein.'
            : 'Please contact the clinic desk directly. I cannot transfer calls.',
    };
  }

  // Default Fallback
  return {
    replyText:
      language === 'hi'
        ? 'नमस्ते! PRECURE और Dr. Harsh Diet Clinic में आपका स्वागत है। मैं आपकी उपलब्धता, बुकिंग, पैकेजेस या क्यू स्थिति की जाँच में मदद कर सकता हूँ।'
        : language === 'hinglish'
          ? 'Hello! Welcome to PRECURE & Dr. Harsh Diet Clinic. Main aapki availability, booking, packages ya queue status check karne mein madad kar sakta hoon.'
          : 'Hello! Welcome to PRECURE & Dr. Harsh Diet Clinic. I can help you check service availability, book appointments, view packages, or check queue status.',
  };
}
