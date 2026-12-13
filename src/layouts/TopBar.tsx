import { Menu, X } from 'lucide-react';
import { ScreenRegistryEntry } from '../modules/screenRegistry';
import { BranchDefinition, BranchId, RoleDefinition } from '../types/domain';

interface TopBarProps {
  currentRoute: ScreenRegistryEntry;
  activeBranchScope: 'ALL' | BranchId;
  branches: readonly BranchDefinition[];
  activeRole: RoleDefinition;
  onNavigate: (path: string) => void;
  isMobileDrawerOpen?: boolean;
  onToggleMobileDrawer?: () => void;
}

export function TopBar({
  currentRoute,
  activeBranchScope,
  branches,
  activeRole,
  onNavigate,
  isMobileDrawerOpen = false,
  onToggleMobileDrawer,
}: TopBarProps) {
  const scopeLabel =
    activeBranchScope === 'ALL'
      ? 'Both Jaipur Branches'
      : branches.find((b) => b.id === activeBranchScope)?.locality ?? 'Branch';

  return (
    <header className="h-14 border-b border-[#E2DDD0] bg-white px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8 shrink-0">
      <div className="flex items-center gap-2.5 text-sm text-[#334E68] min-w-0">
        {onToggleMobileDrawer && (
          <button
            type="button"
            onClick={onToggleMobileDrawer}
            aria-expanded={isMobileDrawerOpen}
            aria-label={isMobileDrawerOpen ? 'Close workspace menu' : 'Open workspace menu'}
            className="lg:hidden inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-xl border border-[#E2DDD0] text-[#082447] hover:bg-[#F3EFE4] shrink-0"
          >
            {isMobileDrawerOpen ? (
              <X className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Menu className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        )}
        <span className="font-semibold text-[#082447] whitespace-nowrap shrink-0">
          PRECURE Healthcare
        </span>
        <span aria-hidden="true" className="hidden sm:inline text-[#D8D0BE]">/</span>
        <span className="hidden sm:inline truncate">{scopeLabel}</span>
        <span aria-hidden="true" className="hidden md:inline text-[#D8D0BE]">/</span>
        <span className="hidden md:inline text-[#082447] font-medium truncate">
          {currentRoute.title}
        </span>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <span className="hidden sm:inline text-xs text-[#4A5D75] whitespace-nowrap">
          Role: <strong className="font-semibold text-[#082447]">{activeRole.label}</strong>
        </span>
        <button
          type="button"
          disabled={currentRoute.routePattern === '/admin/rules'}
          onClick={() => onNavigate('/admin/rules')}
          className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-[#082447] bg-[#F9F7F1] border border-[#D8D0BE] rounded-xl hover:bg-[#F3EFE4] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-default"
        >
          {currentRoute.routePattern === '/admin/rules' ? 'Viewing Blockers' : 'Rules & Blockers'}
        </button>
      </div>
    </header>
  );
}
