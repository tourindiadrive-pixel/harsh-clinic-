import { ReactNode, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { AppStructuredError } from '../../core/errors';
import {
  canAccessRoute,
  ScreenRegistryEntry,
  ScreenUiStateMode,
} from '../../modules/screenRegistry';
import { RoleDefinition, UserRole } from '../../types/domain';
import { Button } from './Button';

interface ScreenStateShellProps {
  route: ScreenRegistryEntry;
  activeRole: RoleDefinition;
  onNavigate: (path: string) => void;
  onSelectRole?: (role: UserRole) => void;
  emptyTitle?: string;
  emptyMessage?: string;
  onEmptyAction?: () => void;
  emptyActionLabel?: string;
  liveError?: AppStructuredError | null;
  onRetry?: () => void;
  successNotice?: string | null;
  infoNotice?: string | null;
  children: ReactNode;
}

export function ScreenStateShell({
  route,
  activeRole,
  onNavigate,
  onSelectRole,
  emptyTitle = 'No matching records in current filter',
  emptyMessage = 'Adjust branch scope or search terms, or register a new request when backend persistence is enabled.',
  onEmptyAction,
  emptyActionLabel = 'Reset Filter & Reload',
  liveError,
  onRetry,
  successNotice,
  infoNotice,
  children,
}: ScreenStateShellProps) {
  const [previewState, setPreviewState] = useState<ScreenUiStateMode>('ready');
  const [browserOffline, setBrowserOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const goOnline = () => setBrowserOffline(false);
    const goOffline = () => setBrowserOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    setPreviewState('ready');
  }, [route.id]);

  const access = canAccessRoute(activeRole.role, route);
  const isEffectiveOffline = browserOffline || previewState === 'offline';

  if (!access.allowed) {
    const firstAllowedRole = route.allowedRoles[0];
    return (
      <section
        role="alert"
        aria-labelledby="permission-gate-heading"
        className="rounded-xl border border-[#FECACA] bg-white p-6 sm:p-8 max-w-2xl mx-auto my-6 space-y-5"
      >
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] shrink-0">
            <Lock className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-mono text-[#7F1D1D]">
              HTTP 403 · Protected Route Boundary ({route.routePattern})
            </p>
            <h1 id="permission-gate-heading" className="text-xl font-bold text-[#082447]">
              Permission Required for {route.title}
            </h1>
            <p className="text-sm text-[#334E68] leading-relaxed">{access.reason}</p>
          </div>
        </div>

        <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 text-xs text-[#334E68] space-y-1">
          <div>
            <strong className="text-[#082447]">Permitted Roles:</strong>{' '}
            {route.allowedRoles.join(', ')}
          </div>
          <div>
            <strong className="text-[#082447]">Active Role:</strong> {activeRole.label}
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          {onSelectRole && firstAllowedRole && (
            <Button
              variant="primary"
              onClick={() => onSelectRole(firstAllowedRole)}
            >
              Preview as {firstAllowedRole}
            </Button>
          )}
          <Button variant="outline" onClick={() => onNavigate('/login')}>
            Go to Sign In
          </Button>
          <Button variant="outline" onClick={() => onNavigate('/')}>
            Return Home
          </Button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Unified screen header, backend contract disclaimer, and state verification bar */}
      <div className="rounded-xl border border-[#E2DDD0] bg-white p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5D75] font-mono">
            <span>{route.id}</span>
            <span aria-hidden="true">·</span>
            <span>{route.routePattern}</span>
            <span aria-hidden="true">·</span>
            <span>Sandbox Fail-Closed</span>
          </div>
          <p className="text-xs text-[#334E68] leading-relaxed">{route.contractNotes}</p>
        </div>

        <div
          className="flex flex-wrap items-center gap-1 p-1 bg-[#F3EFE4] rounded-xl border border-[#E2DDD0] shrink-0"
          role="group"
          aria-label={`Screen state simulator for ${route.title}`}
        >
          {(
            [
              { id: 'ready', label: 'Ready' },
              { id: 'loading', label: 'Loading' },
              { id: 'empty', label: 'Empty' },
              { id: 'error', label: 'Error' },
              { id: 'offline', label: 'Offline' },
            ] as const
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => setPreviewState(mode.id)}
              aria-pressed={previewState === mode.id}
              className={`min-h-[34px] px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                previewState === mode.id
                  ? 'bg-[#082447] text-white'
                  : 'text-[#334E68] hover:text-[#082447] hover:bg-white/60'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>

      {isEffectiveOffline && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-[#78350F]"
        >
          <div className="flex items-start gap-2.5">
            <WifiOff className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong className="font-semibold text-[#78350F]">
                Offline Mode Active:
              </strong>{' '}
              Network bookings, checkout confirmation, and clinical record caching are paused. No unencrypted PHI is cached in browser storage.
            </div>
          </div>
          {previewState === 'offline' && (
            <Button
              variant="outline"
              onClick={() => setPreviewState('ready')}
              className="min-h-[36px] px-3 py-1 text-xs"
            >
              Reconnect Preview
            </Button>
          )}
        </div>
      )}

      {infoNotice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] p-4 flex items-start gap-2.5 text-xs text-[#082447]"
        >
          <AlertTriangle className="w-4 h-4 text-[#7A5912] shrink-0 mt-0.5" aria-hidden="true" />
          <div>{infoNotice}</div>
        </div>
      )}

      {successNotice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 flex items-start gap-2.5 text-xs text-[#14532D]"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>{successNotice}</div>
        </div>
      )}

      {(liveError || previewState === 'error') && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-[#7F1D1D] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1 text-xs">
              <div className="font-mono font-semibold text-[#7F1D1D] [overflow-wrap:anywhere]">
                {liveError
                  ? `[${liveError.code} · HTTP ${liveError.httpStatus} · ${liveError.correlationId}]`
                  : '[BACKEND_NOT_CONFIGURED · HTTP 503 · Sandbox Contract State]'}
              </div>
              <p className="text-[#334E68] leading-relaxed">
                {liveError
                  ? liveError.safeMessage
                  : `FastAPI endpoint for ${route.routePattern} (${route.backendDependencies.join(', ')}) is unavailable in this sandbox. Production transactions are never faked.`}
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              setPreviewState('ready');
              onRetry?.();
            }}
            className="min-h-[40px] px-4 py-2 text-xs shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{liveError ? 'Dismiss error' : 'Retry'}</span>
          </Button>
        </div>
      )}

      {previewState === 'loading' ? (
        <div
          aria-busy="true"
          aria-label={`Loading ${route.title}`}
          className="space-y-4 rounded-xl border border-[#E2DDD0] bg-white p-6"
        >
          <div className="h-5 w-48 rounded bg-[#E2DDD0] animate-pulse" />
          <div className="h-4 w-80 max-w-full rounded bg-[#F3EFE4] animate-pulse" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <div className="h-24 rounded-xl bg-[#F3EFE4] animate-pulse" />
            <div className="h-24 rounded-xl bg-[#F3EFE4] animate-pulse" />
            <div className="h-24 rounded-xl bg-[#F3EFE4] animate-pulse" />
          </div>
          <div className="h-40 rounded-xl bg-[#F9F7F1] border border-[#E2DDD0] animate-pulse" />
        </div>
      ) : previewState === 'empty' ? (
        <div className="rounded-xl border border-[#E2DDD0] bg-white p-8 text-center space-y-3">
          <div className="inline-flex p-3 rounded-xl bg-[#F3EFE4] text-[#082447]">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2 className="text-base font-bold text-[#082447]">{emptyTitle}</h2>
          <p className="text-xs text-[#4A5D75] max-w-md mx-auto leading-relaxed">
            {emptyMessage}
          </p>
          <div className="pt-2">
            <Button
              variant="primary"
              onClick={() => {
                setPreviewState('ready');
                onEmptyAction?.();
              }}
            >
              {emptyActionLabel}
            </Button>
          </div>
        </div>
      ) : (
        <fieldset disabled={isEffectiveOffline} className="contents">{children}</fieldset>
      )}
    </div>
  );
}
