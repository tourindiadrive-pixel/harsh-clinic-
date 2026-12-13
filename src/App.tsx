import { useEffect, useState } from 'react';
import { AiReceptionistModal } from './components/shared/AiReceptionistModal';
import {
  BookingCheckoutModal,
  BookingIntentMode,
} from './components/shared/BookingCheckoutModal';
import { FloatingWhatsAppButton } from './components/shared/FloatingWhatsAppButton';
import { ScreenStateShell } from './components/shared/ScreenStateShell';
import {
  getRoleDefinition,
  resolveAllowedBranchScope,
  ROLE_DEFINITIONS,
} from './core/auth';
import { PublicLayout } from './layouts/PublicLayout';
import { WorkspaceLayout } from './layouts/WorkspaceLayout';
import {
  CENTRAL_CATALOGUE_ITEMS,
  CentralCatalogueItem,
} from './modules/centralCatalogue';
import { BRANCH_DEFINITIONS } from './modules/moduleRegistry';
import {
  loadPendingBookingIntent,
  matchRoutePath,
  normalizePathname,
} from './modules/screenRegistry';
import { AdminSuiteScreen, AdminSubView } from './screens/AdminSuiteScreen';
import { ArchitectureScreen } from './screens/ArchitectureScreen';
import { BookingFlowScreen } from './screens/BookingFlowScreen';
import { ClinicalLabScreen } from './screens/ClinicalLabScreen';
import { ContractScreen } from './screens/ContractScreen';
import { LoginScreen } from './screens/LoginScreen';
import { PatientPortalScreen } from './screens/PatientPortalScreen';
import { PublicBranchesScreen } from './screens/PublicBranchesScreen';
import { PublicCatalogueRouteScreen } from './screens/PublicCatalogueRouteScreen';
import { PublicHomeScreen } from './screens/PublicHomeScreen';
import { QueueDisplayScreen } from './screens/QueueDisplayScreen';
import { StaffPortalScreen } from './screens/StaffPortalScreen';
import { SupportScreen } from './screens/SupportScreen';
import { BranchId, UserRole } from './types/domain';

function resolveInitialPath(): string {
  if (typeof window === 'undefined') return '/';
  const normalized = normalizePathname(window.location.pathname);
  const matched = matchRoutePath(normalized);
  return matched.matchedExact ? normalized : '/';
}

const ADMIN_ROUTE_MAP: Record<string, AdminSubView> = {
  'SCR-ADMIN': 'overview',
  'SCR-ADMIN-CRM': 'crm',
  'SCR-ADMIN-CAMPAIGNS': 'campaigns',
  'SCR-ADMIN-POS': 'pos',
  'SCR-ADMIN-INVOICES': 'invoices',
  'SCR-ADMIN-STAFF': 'staff',
  'SCR-ADMIN-REPORTS': 'reports',
  'SCR-ADMIN-SETTINGS': 'settings',
};

