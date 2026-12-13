import { useDialog } from '../components/shared/useDialog';
import { ReactNode, useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { ScreenRegistryEntry } from '../modules/screenRegistry';
import { BranchDefinition, BranchId, RoleDefinition, UserRole } from '../types/domain';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

interface WorkspaceLayoutProps {
  currentPath: string;
  currentRoute: ScreenRegistryEntry;
  onNavigate: (path: string) => void;
  activeBranchScope: 'ALL' | BranchId;
  onSelectBranchScope: (scope: 'ALL' | BranchId) => void;
  branches: readonly BranchDefinition[];
  activeRole: RoleDefinition;
  roles: readonly RoleDefinition[];
  onSelectRole: (role: UserRole) => void;
  children: ReactNode;
}

export function WorkspaceLayout({
  currentPath,
  currentRoute,
  onNavigate,
  activeBranchScope,
  onSelectBranchScope,
  branches,
  activeRole,
  roles,
  onSelectRole,
  children,
}: WorkspaceLayoutProps) {
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const dialogRef = useDialog(isMobileDrawerOpen, () => setIsMobileDrawerOpen(false));
  const handleNavigateAndClose = (path: string) => {
    onNavigate(path);
    setIsMobileDrawerOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-[#F9F7F1] text-[#082447]">
      <div className="hidden lg:flex">
        <Sidebar
          currentPath={currentPath}
          onNavigate={handleNavigateAndClose}
          activeBranchScope={activeBranchScope}
          onSelectBranchScope={onSelectBranchScope}
          branches={branches}
          activeRole={activeRole}
          roles={roles}
          onSelectRole={onSelectRole}
        />
      </div>

      {isMobileDrawerOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex bg-[#082447]/55"
          ref={dialogRef} role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation drawer"
        >
          <div className="h-full overflow-y-auto bg-white shadow-xl">
            <Sidebar
              currentPath={currentPath}
              onNavigate={handleNavigateAndClose}
              activeBranchScope={activeBranchScope}
              onSelectBranchScope={onSelectBranchScope}
              branches={branches}
              activeRole={activeRole}
              roles={roles}
              onSelectRole={onSelectRole}
            />
          </div>
          <button
            type="button"
            aria-label="Close workspace navigation drawer"
            className="flex-1"
            onClick={() => setIsMobileDrawerOpen(false)}
          />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          currentRoute={currentRoute}
          activeBranchScope={activeBranchScope}
          branches={branches}
          activeRole={activeRole}
          onNavigate={handleNavigateAndClose}
          isMobileDrawerOpen={isMobileDrawerOpen}
          onToggleMobileDrawer={() => setIsMobileDrawerOpen((o) => !o)}
        />

        {!isOnline && (
          <div
            role="status"
            className="bg-[#FFFBEB] border-b border-[#FDE68A] px-4 sm:px-6 py-2.5 text-xs text-[#78350F] flex items-center gap-2"
          >
            <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Offline detected: network mutations paused; no patient clinical data is cached offline by default.
            </span>
          </div>
        )}

        <main id="main-content" className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
