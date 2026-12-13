import { apiClient } from '../api/apiClient';
import { createCorrelationId } from '../core/errors';
import { CentralCatalogueItem, CENTRAL_CATALOGUE_ITEMS } from './centralCatalogue';
import { BRANCH_DEFINITIONS, SYNTHETIC_RESOURCES } from './moduleRegistry';
import { reserveSlotViaUnifiedEngine } from './appWorkflows';
import { BranchId, PaymentAllocationMode, UserRole } from '../types/domain';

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
 * Reuses the unified backend reservation & inquiry engines.
 * Strictly forbids diagnosis, prescriptions, or unverified success claims.
 */
export async function processAgentUtterance(
  utterance: string,
  language: AgentLanguage,
  pendingConfirmation: Record<string, unknown> | null
): Promise<AgentIntentResult> {
  const text = utterance.trim().toLowerCase();

  // Handle explicit confirmation if pending
  if (pendingConfirmation) {
    if (text.includes('yes') || text.includes('haan') || text.includes('confirm') || text.includes('sahi hai')) {
      const action = pendingConfirmation.action as string;
      if (action === 'book') {
        const item = pendingConfirmation.item as CentralCatalogueItem;
        const branchId = pendingConfirmation.branchId as BranchId;
        const res = await reserveSlotViaUnifiedEngine({
          channel: 'PUBLIC_WEB',
          actorRole: UserRole.PATIENT,
          branchId,
          assignedBranchId: branchId,
          item,
          resourceId: SYNTHETIC_RESOURCES[0].id,
          patientId: 'SYN-PAT-AGENT-01',
          slotStartUtcIso: '2026-12-13T04:00:00.000Z',
          durationMinutes: 30,
          paymentMode: PaymentAllocationMode.CASHFREE_ONLINE_30,
          rebookingAfter30DaysConsent: false,
          idempotencyKey: createCorrelationId('agent_book'),
        });
        if (!res.ok) {
          return {
            replyText:
              language === 'hi'
                ? `क्षमा करें, बुकिंग सुरक्षित नहीं हो सकी: ${res.error.safeMessage}`
                : language === 'hinglish'
                  ? `Sorry, booking complete nahi ho saki: ${res.error.safeMessage}`
                  : `Sorry, booking could not be completed: ${res.error.safeMessage}`,
          };
        }
        return {
          replyText:
            language === 'hi'
              ? 'बधाई हो! आपकी अपॉइंटमेंट सफलतापूर्वक बुक हो गई है। कृपया पेशेंट पोर्टल देखें।'
              : language === 'hinglish'
                ? 'Aapki appointment successfully book ho gayi hai! Details Patient Portal par check karein.'
                : 'Your appointment has been successfully booked and confirmed by the server.',
        };
      }
    } else {
      return {
        replyText:
          language === 'hi'
            ? 'कारवाई रद्द कर दी गई है। मैं आपकी और किस प्रकार सहायता कर सकता हूँ?'
            : language === 'hinglish'
              ? 'Action cancel kar diya gaya hai. Main aapki aur kya madad kar sakta hoon?'
              : 'Action cancelled. How else can I assist you today?',
      };
    }
  }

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

  // Services & Packages Info
  if (text.includes('service') || text.includes('test') || text.includes('package') || text.includes('price') || text.includes('rate') || text.includes('फीस') || text.includes('जांच')) {
    const matchedService = CENTRAL_CATALOGUE_ITEMS.find((c) =>
      text.includes(c.title.toLowerCase()) || text.includes(c.id.toLowerCase())
    );
    if (matchedService) {
      return {
        replyText:
          language === 'hi'
            ? `${matchedService.title} (${matchedService.id}) उपलब्ध है। मूल्य: ${matchedService.pricePaise ? `₹${matchedService.pricePaise / 100}` : 'संपर्क करें'}. क्या आप इसे बुक करना चाहते हैं?`
            : language === 'hinglish'
              ? `${matchedService.title} available hai. Price: ${matchedService.pricePaise ? `₹${matchedService.pricePaise / 100}` : 'Contact for pricing'}. Kya aap book karna chahte hain?`
              : `${matchedService.title} is available. Price: ${matchedService.pricePaise ? `₹${matchedService.pricePaise / 100}` : 'Contact for pricing'}. Would you like to book this?`,
        requiresConfirmation: true,
        toolPayload: { action: 'book', item: matchedService, branchId: BranchId.VAISHALI_NAGAR },
      };
    }
    return {
      replyText:
        language === 'hi'
          ? 'PRECURE में हमारे पास 8 प्रमुख लैब टेस्ट, वेलनेस पैकेज (₹1,399 से शुरू) और आहार परामर्श उपलब्ध हैं। आप किस जाँच के बारे में जानना चाहते हैं?'
          : language === 'hinglish'
            ? 'PRECURE mein 8 core lab tests, Wellness packages (starting ₹1,399) aur diet consultations available hain. Aap kaunsi test ya package ke baare mein jaanna chahte hain?'
            : 'PRECURE offers 8 core lab tests, Wellness packages starting at ₹1,399, and expert diet consultations. Which test or package would you like to explore?',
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
      toolPayload: { action: 'book', item: defaultItem, branchId: BranchId.VAISHALI_NAGAR },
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
          ? 'मैं आपकी कॉल को हमारे मानव सहायता डेस्क (Front Desk) पर स्थानांतरित कर रहा हूँ। कृपया प्रतीक्षा करें।'
          : language === 'hinglish'
            ? 'Main aapki call ko front desk human support par transfer kar raha hoon. Kripya wait karein.'
            : 'Connecting you to human support at our front desk. Please hold.',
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
