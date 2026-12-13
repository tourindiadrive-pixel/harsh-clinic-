import { MessageCircle } from 'lucide-react';
import {
  FloatingWhatsAppVisibilityInput,
  shouldShowFloatingWhatsApp,
} from '../../core/designTokens';
import { buildClinicWhatsAppHref } from '../../modules/centralCatalogue';
import { BranchId } from '../../types/domain';

interface FloatingWhatsAppButtonProps extends FloatingWhatsAppVisibilityInput {
  selectedBranchId: BranchId;
}

export function FloatingWhatsAppButton({
  selectedBranchId,
  viewMode,
  isBookingOrCheckoutOpen,
  isMobileNavOpen,
  isContactFormActive,
  isAnyModalOpen,
}: FloatingWhatsAppButtonProps) {
  const visible = shouldShowFloatingWhatsApp({
    viewMode,
    isBookingOrCheckoutOpen,
    isMobileNavOpen,
    isContactFormActive,
    isAnyModalOpen,
  });

  if (!visible) {
    return null;
  }

  return (
    <a
      href={buildClinicWhatsAppHref(selectedBranchId, 'appointments or diagnostic tests')}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat on WhatsApp with PRECURE Clinic Desk"
      className="fixed bottom-4 right-4 z-30 inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#082447] text-white border border-[#C99A38] shadow-[0_10px_28px_-6px_rgba(8,36,71,0.28)] hover:bg-[#0D3466] transition-colors text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C99A38]"
    >
      <MessageCircle className="w-4 h-4 text-[#C99A38] shrink-0" aria-hidden="true" />
      <span>WhatsApp Desk</span>
    </a>
  );
}