export default function App() {
  const [currentPath, setCurrentPath] = useState<string>(resolveInitialPath);
  const [activeBranchScope, setActiveBranchScope] = useState<'ALL' | BranchId>('ALL');
  const [selectedRole, setSelectedRole] = useState<UserRole>(UserRole.SUPER_ADMIN);
  const [catalogueItems, setCatalogueItems] = useState<readonly CentralCatalogueItem[]>(
    CENTRAL_CATALOGUE_ITEMS
  );

  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isContactFormActive, setIsContactFormActive] = useState(false);
  const [isPackageDetailOpen, setIsPackageDetailOpen] = useState(false);
  const [isAiReceptionistOpen, setIsAiReceptionistOpen] = useState(false);

  const [bookingRouteBranch, setBookingRouteBranch] = useState<BranchId>(
    BranchId.JHOTWARA
  );
  const [bookingRouteItemId, setBookingRouteItemId] = useState<string | null>(null);

  const [bookingModalState, setBookingModalState] = useState<{
    isOpen: boolean;
    mode: BookingIntentMode;
    branchId: BranchId;
    itemId: string | null;
  }>({
    isOpen: false,
    mode: 'APPOINTMENT',
    branchId: BranchId.JHOTWARA,
    itemId: null,
  });

  useEffect(() => {
    const handlePopState = () => {
      const next = normalizePathname(window.location.pathname);
      setCurrentPath(matchRoutePath(next).matchedExact ? next : '/');
      setIsMobileNavOpen(false);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = (rawTargetPath: string) => {
    const targetPath = normalizePathname(rawTargetPath);
    const pending = loadPendingBookingIntent();
    if (
      (targetPath === '/book' || targetPath === '/checkout') &&
      pending &&
      !bookingRouteItemId
    ) {
      setBookingRouteBranch(pending.branchId);
      setBookingRouteItemId(pending.itemId);
    }
    setCurrentPath(targetPath);
    setIsMobileNavOpen(false);
    if (typeof window !== 'undefined') {
      try {
        if (window.location.pathname !== targetPath) {
          window.history.pushState({}, '', targetPath);
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        // Ignore history pushState restriction errors in embedded frames.
      }
    }
  };

  const activeRole = getRoleDefinition(selectedRole);

  const handleSelectRole = (nextRole: UserRole) => {
    setSelectedRole(nextRole);
    setActiveBranchScope((prev) => resolveAllowedBranchScope(nextRole, prev));
  };

  const handleSelectBranchScope = (nextScope: 'ALL' | BranchId) => {
    setActiveBranchScope(resolveAllowedBranchScope(selectedRole, nextScope));
  };

  const openQuickBookingModal = (
    mode: BookingIntentMode,
    itemId?: string,
    branchId?: BranchId
  ) => {
    setBookingModalState({
      isOpen: true,
      mode,
      branchId:
        branchId ??
        (activeBranchScope === 'ALL' ? BranchId.JHOTWARA : activeBranchScope),
      itemId: itemId ?? null,
    });
  };

  const handleStartFullBookingRoute = (item: CentralCatalogueItem) => {
    setBookingRouteBranch(
      activeBranchScope !== 'ALL' && item.branches.includes(activeBranchScope)
        ? activeBranchScope
        : item.branches[0]
    );
    setBookingRouteItemId(item.id);
    navigate('/book');
  };

  const matched = matchRoutePath(currentPath);
  const currentRoute = matched.entry;
  const activeWhatsAppBranch =
    activeBranchScope === 'ALL' ? BranchId.JHOTWARA : activeBranchScope;

  if (currentRoute.layout === 'display') {
    return (
      <QueueDisplayScreen
        activeBranchScope={activeBranchScope}
        onSelectBranchScope={handleSelectBranchScope}
        onExitDisplay={() => navigate('/staff/queue')}
      />
    );
  }

  if (currentRoute.layout === 'public') {
    return (
      <>
        <PublicLayout
          currentPath={currentPath}
          isMobileNavOpen={isMobileNavOpen}
          onToggleMobileNav={() => setIsMobileNavOpen((prev) => !prev)}
          onCloseMobileNav={() => setIsMobileNavOpen(false)}
          onNavigate={navigate}
          onOpenBooking={(mode) => openQuickBookingModal(mode)}
          onOpenAiReceptionist={() => setIsAiReceptionistOpen(true)}
        >
          {currentRoute.id === 'SCR-HOME' && (
            <PublicHomeScreen
              catalogueItems={catalogueItems}
              selectedBranchFilter={activeBranchScope}
              onSelectBranchFilter={setActiveBranchScope}
              onOpenBooking={openQuickBookingModal}
              onContactFormFocusChange={setIsContactFormActive}
              onPackageDetailOpenChange={setIsPackageDetailOpen}
            />
          )}

          {(currentRoute.id === 'SCR-SERVICES' ||
            currentRoute.id === 'SCR-PACKAGES') && (
            <PublicCatalogueRouteScreen
              route={currentRoute}
              mode={currentRoute.id === 'SCR-PACKAGES' ? 'packages' : 'services'}
              catalogueItems={catalogueItems}
              selectedBranchFilter={activeBranchScope}
              onSelectBranchFilter={setActiveBranchScope}
              activeRole={activeRole}
              onSelectRole={handleSelectRole}
              onNavigate={navigate}
              onStartBooking={handleStartFullBookingRoute}
              onPackageDetailOpenChange={setIsPackageDetailOpen}
            />
          )}

          {currentRoute.id === 'SCR-BRANCHES' && (
            <PublicBranchesScreen
              route={currentRoute}
              catalogueItems={catalogueItems}
              activeRole={activeRole}
              onSelectRole={handleSelectRole}
              onNavigate={navigate}
              onBookAtBranch={(bId) => {
                setBookingRouteBranch(bId);
                navigate('/book');
              }}
            />
          )}

          {(currentRoute.id === 'SCR-BOOK' ||
            currentRoute.id === 'SCR-CHECKOUT') && (
            <BookingFlowScreen
              route={currentRoute}
              stepMode={currentRoute.id === 'SCR-CHECKOUT' ? 'checkout' : 'book'}
              catalogueItems={catalogueItems}
              initialBranchId={bookingRouteBranch}
              initialItemId={bookingRouteItemId}
              activeRole={activeRole}
              onSelectRole={handleSelectRole}
              onNavigate={navigate}
            />
          )}

          {currentRoute.id === 'SCR-LOGIN' && (
            <LoginScreen
              route={currentRoute}
              activeRole={activeRole}
              onSelectRole={handleSelectRole}
              onNavigate={navigate}
            />
          )}

          {currentRoute.id === 'SCR-SUPPORT' && (
            <SupportScreen
              route={currentRoute}
              activeBranchScope={activeBranchScope}
              activeRole={activeRole}
              onSelectRole={handleSelectRole}
              onNavigate={navigate}
              onOpenAiReceptionist={() => setIsAiReceptionistOpen(true)}
            />
          )}
        </PublicLayout>

        <BookingCheckoutModal
          isOpen={bookingModalState.isOpen}
          mode={bookingModalState.mode}
          initialBranchId={bookingModalState.branchId}
          initialItemId={bookingModalState.itemId}
          catalogueItems={catalogueItems}
          onClose={() =>
            setBookingModalState((prev) => ({ ...prev, isOpen: false }))
          }
          onSwitchMode={(nextMode) =>
            setBookingModalState((prev) => ({
              ...prev,
              mode: nextMode,
              itemId: null,
            }))
          }
          onContinueFullFlow={(targetPath) => {
            const pending = loadPendingBookingIntent();
            if (pending) {
              setBookingRouteBranch(pending.branchId);
              setBookingRouteItemId(pending.itemId);
            }
            navigate(targetPath);
          }}
        />

        <AiReceptionistModal
          isOpen={isAiReceptionistOpen}
          onClose={() => setIsAiReceptionistOpen(false)}
          onNavigateToBooking={() => navigate('/book')}
          onNavigateToQueue={() => navigate('/display/queue')}
          onNavigateToSupport={() => navigate('/support')}
        />

        <FloatingWhatsAppButton
          selectedBranchId={activeWhatsAppBranch}
          viewMode="public"
          isBookingOrCheckoutOpen={
            bookingModalState.isOpen ||
            currentRoute.id === 'SCR-BOOK' ||
            currentRoute.id === 'SCR-CHECKOUT' ||
            currentRoute.id === 'SCR-LOGIN'
          }
          isMobileNavOpen={isMobileNavOpen}
          isContactFormActive={
            isContactFormActive || currentRoute.id === 'SCR-SUPPORT'
          }
          isAnyModalOpen={
            bookingModalState.isOpen ||
            isPackageDetailOpen ||
            isAiReceptionistOpen
          }
        />
      </>
    );
  }

  const adminSubView = ADMIN_ROUTE_MAP[currentRoute.id];

  return (
    <WorkspaceLayout
      currentPath={currentPath}
      currentRoute={currentRoute}
      onNavigate={navigate}
      activeBranchScope={activeBranchScope}
      onSelectBranchScope={handleSelectBranchScope}
      branches={BRANCH_DEFINITIONS}
      activeRole={activeRole}
      roles={ROLE_DEFINITIONS}
      onSelectRole={handleSelectRole}
    >
      {(currentRoute.id === 'SCR-PATIENT-HOME' ||
        currentRoute.id === 'SCR-PATIENT-BOOKING-DETAIL' ||
        currentRoute.id === 'SCR-PATIENT-REPORTS') && (
        <PatientPortalScreen
          route={currentRoute}
          subView={
            currentRoute.id === 'SCR-PATIENT-BOOKING-DETAIL'
              ? 'booking_detail'
              : currentRoute.id === 'SCR-PATIENT-REPORTS'
                ? 'reports'
                : 'home'
          }
          bookingIdParam={matched.params.id}
          activeBranchScope={activeBranchScope}
          activeRole={activeRole}
          onSelectRole={handleSelectRole}
          onNavigate={navigate}
        />
      )}

      {(currentRoute.id === 'SCR-STAFF-BOOKINGS' ||
        currentRoute.id === 'SCR-STAFF-QUEUE') && (
        <StaffPortalScreen
          route={currentRoute}
          subView={currentRoute.id === 'SCR-STAFF-QUEUE' ? 'queue' : 'bookings'}
          catalogueItems={catalogueItems}
          activeBranchScope={activeBranchScope}
          activeRole={activeRole}
          onSelectRole={handleSelectRole}
          onNavigate={navigate}
        />
      )}

      {(currentRoute.id === 'SCR-DOCTOR' || currentRoute.id === 'SCR-LAB') && (
        <ClinicalLabScreen
          route={currentRoute}
          subView={currentRoute.id === 'SCR-LAB' ? 'lab' : 'doctor'}
          catalogueItems={catalogueItems}
          activeBranchScope={activeBranchScope}
          activeRole={activeRole}
          onSelectRole={handleSelectRole}
          onNavigate={navigate}
        />
      )}

      {adminSubView && (
        <AdminSuiteScreen
          route={currentRoute}
          subView={adminSubView}
          catalogueItems={catalogueItems}
          onUpdateCatalogueItems={setCatalogueItems}
          activeBranchScope={activeBranchScope}
          onSelectBranchScope={handleSelectBranchScope}
          activeRole={activeRole}
          onSelectRole={handleSelectRole}
          onNavigate={navigate}
        />
      )}

      {currentRoute.id === 'SCR-ARCHITECTURE' && (
        <ScreenStateShell
          route={currentRoute}
          activeRole={activeRole}
          onNavigate={navigate}
          onSelectRole={handleSelectRole}
        >
          <ArchitectureScreen />
        </ScreenStateShell>
      )}

      {currentRoute.id === 'SCR-CONTRACT' && (
        <ScreenStateShell
          route={currentRoute}
          activeRole={activeRole}
          onNavigate={navigate}
          onSelectRole={handleSelectRole}
        >
          <ContractScreen />
        </ScreenStateShell>
      )}
    </WorkspaceLayout>
  );
}
