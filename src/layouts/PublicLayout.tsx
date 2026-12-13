import { ReactNode } from 'react';
import { Bot, Menu, X } from 'lucide-react';
import { Button } from '../components/shared/Button';
import { PrecureLogo } from '../components/shared/PrecureLogo';
import { BRANCH_DEFINITIONS, ORGANIZATION_PROFILE } from '../modules/moduleRegistry';

interface PublicLayoutProps {
  currentPath: string;
  isMobileNavOpen: boolean;
  onToggleMobileNav: () => void;
  onCloseMobileNav: () => void;
  onNavigate: (path: string) => void;
  onOpenBooking: (mode: 'APPOINTMENT' | 'DIAGNOSTIC_TEST') => void;
  onOpenAiReceptionist?: () => void;
  children: ReactNode;
}

const PUBLIC_NAV_LINKS = [
  { path: '/services', label: 'Services' },
  { path: '/packages', label: 'Packages' },
  { path: '/branches', label: 'Branches' },
  { path: '/book', label: 'Book' },
  { path: '/support', label: 'Support' },
] as const;

export function PublicLayout({
  currentPath,
  isMobileNavOpen,
  onToggleMobileNav,
  onCloseMobileNav,
  onNavigate,
  onOpenBooking,
  onOpenAiReceptionist,
  children,
}: PublicLayoutProps) {
  const handleNavClick = (path: string) => {
    onCloseMobileNav();
    onNavigate(path);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F9F7F1] text-[#082447]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[#082447] focus:text-white focus:text-xs focus:font-semibold"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-40 h-16 bg-white/95 backdrop-blur-sm border-b border-[#E2DDD0]">
        <div className="max-w-[1280px] mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Single clean wordmark */}
          <button
            type="button"
            onClick={() => handleNavClick('/')}
            className="flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-[#082447] whitespace-nowrap shrink-0 text-left"
          >
            <PrecureLogo size={32} variant="navy" />
            <span>PRECURE Healthcare</span>
          </button>

          {/* Zone 2: 5 concise single-line text nav links */}
          <nav
            className="hidden md:flex items-center gap-6 text-sm font-medium text-[#334E68]"
            aria-label="Public website navigation"
          >
            {PUBLIC_NAV_LINKS.map((link) => {
              const active = currentPath === link.path;
              return (
                <button
                  key={link.path}
                  type="button"
                  onClick={() => handleNavClick(link.path)}
                  aria-current={active ? 'page' : undefined}
                  className={`hover:text-[#082447] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 py-2 ${
                    active ? 'text-[#082447] font-semibold underline' : ''
                  }`}
                >
                  {link.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action on desktop, menu drawer toggle on mobile */}
          <div className="flex items-center gap-2 shrink-0">
            {onOpenAiReceptionist && (
              <Button
                variant="outline"
                onClick={onOpenAiReceptionist}
                className="hidden lg:inline-flex min-h-[40px] px-3 py-2 text-xs font-semibold gap-1.5"
                title="Open AI Clinic Receptionist (Voice & Chat)"
              >
                <Bot className="w-3.5 h-3.5 text-[#C99A38]" aria-hidden="true" />
                <span>AI Receptionist</span>
              </Button>
            )}

            <Button
              variant="primary"
              onClick={() => handleNavClick('/login')}
              className="hidden md:inline-flex min-h-[40px] px-4 py-2 text-xs sm:text-sm"
            >
              Sign In / Portal
            </Button>

            <button
              type="button"
              onClick={onToggleMobileNav}
              aria-expanded={isMobileNavOpen}
              aria-controls="public-mobile-drawer"
              aria-label={isMobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="md:hidden inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-xl border border-[#E2DDD0] bg-white text-[#082447] hover:bg-[#F3EFE4]"
            >
              {isMobileNavOpen ? (
                <X className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Menu className="w-5 h-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {isMobileNavOpen && (
          <div
            id="public-mobile-drawer"
            className="md:hidden fixed inset-x-0 top-16 bottom-0 z-50 bg-white border-t border-[#E2DDD0] p-5 flex flex-col justify-between overflow-y-auto"
          >
            <nav className="space-y-1" aria-label="Mobile navigation">
              <button
                type="button"
                onClick={() => handleNavClick('/')}
                className="w-full text-left flex items-center min-h-[44px] px-3 rounded-xl text-base font-medium text-[#082447] hover:bg-[#F3EFE4]"
              >
                Home
              </button>
              {PUBLIC_NAV_LINKS.map((link) => (
                <button
                  key={link.path}
                  type="button"
                  onClick={() => handleNavClick(link.path)}
                  className="w-full text-left flex items-center min-h-[44px] px-3 rounded-xl text-base font-medium text-[#082447] hover:bg-[#F3EFE4]"
                >
                  {link.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => handleNavClick('/display/queue')}
                className="w-full text-left flex items-center min-h-[44px] px-3 rounded-xl text-base font-medium text-[#082447] hover:bg-[#F3EFE4]"
              >
                Live Queue Display
              </button>
            </nav>

            <div className="pt-6 border-t border-[#E2DDD0] space-y-3">
              <Button
                variant="primary"
                className="w-full"
                onClick={() => {
                  onCloseMobileNav();
                  onOpenBooking('APPOINTMENT');
                }}
              >
                Quick Book Appointment
              </Button>
              <Button
                variant="gold"
                className="w-full"
                onClick={() => {
                  onCloseMobileNav();
                  onOpenBooking('DIAGNOSTIC_TEST');
                }}
              >
                Quick Book Lab Test
              </Button>
              <Button
                variant="outline"
                className="w-full flex items-center justify-center gap-2"
                onClick={() => handleNavClick('/login')}
              >
                Sign In &amp; Portal Access
              </Button>
              {onOpenAiReceptionist && (
                <Button
                  variant="outline"
                  className="w-full flex items-center justify-center gap-2 border-[#C99A38] text-[#082447] bg-[#FFFDF7]"
                  onClick={() => {
                    onCloseMobileNav();
                    onOpenAiReceptionist();
                  }}
                >
                  <Bot className="w-4 h-4 text-[#C99A38]" aria-hidden="true" />
                  <span>AI Receptionist (Voice &amp; Chat)</span>
                </Button>
              )}
            </div>
          </div>
        )}
      </header>

      <main id="main-content" className="flex-1">
        {children}
      </main>

      <footer className="bg-[#082447] text-white border-t border-[#C99A38]/40">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <PrecureLogo size={36} variant="gold-on-navy" />
                <div>
                  <div className="text-base font-bold text-white">PRECURE Healthcare</div>
                  <div className="text-xs text-[#E2DDD0]">
                    PRECURE Diagnostic Centre · DR.HARSH DIET &amp; NUTRI CLINIC
                  </div>
                </div>
              </div>
              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                Single-organization two-branch care architecture in Jaipur, Rajasthan. Development prototype using clearly labelled placeholders where facility photos, credentials, ratings, or tax rules await verification.
              </p>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="font-semibold text-[#C99A38]">Jaipur Locations</div>
              {BRANCH_DEFINITIONS.map((branch) => (
                <div key={branch.id} className="text-[#E2DDD0] leading-relaxed">
                  <span className="font-semibold text-white">{branch.locality}:</span>{' '}
                  {branch.fullAddress}
                </div>
              ))}
            </div>

            <div className="space-y-3 text-xs">
              <div className="font-semibold text-[#C99A38]">Quick Routes &amp; Portals</div>
              <div className="text-[#E2DDD0] space-y-1">
                <div>Phone / WhatsApp Desk: +91 {ORGANIZATION_PROFILE.flyerPhone}</div>
                <div>Instagram: {ORGANIZATION_PROFILE.instagramHandle}</div>
                <div>Hours &amp; Unverified Map Links: Pending Branch Confirmation</div>
              </div>
              <div className="pt-1 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleNavClick('/patient')}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-white/25 text-xs font-semibold text-white hover:bg-white/10 transition-colors"
                >
                  Patient Portal
                </button>
                <button
                  type="button"
                  onClick={() => handleNavClick('/display/queue')}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-white/25 text-xs font-semibold text-white hover:bg-white/10 transition-colors"
                >
                  Queue TV
                </button>
                <button
                  type="button"
                  onClick={() => handleNavClick('/admin')}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#C99A38] text-xs font-semibold text-white hover:bg-white/10 transition-colors"
                >
                  Admin / Staff Portal
                </button>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-white/15 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-[#CBD5E1]">
            <div>
              &copy; {new Date().getFullYear()} PRECURE Diagnostic Centre &amp; DR.HARSH DIET &amp; NUTRI CLINIC
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>Accreditations: Pending Verification</span>
              <span aria-hidden="true">·</span>
              <span>Separate Diagnostic &amp; Consultation Invoices</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
