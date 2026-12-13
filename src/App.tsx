import { connected } from './core/session';
import { useSession } from './core/useSession';
import { SessionPanel } from './components/shared/SessionPanel';
import type { QueueUpdates } from './modules/queueSnapshot';
import { lazy, useEffect, useState } from 'react';
import { BookingCheckoutModal, BookingIntentMode } from './components/shared/BookingCheckoutModal';
import { FloatingWhatsAppButton } from './components/shared/FloatingWhatsAppButton';
import { ScreenStateShell } from './components/shared/ScreenStateShell';
import { getRoleDefinition, resolveAllowedBranchScope, ROLE_DEFINITIONS } from './core/auth';
import { PublicLayout } from './layouts/PublicLayout';
import { WorkspaceLayout } from './layouts/WorkspaceLayout';
import { CENTRAL_CATALOGUE_ITEMS, CentralCatalogueItem } from './modules/centralCatalogue';
import { BRANCH_DEFINITIONS } from './modules/moduleRegistry';
import {
  connectedRouteAllowed,
  clearPendingBookingIntent,
  loadPendingBookingIntent,
  matchRoutePath,
  normalizePathname,
} from './modules/screenRegistry';
import { BranchId, UserRole } from './types/domain';

import type { AdminSubView } from './screens/AdminSuiteScreen';

const PublishedCatalogueScreen = lazy(() =>
  import('./screens/PublishedCatalogueScreen').then((m) => ({ default: m.PublishedCatalogueScreen })),
);
const AdminSuiteScreen = lazy(() =>
  import('./screens/AdminSuiteScreen').then((m) => ({ default: m.AdminSuiteScreen })),
);
const ArchitectureScreen = lazy(() =>
  import('./screens/ArchitectureScreen').then((m) => ({ default: m.ArchitectureScreen })),
);
const BookingFlowScreen = lazy(() =>
  import('./screens/BookingFlowScreen').then((m) => ({ default: m.BookingFlowScreen })),
);
const ClinicalLabScreen = lazy(() =>
  import('./screens/ClinicalLabScreen').then((m) => ({ default: m.ClinicalLabScreen })),
);
const ContractScreen = lazy(() =>
  import('./screens/ContractScreen').then((m) => ({ default: m.ContractScreen })),
);
const LoginScreen = lazy(() => import('./screens/LoginScreen').then((m) => ({ default: m.LoginScreen })));
const PatientPortalScreen = lazy(() =>
  import('./screens/PatientPortalScreen').then((m) => ({ default: m.PatientPortalScreen })),
);
const PublicBranchesScreen = lazy(() =>
  import('./screens/PublicBranchesScreen').then((m) => ({ default: m.PublicBranchesScreen })),
);
const PublicCatalogueRouteScreen = lazy(() =>
  import('./screens/PublicCatalogueRouteScreen').then((m) => ({ default: m.PublicCatalogueRouteScreen })),
);
const PublicHomeScreen = lazy(() =>
  import('./screens/PublicHomeScreen').then((m) => ({ default: m.PublicHomeScreen })),
);
const QueueDisplayScreen = lazy(() =>
  import('./screens/QueueDisplayScreen').then((m) => ({ default: m.QueueDisplayScreen })),
);
const StaffPortalScreen = lazy(() =>
  import('./screens/StaffPortalScreen').then((m) => ({ default: m.StaffPortalScreen })),
);
const SupportScreen = lazy(() =>
  import('./screens/SupportScreen').then((m) => ({ default: m.SupportScreen })),
);
const Workspace = lazy(() => import('./screens/ConnectedWorkspace'));

