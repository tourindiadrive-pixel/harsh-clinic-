import { Account, SandboxAccess } from './Account';
import { useEffect, useState } from 'react';
import { authRequest, googleRedirect, type Session } from '../../core/session';
import { loadPendingBookingIntent } from '../../modules/screenRegistry';
import { UserRole } from '../../types/domain';
import { Button } from './Button';

const destinations: Record<UserRole, string> = {
  PATIENT: '/patient',
  STAFF: '/staff/bookings',
  DOCTOR: '/doctor',
  ADMIN: '/admin',
  SUPER_ADMIN: '/admin',
};
export function SessionPanel({
  user,
  onNavigate,
  onLogout,
  onCheck,
}: {
  user?: Session;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  onCheck: () => void;
}) {
  const [otp, enable] = useState(false);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  useEffect(() => {
    if (user) return;
    authRequest('providers')
      .then(async (response) => {
        if (!response.ok) throw Error();
        const options = await response.json();
        setAvailable(options.google === true);
        enable(options.otp === true);
      })
      .catch(() => setIssue('Sign-in options could not be loaded.'));
  }, [user]);
  const begin = async () => {
    setBusy(true);
    setIssue('');
    try {
      const response = await authRequest(user ? 'session/refresh' : 'google/start');
      if (user) {
        if (!response.ok || (await response.json()).status !== 'ROTATED')
          setIssue('Renewal not confirmed. Checking your session.');
        onCheck();
      } else {
        const target = response.ok && googleRedirect(await response.json());
        if (!target) throw Error();
        window.location.assign(target);
      }
    } catch {
      setIssue('Sign-in service unavailable. Please try again.');
      if (user) onCheck();
    } finally {
      setBusy(false);
    }
  };
  const role = user?.memberships[0].role;
  return (
    <section className="mx-auto max-w-md my-12 p-6 rounded-xl bg-white border border-[#D8D0BE] space-y-4">
      <h1 className="text-xl font-bold">{role ? 'Your session' : 'Sign in to your account'}</h1>
      {user && role ? (
        <>
          <p className="text-sm">
            Signed in as {role}. Session expires {new Date(user.expiresAt).toLocaleString()}.
          </p>
          <Account session={user.sessionRef ?? ''} />
          <Button onClick={() => onNavigate(destinations[role])}>Open portal</Button>
          {Array.from(new Set(user.memberships.map((m) => m.role)))
            .slice(1)
            .map((other) => (
              <Button key={other} onClick={() => onNavigate(destinations[other])}>
                Open {other} portal
              </Button>
            ))}
          {user.memberships.some((m) => m.role === UserRole.PATIENT) && loadPendingBookingIntent() && (
            <Button onClick={() => onNavigate('/checkout')}>Resume booking</Button>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={begin}>
              Renew session
            </Button>
            <Button variant="outline" disabled={busy} onClick={onLogout}>
              Sign out
            </Button>
          </div>
        </>
      ) : (
        <>
          <Button disabled={!available || busy} onClick={begin}>
            Continue with Google
          </Button>
          {otp ? (
            <SandboxAccess check={onCheck} />
          ) : (
            <p className="text-sm">
              {!available && 'Google sign-in is unavailable. '}OTP and new registration are not enabled.
              Contact the clinic for access.
            </p>
          )}
        </>
      )}
      {issue && <p role="alert">{issue}</p>}
    </section>
  );
}
