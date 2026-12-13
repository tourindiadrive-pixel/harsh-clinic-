import { useDialog } from '../components/shared/useDialog';
import { useEffect, useState } from 'react';
import { CheckCircle2, Lock, RotateCcw, ShieldAlert, UserPlus, X } from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { Button } from '../components/shared/Button';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import { ROLE_DEFINITIONS } from '../core/auth';
import { AppStructuredError, createCorrelationId } from '../core/errors';
import { formatKolkataDateTime, indianMobile } from '../modules/sharedPolicies';
import {
  clearPendingBookingIntent,
  loadPendingBookingIntent,
  PendingBookingIntent,
  ScreenRegistryEntry,
} from '../modules/screenRegistry';
import { RoleDefinition, UserRole } from '../types/domain';

interface LoginScreenProps {
  route: ScreenRegistryEntry;
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
}

export function LoginScreen({
  route,
  activeRole,
  onSelectRole,
  onNavigate,
}: LoginScreenProps) {
  const [pendingBooking, setPendingBooking] = useState<PendingBookingIntent | null>(() =>
    loadPendingBookingIntent()
  );
  const [isRegistrationOpen, setIsRegistrationOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regError, setRegError] = useState<string | null>(null);
  const [gatewayError, setGatewayError] = useState<AppStructuredError | null>(null);
  const [verifiedAuthSuccess, setVerifiedAuthSuccess] = useState<string | null>(null);

  useEffect(() => {
    setPendingBooking(loadPendingBookingIntent());
  }, []);

  const dialogRef = useDialog(isRegistrationOpen, () => setIsRegistrationOpen(false));
  const [busy, setBusy] = useState(false);
  const handleGoogleLoginAttempt = async () => {
    setGatewayError(null);
    setVerifiedAuthSuccess(null);
    setAuthNotice(null);
    if (busy) return;
    setBusy(true);
    const res = await apiClient.requestWithTimeout('/api/v1/auth/google/start', {
      method: 'POST',
      idempotencyKey: createCorrelationId('auth_g'),
    });
    setBusy(false);
    if (!res.ok) {
      setGatewayError(res.error);
    } else {
      setAuthNotice('Sign-in request started. Identity is not verified until the authentication callback completes.');
    }
  };

  const handleRegistrationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGatewayError(null);
    setVerifiedAuthSuccess(null);
    const digits = indianMobile(regPhone);
    if (regName.trim().length < 2 || !digits) {
      setRegError('Enter full name (2+ chars) and a 10-digit Indian mobile number.');
      return;
    }
    setRegError(null);
    if (busy) return;
    setBusy(true);
    const res = await apiClient.requestWithTimeout('/api/v1/auth/register', {
      method: 'POST',
      idempotencyKey: createCorrelationId('auth_reg'),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: regName.trim(), phone: digits }),
    });
    setIsRegistrationOpen(false);
    setBusy(false);
    if (!res.ok) {
      setGatewayError(res.error);
      setAuthNotice(
        `Registration inputs validated locally; account persistence failed closed. ${res.error.safeMessage} Your booking selection stays preserved.`
      );
      return;
    }
    setVerifiedAuthSuccess(
      'Registration request received. Complete identity verification before signing in.'
    );
  };

  const handleRestoreBooking = () => {
    if (!pendingBooking) return;
    onNavigate(pendingBooking.returnPath);
  };

  return (
    <div className="max-w-[1000px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div>
        <p className="text-xs font-semibold text-[#7A5912]">
          Session Security · Max 2 Active Devices · 30-Day Inactivity Timeout
        </p>
        <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
          {route.title}
        </h1>
      </div>

      <ScreenStateShell
        route={route}
        activeRole={activeRole}
        onNavigate={onNavigate}
        onSelectRole={onSelectRole}
        liveError={gatewayError}
        onRetry={() => setGatewayError(null)}
        successNotice={verifiedAuthSuccess}
        infoNotice={authNotice}
      >
        {pendingBooking && (
          <div className="rounded-xl border border-[#C99A38] bg-[#FFFDF7] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 text-xs">
              <div className="font-bold text-[#082447]">
                Saved Booking Preserved Across Authentication
              </div>
              <div className="text-[#334E68] font-mono [overflow-wrap:anywhere]">
                {pendingBooking.itemId} · {pendingBooking.branchId} · {pendingBooking.practitionerId} ·{' '}
                {formatKolkataDateTime(pendingBooking.slotUtcIso)}
              </div>
              <div className="text-[#334E68]">
                Profile: {pendingBooking.familyMemberLabel}
                {pendingBooking.rebookingConsent ? ' · 30d recall consent checked' : ''}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="gold" onClick={handleRestoreBooking}>
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Restore Booking ({pendingBooking.returnPath})</span>
              </Button>
              <Button
                variant="outline"
                disabled={pendingBooking.reconciliationRequired}
                onClick={() => {
                  clearPendingBookingIntent();
                  setPendingBooking(null);
                }}
              >
                Discard
              </Button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-[#082447]">Patient &amp; Staff Sign In</h2>
              <p className="text-xs text-[#334E68]">
                Google authentication plus OTP login placeholder (OTP remains development-labelled until final integration).
              </p>
            </div>

            <div className="space-y-3">
              <Button variant="primary" className="w-full" disabled={busy} onClick={handleGoogleLoginAttempt}>
                <Lock className="w-4 h-4" aria-hidden="true" />
                <span>Continue with Google (Identity Gateway)</span>
              </Button>

              <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#082447]">
                    Mobile OTP Sign In
                  </span>
                  <StatusChip
                    tone="warning"
                    label="OTP Development Label — Disabled Until Final Integration"
                  />
                </div>
                <p className="text-xs text-[#4A5D75] leading-relaxed">
                  SMS/WhatsApp OTP provider is intentionally disabled until final Brevo integration &amp; template verification.
                </p>
                <Button
                  variant="outline"
                  className="w-full"
                  disabled
                  title="OTP verification disabled until final provider integration"
                >
                  Request OTP (Unavailable Until Final Integration)
                </Button>
              </div>

              <Button
                variant="gold"
                className="w-full"
                onClick={() => setIsRegistrationOpen(true)}
              >
                <UserPlus className="w-4 h-4" aria-hidden="true" />
                <span>First-Time Patient Registration Overlay</span>
              </Button>
            </div>

          </section>

          <section className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-4">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-[#082447]">
                Prototype Role &amp; Portal Boundary Switcher
              </h2>
              <p className="text-xs text-[#334E68]">
                Preview protected route boundaries across the five primary roles. Production role claims come strictly from verified server JWT/session cookies.
              </p>
            </div>

            <div className="space-y-2">
              {ROLE_DEFINITIONS.map((roleDef) => {
                const isSelected = roleDef.role === activeRole.role;
                const destination =
                  roleDef.role === UserRole.PATIENT
                    ? '/patient'
                    : roleDef.role === UserRole.STAFF
                      ? '/staff/bookings'
                      : roleDef.role === UserRole.DOCTOR
                        ? '/doctor'
                        : roleDef.role === UserRole.ADMIN
                          ? '/admin'
                          : '/admin/settings';

                return (
                  <div
                    key={roleDef.role}
                    className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'border-[#082447] bg-[#F3EFE4]'
                        : 'border-[#E2DDD0] bg-[#F9F7F1]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#082447]">
                        {roleDef.label}
                      </div>
                      <div className="text-[11px] text-[#4A5D75] truncate">
                        {roleDef.scopeType}
                      </div>
                    </div>
                    <Button
                      variant={isSelected ? 'primary' : 'outline'}
                      onClick={() => {
                        onSelectRole(roleDef.role);
                        if (roleDef.role === UserRole.PATIENT && pendingBooking) {
                          onNavigate(pendingBooking.returnPath);
                        } else {
                          onNavigate(destination);
                        }
                      }}
                      className="min-h-[36px] px-3 py-1 text-xs shrink-0"
                    >
                      {roleDef.role === UserRole.PATIENT && pendingBooking ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Resume Booking</span>
                        </>
                      ) : isSelected ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Open Portal</span>
                        </>
                      ) : (
                        <span>Preview</span>
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </ScreenStateShell>

      {isRegistrationOpen && (
        <div
          ref={dialogRef} role="dialog"
          aria-modal="true"
          aria-labelledby="registration-overlay-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#082447]/65 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E2DDD0] bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#7A5912]">
                  New Patient Onboarding
                </p>
                <h2
                  id="registration-overlay-title"
                  className="text-lg font-bold text-[#082447]"
                >
                  Complete Patient Registration
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close registration overlay"
                onClick={() => setIsRegistrationOpen(false)}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[#E2DDD0] text-[#082447] hover:bg-[#F3EFE4]"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleRegistrationSubmit} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="reg-fullname"
                  className="block text-xs font-semibold text-[#082447] mb-1"
                >
                  Full Name
                </label>
                <input
                  id="reg-fullname"
                  type="text"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Patient full name"
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-phone"
                  className="block text-xs font-semibold text-[#082447] mb-1"
                >
                  10-Digit Mobile Number
                </label>
                <input
                  id="reg-phone"
                  type="tel"
                  value={regPhone}
                  onChange={(e) => setRegPhone(e.target.value)}
                  placeholder="10-digit Indian mobile"
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                />
              </div>

              {regError && (
                <div className="text-xs text-[#7F1D1D] font-medium">{regError}</div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsRegistrationOpen(false)}
                >
                  Cancel
                </Button>
                <Button disabled={busy} type="submit" variant="primary">
                  Validate Registration
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