function resolveInitialPath(): string {
  if (typeof window === 'undefined') return '/';
  const normalized = normalizePathname(window.location.pathname);
  return normalized;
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
  const [bookingRevision, setBookingRevision] = useState(0);
  const [queueStates, setQueueStates] = useState<QueueUpdates>({});
  const [currentPath, setCurrentPath] = useState<string>(resolveInitialPath);
  const [publicFilter, setPublicFilter] = useState<'ALL' | BranchId>('ALL');
  const [previewBranch, setActiveBranchScope] = useState<'ALL' | BranchId>('ALL');
  const [previewRole, setSelectedRole] = useState<UserRole>(UserRole.SUPER_ADMIN);
  const [catalogueItems, setCatalogueItems] = useState<readonly CentralCatalogueItem[]>(
    connected ? [] : CENTRAL_CATALOGUE_ITEMS,
  );

  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isContactFormActive, setIsContactFormActive] = useState(false);
  const [isPackageDetailOpen, setIsPackageDetailOpen] = useState(false);

  const [bookingRouteBranch, setBookingRouteBranch] = useState<BranchId>(BranchId.JHOTWARA);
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
      setCurrentPath(next);
      setBookingModalState((prev) => ({ ...prev, isOpen: false }));
      setIsPackageDetailOpen(false);
      setIsContactFormActive(false);
      setIsMobileNavOpen(false);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = (rawTargetPath: string) => {
    const targetPath = normalizePathname(rawTargetPath);
    const pending = loadPendingBookingIntent();
    if ((targetPath === '/book' || targetPath === '/checkout') && pending && !bookingRouteItemId) {
      setBookingRouteBranch(pending.branchId);
      setBookingRouteItemId(pending.itemId);
    }
    setIsContactFormActive(false);
    setIsPackageDetailOpen(false);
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

  const matched = matchRoutePath(currentPath);
  const currentRoute = matched.entry;
  const privatePage =
    currentRoute.layout === 'display' || currentRoute.requiresAuth || currentRoute.id === 'SCR-CHECKOUT';
  const loginPage = currentRoute.id === 'SCR-LOGIN';
  const session = useSession(currentPath, privatePage || loginPage);
  const [preferred, setPreferred] = useState('');
  const memberships = session.user?.memberships.filter((m) => connectedRouteAllowed(currentRoute, m.role)) ?? [];
  const membership = memberships.find((m) => `${m.role}:${m.public_slug}` === preferred) ?? memberships[0];
  const selectedRole = connected ? (membership?.role ?? UserRole.PATIENT) : previewRole;
  const activeBranchScope = connected ? (membership?.public_slug ?? BranchId.JHOTWARA) : previewBranch;
  const role = getRoleDefinition(selectedRole);
  const activeRole = connected ? { ...role, canSwitchAllBranches: false } : role;
  useEffect(() => {
    if (currentPath !== '/book' && currentPath !== '/checkout') {
      setBookingRouteItemId(null);
    }
  }, [currentPath]);

  const handleSelectRole = (nextRole: UserRole) => {
    if (connected) return;
    setSelectedRole(nextRole);
    setActiveBranchScope((prev) =>
      resolveAllowedBranchScope(nextRole, prev, prev === 'ALL' ? BranchId.JHOTWARA : prev),
    );
  };

  const handleSelectBranchScope = (nextScope: 'ALL' | BranchId) => {
    if (connected) return;
    setActiveBranchScope(
      resolveAllowedBranchScope(
        selectedRole,
        nextScope,
        activeBranchScope === 'ALL' ? BranchId.JHOTWARA : activeBranchScope,
      ),
    );
  };

  const openQuickBookingModal = (mode: BookingIntentMode, itemId?: string, branchId?: BranchId) => {
    setBookingModalState({
      isOpen: true,
      mode,
      branchId: branchId ?? (publicFilter === 'ALL' ? BranchId.JHOTWARA : publicFilter),
      itemId: itemId ?? null,
    });
  };

  const handleStartFullBookingRoute = (item: CentralCatalogueItem) => {
    if (loadPendingBookingIntent()?.reconciliationRequired) return navigate('/checkout');
    clearPendingBookingIntent();
    setBookingRouteBranch(
      publicFilter !== 'ALL' && item.branches.includes(publicFilter) ? publicFilter : item.branches[0],
    );
    setBookingRouteItemId(item.id);
    navigate('/book');
  };

  if (connected && (privatePage || loginPage)) {
    if (session.loading)
      return (
        <main className="p-8" role="status">
          Checking session…
        </main>
      );
    if (session.failed || (privatePage && !membership)) {
      return (
        <main className="p-8 space-y-4">
          <h1 className="text-xl font-bold">
            {session.failed ? 'Session not confirmed' : session.user ? 'Access denied' : 'Sign in required'}
          </h1>
          <p>
            {session.failed
              ? 'The session service could not confirm your status. If signing out, retry before leaving this device.'
              : 'This page requires an authorized account.'}
          </p>
          <div className="flex flex-wrap gap-4 underline">
            {session.failed && <button onClick={session.check}>Retry check</button>}
            {session.failed && <button onClick={session.logout}>Retry sign out</button>}
            <button onClick={() => navigate('/login')}>Sign in / Portal</button>
            <button onClick={() => navigate('/')}>Return home</button>
          </div>
        </main>
      );
    }
  }
  const activeWhatsAppBranch = publicFilter === 'ALL' ? BranchId.JHOTWARA : publicFilter;

  const workspace = connected && membership && (
    <Workspace
      key={`${session.user?.sessionRef}:${currentPath}:${selectedRole}:${activeBranchScope}`}
      session={session.user?.sessionRef ?? ''}
      path={currentPath}
      branch={membership.public_slug}
      role={membership.role}
      navigate={navigate}
    />
  );
  if (currentRoute.layout === 'display') {
    if (connected) return <main className="p-5">{workspace}</main>;
    return (
      <QueueDisplayScreen
        queueStates={queueStates}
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
          onOpenBooking={(mode) =>
            connected
              ? navigate(mode === 'APPOINTMENT' ? '/book' : '/services')
              : openQuickBookingModal(mode)
          }
        >
          {!matched.matchedExact && (
            <section className="mx-auto max-w-xl p-8 space-y-4">
              <h1 className="text-2xl font-bold">Page not found</h1>
              <button type="button" className="underline" onClick={() => navigate('/')}>
                Return to home
              </button>
            </section>
          )}
          {connected && matched.matchedExact && !loginPage && (
            <PublishedCatalogueScreen
              selection={publicFilter}
              onSelect={setPublicFilter}
              key={`${currentRoute.id}:${session.user?.sessionRef}`}
              sessionRef={session.user?.sessionRef}
              route={currentRoute}
              activeRole={activeRole}
              patientBranches={
                session.user?.memberships
                  .filter((m) => m.role === UserRole.PATIENT)
                  .map((m) => m.public_slug) ?? []
              }
              onNavigate={navigate}
            />
          )}
          {!connected && (
            <>
              {matched.matchedExact && currentRoute.id === 'SCR-HOME' && (
                <PublicHomeScreen
                  catalogueItems={catalogueItems}
                  selectedBranchFilter={publicFilter}
                  onSelectBranchFilter={setPublicFilter}
                  onOpenBooking={openQuickBookingModal}
                  onContactFormFocusChange={setIsContactFormActive}
                  onPackageDetailOpenChange={setIsPackageDetailOpen}
                />
              )}

              {(currentRoute.id === 'SCR-SERVICES' || currentRoute.id === 'SCR-PACKAGES') && (
                <PublicCatalogueRouteScreen
                  route={currentRoute}
                  mode={currentRoute.id === 'SCR-PACKAGES' ? 'packages' : 'services'}
                  catalogueItems={catalogueItems}
                  selectedBranchFilter={publicFilter}
                  onSelectBranchFilter={setPublicFilter}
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
                    if (loadPendingBookingIntent()?.reconciliationRequired) return navigate('/checkout');
                    clearPendingBookingIntent();
                    setBookingRouteItemId(null);
                    setBookingRouteBranch(bId);
                    navigate('/book');
                  }}
                />
              )}

              {(currentRoute.id === 'SCR-BOOK' || currentRoute.id === 'SCR-CHECKOUT') && (
                <BookingFlowScreen
                  key={bookingRevision}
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

              {currentRoute.id === 'SCR-SUPPORT' && (
                <SupportScreen
                  route={currentRoute}
                  activeBranchScope={activeBranchScope}
                  activeRole={activeRole}
                  onSelectRole={handleSelectRole}
                  onNavigate={navigate}
                />
              )}
            </>
          )}
          {currentRoute.id === 'SCR-LOGIN' &&
            (connected ? (
              <SessionPanel
                user={session.user}
                onCheck={session.check}
                onLogout={session.logout}
                onNavigate={navigate}
              />
            ) : (
              <LoginScreen
                route={currentRoute}
                activeRole={activeRole}
                onSelectRole={handleSelectRole}
                onNavigate={navigate}
              />
            ))}
        </PublicLayout>

        {!connected && (
          <>
            <BookingCheckoutModal
              isOpen={bookingModalState.isOpen}
              mode={bookingModalState.mode}
              initialBranchId={bookingModalState.branchId}
              initialItemId={bookingModalState.itemId}
              catalogueItems={catalogueItems}
              onClose={() => setBookingModalState((prev) => ({ ...prev, isOpen: false }))}
              onSwitchMode={(nextMode) =>
                setBookingModalState((prev) => ({
                  ...prev,
                  mode: nextMode,
                  itemId: null,
                }))
              }
              onContinueFullFlow={(targetPath) => {
                setBookingRevision((previous) => previous + 1);
                const pending = loadPendingBookingIntent();
                if (pending) {
                  setBookingRouteBranch(pending.branchId);
                  setBookingRouteItemId(pending.itemId);
                }
                navigate(targetPath);
              }}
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
              isContactFormActive={isContactFormActive || currentRoute.id === 'SCR-SUPPORT'}
              isAnyModalOpen={bookingModalState.isOpen || isPackageDetailOpen}
            />
          </>
        )}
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
      branches={
        connected ? BRANCH_DEFINITIONS.filter((b) => b.id === activeBranchScope) : BRANCH_DEFINITIONS
      }
      activeRole={activeRole}
      roles={connected ? [] : ROLE_DEFINITIONS}
      onSelectRole={handleSelectRole}
    >
      {connected ? (
        <>
          {memberships.length > 1 && membership && (
            <label>
              Active membership{' '}
              <select
                className="max-w-full p-2"
                value={`${selectedRole}:${activeBranchScope}`}
                onChange={(e) => setPreferred(e.target.value)}
              >
                {memberships.map((m) => (
                  <option key={`${m.role}:${m.public_slug}`} value={`${m.role}:${m.public_slug}`}>
                    {m.public_slug} · {m.role}
                  </option>
                ))}
              </select>
            </label>
          )}
          {workspace}
        </>
      ) : (
        <>
          {(currentRoute.id === 'SCR-PATIENT-HOME' ||
            currentRoute.id === 'SCR-PATIENT-BOOKING-DETAIL' ||
            currentRoute.id === 'SCR-PATIENT-REPORTS') && (
            <PatientPortalScreen
              key={`${currentPath}:${selectedRole}:${activeBranchScope}`}
              queueStates={queueStates}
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

          {(currentRoute.id === 'SCR-STAFF-BOOKINGS' || currentRoute.id === 'SCR-STAFF-QUEUE') && (
            <StaffPortalScreen
              key={`${selectedRole}:${activeBranchScope}`}
              queueStates={queueStates}
              setQueueStates={setQueueStates}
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
              key={`${selectedRole}:${activeBranchScope}`}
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
              key={`${selectedRole}:${activeBranchScope}`}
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
        </>
      )}
    </WorkspaceLayout>
  );
}
