import {
  Activity,
  Building2,
  Calendar,
  ClipboardList,
  Cpu,
  CreditCard,
  FileText,
  FlaskConical,
  Globe,
  Headphones,
  LayoutDashboard,
  Lock,
  Megaphone,
  Monitor,
  Settings,
  ShieldCheck,
  Stethoscope,
  Users,
} from 'lucide-react';
import { PrecureLogo } from '../components/shared/PrecureLogo';
import {
  canAccessRoute,
  connectedRouteAllowed,
  SCREEN_REGISTRY,
  ScreenRegistryEntry,
} from '../modules/screenRegistry';
import { BranchDefinition, BranchId, RoleDefinition, UserRole } from '../types/domain';

interface SidebarProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  activeBranchScope: 'ALL' | BranchId;
  onSelectBranchScope: (scope: 'ALL' | BranchId) => void;
  branches: readonly BranchDefinition[];
  activeRole: RoleDefinition;
  roles: readonly RoleDefinition[];
  onSelectRole: (role: UserRole) => void;
}

const ROUTE_ICONS: Record<string, typeof LayoutDashboard> = {
  'SCR-PATIENT-HOME': Users,
  'SCR-PATIENT-REPORTS': FileText,
  'SCR-STAFF-BOOKINGS': Calendar,
  'SCR-STAFF-QUEUE': ClipboardList,
  'SCR-DOCTOR': Stethoscope,
  'SCR-LAB': FlaskConical,
  'SCR-ADMIN': LayoutDashboard,
  'SCR-ADMIN-CRM': Users,
  'SCR-ADMIN-CAMPAIGNS': Megaphone,
  'SCR-ADMIN-POS': CreditCard,
  'SCR-ADMIN-INVOICES': FileText,
  'SCR-ADMIN-STAFF': ShieldCheck,
  'SCR-ADMIN-REPORTS': Activity,
  'SCR-ADMIN-SETTINGS': Settings,
  'SCR-DISPLAY-QUEUE': Monitor,
  'SCR-SUPPORT': Headphones,
  'SCR-ARCHITECTURE': Cpu,
  'SCR-CONTRACT': ShieldCheck,
};

