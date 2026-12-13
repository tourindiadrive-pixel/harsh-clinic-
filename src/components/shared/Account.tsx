import { useState } from 'react';
import { z } from 'zod';
import { authRequest } from '../../core/session';
import { BranchId } from '../../types/domain';
import { SessionRef, Boundary, useRead, useAction, field, btn, card } from '../../screens/workspace/shared';

export function SandboxAccess({ check }: { check: () => void }) {
  const [trial, set] = useState(''),
    [error, fail] = useState(''),
    [busy, lock] = useState(false),
    [register, create] = useState(true);
  return (
    <form
      className={card}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const data = Object.fromEntries(new FormData(e.currentTarget));
        lock(true);
        fail('');
        try {
          const response = await authRequest(
            !trial ? 'otp/start' : register ? 'register' : 'otp/verify',
            trial ? { ...data, challenge: trial } : data,
          );
          if (response.status === 429) {
            fail('Too many requests. Wait before trying again.');
            return;
          }
          if (!response.ok) throw Error();
          const body = await response.json();
          if (!trial)
            set(z.object({ challenge: z.uuid(), mode: z.literal('sandbox') }).parse(body).challenge);
          else {
            z.object({ status: z.literal('VERIFIED') }).parse(body);
            check();
          }
        } catch {
          fail('Not verified. Check your code, or request a fresh challenge after the cooldown.');
        } finally {
          lock(false);
        }
      }}
    >
      <h2 className="font-bold">Sandbox patient access</h2>
      <p>For test accounts only. No messages are sent.</p>
      {!trial ? (
        <>
          <label>
            Access
            <select className={field} onChange={(e) => create(e.target.value === 'new')}>
              <option value="new">Register</option>
              <option value="existing">Sign in</option>
            </select>
          </label>
          <label>
            Branch
            <select className={field} name="branchId">
              {Object.values(BranchId).map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
          <label>
            Test number · 000 plus seven digits
            <input required name="phone" className={field} inputMode="numeric" pattern="000[0-9]{7}" />
          </label>
        </>
      ) : (
        <>
          {register && (
            <label>
              Display name
              <input required minLength={2} maxLength={100} className={field} name="name" />
            </label>
          )}
          <label>
            Sandbox code · 246810
            <input required className={field} name="code" inputMode="numeric" pattern="[0-9]{6}" />
          </label>
          <p>Valid for five minutes. Five failed attempts lock the challenge.</p>
          <button
            type="button"
            className="underline"
            disabled={busy}
            onClick={() => {
              set('');
              create(true);
              fail('');
            }}
          >
            Start over
          </button>
        </>
      )}
      <button className={btn} disabled={busy}>
        {busy
          ? 'Checking…'
          : trial
            ? register
              ? 'Verify and register'
              : 'Verify and sign in'
            : 'Request test code'}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

const schema = z.object({ name: z.string(), sessions: z.int().positive() });
function Profile() {
  const profile = useRead('/auth/profile', schema),
    action = useAction(profile.refresh);
  return (
    <div className={card}>
      {action.notice}
      <Boundary load={profile}>
        <p>{profile.data?.sessions} active session(s)</p>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void action.execute(
              'Change your account display name?',
              '/auth/profile',
              { name: new FormData(e.currentTarget).get('name') },
              schema,
              () => 'Profile saved.',
            );
          }}
        >
          <label>
            Account display name
            <input
              className={field}
              defaultValue={profile.data?.name}
              name="name"
              required
              minLength={2}
              maxLength={100}
            />
          </label>
          <button className={btn} disabled={action.busy}>
            Save profile
          </button>
        </form>
        <button
          className={btn}
          disabled={action.busy}
          onClick={() =>
            action.execute(
              'Sign out all other devices?',
              '/auth/profile',
              { forget: true },
              schema,
              () => 'Other sessions revoked.',
            )
          }
        >
          Sign out other devices
        </button>
      </Boundary>
    </div>
  );
}
export function Account({ session }: { session: string }) {
  const [open, toggle] = useState(false);
  return (
    <>
      <button className="underline" onClick={() => toggle(!open)}>
        Profile & devices
      </button>
      {open && (
        <SessionRef.Provider value={session}>
          <Profile key={session} />
        </SessionRef.Provider>
      )}
    </>
  );
}