export function Sidebar({
  currentPath,
  onNavigate,
  activeBranchScope,
  onSelectBranchScope,
  branches,
  activeRole,
  roles,
  onSelectRole,
}: SidebarProps) {
  const workspaceRoutes = SCREEN_REGISTRY.filter(
    (entry) =>
      entry.layout === 'workspace' && entry.id !== 'SCR-PATIENT-BOOKING-DETAIL'
  );
  const utilityRoutes = SCREEN_REGISTRY.filter(
    (entry) => entry.id === 'SCR-DISPLAY-QUEUE' || entry.id === 'SCR-SUPPORT'
  );

  const renderRouteButton = (entry: ScreenRegistryEntry) => {
    if (!roles.length && !connectedRouteAllowed(entry, activeRole.role)) return null;
    const Icon = ROUTE_ICONS[entry.id] ?? LayoutDashboard;
    const isActive =
      currentPath === entry.routePattern ||
      (entry.id === 'SCR-PATIENT-HOME' && currentPath.startsWith('/patient/bookings/'));
    const access = canAccessRoute(activeRole.role, entry);

    return (
      <button
        key={entry.id}
        type="button"
        onClick={() => onNavigate(entry.routePattern)}
        aria-current={isActive ? 'page' : undefined}
        title={!access.allowed ? access.reason : entry.title}
        className={`w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-medium rounded-xl transition-colors text-left whitespace-nowrap ${
          isActive
            ? 'bg-[#082447] text-white'
            : access.allowed
              ? 'text-[#082447] hover:bg-[#F3EFE4]'
              : 'text-[#64748B] hover:bg-[#F9F7F1]'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Icon
            className={`w-3.5 h-3.5 shrink-0 ${
              isActive
                ? 'text-[#C99A38]'
                : access.allowed
                  ? 'text-[#334E68]'
                  : 'text-[#94A3B8]'
            }`}
            aria-hidden="true"
          />
          <span className="truncate">{entry.shortNavLabel}</span>
        </span>
        {!access.allowed && (
          <Lock className="w-3 h-3 text-[#94A3B8] shrink-0" aria-hidden="true" />
        )}
      </button>
    );
  };

  return (
    <aside className="w-68 shrink-0 border-r border-[#E2DDD0] bg-white flex flex-col justify-between min-h-full">
      <div>
        <div className="px-5 py-4 border-b border-[#E2DDD0] bg-[#082447] text-white">
          <div className="flex items-center gap-2.5">
            <PrecureLogo size={30} variant="gold-on-navy" />
            <div className="min-w-0">
              <div className="text-sm font-bold tracking-tight text-white whitespace-nowrap truncate">
                PRECURE Healthcare
              </div>
              <p className="text-[11px] text-[#E2DDD0] truncate">
                Unified Multi-Role Portal
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="mt-3 w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#C99A38] text-xs font-semibold text-white hover:bg-white/10 transition-colors flex items-center justify-center gap-2"
          >
            <Globe className="w-3.5 h-3.5 text-[#C99A38] shrink-0" aria-hidden="true" />
            <span>View Public Website</span>
          </button>
        </div>

        <nav className="p-3 space-y-1 max-h-[54vh] overflow-y-auto" aria-label="Workspace screen registry navigation">
          {workspaceRoutes.map(renderRouteButton)}
          <div className="pt-2 mt-2 border-t border-[#E2DDD0] space-y-1">
            {utilityRoutes.map(renderRouteButton)}
          </div>
        </nav>

        <div className="px-4 py-3.5 border-t border-[#E2DDD0]">
          <label
            htmlFor="branch-scope-select"
            className="block text-xs font-semibold text-[#082447] mb-2"
          >
            Jaipur Branch Scope
          </label>
          <div className="space-y-1.5" id="branch-scope-select">
            <button
              type="button"
              disabled={!activeRole.canSwitchAllBranches}
              title={
                !activeRole.canSwitchAllBranches
                  ? `${activeRole.label} is restricted to one active Jaipur branch.`
                  : 'View both Jaipur branches'
              }
              onClick={() => onSelectBranchScope('ALL')}
              className={`w-full min-h-[38px] flex items-center justify-between px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors text-left ${
                activeBranchScope === 'ALL'
                  ? 'border-[#082447] bg-[#F3EFE4] text-[#082447]'
                  : 'border-[#E2DDD0] text-[#334E68] hover:bg-[#F9F7F1]'
              } disabled:opacity-45 disabled:cursor-not-allowed`}
            >
              <span className="truncate">All Jaipur Branches (2)</span>
              <Building2 className="w-3.5 h-3.5 shrink-0 text-[#7A5912]" aria-hidden="true" />
            </button>
            {branches.map((branch) => {
              const isSelected = activeBranchScope === branch.id;
              return (
                <button
                  key={branch.id}
                  type="button"
                  disabled={!activeRole.canSwitchAllBranches && !isSelected}
                  onClick={() => onSelectBranchScope(branch.id)}
                  className={`w-full min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors text-left ${
                    isSelected
                      ? 'border-[#082447] bg-[#F3EFE4] text-[#082447]'
                      : 'border-[#E2DDD0] text-[#334E68] hover:bg-[#F9F7F1]'
                  }`}
                >
                  <div className="truncate">{branch.locality}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="p-4 border-t border-[#E2DDD0] bg-[#F9F7F1]">
        {roles.length === 0 ? (
          <button className="w-full p-3 font-semibold" onClick={() => onNavigate('/login')}>Session &amp; sign out</button>
        ) : <><label
          htmlFor="role-preview-select"
          className="block text-xs font-semibold text-[#082447] mb-1.5"
        >
          Active Role Preview
        </label>
        <select
          id="role-preview-select"
          value={activeRole.role}
          onChange={(e) => onSelectRole(e.target.value as UserRole)}
          className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-2.5 py-2 text-xs font-medium text-[#082447]"
        >
          {roles.map((r) => (
            <option key={r.role} value={r.role}>
              {r.label}
            </option>
          ))}
        </select></>}
      </div>
    </aside>
  );
}
