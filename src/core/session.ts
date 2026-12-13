import { z } from 'zod';
import { BranchId, UserRole } from '../types/domain';
import { CLIENT_RUNTIME_CONFIG as config } from './config';

// A missing production API is not permission to enter the role simulator.
export const connected =
  config.backendConfigured ||
  config.appEnv !== 'development' ||
  Boolean(import.meta.env?.VITE_FASTAPI_BASE_URL) ||
  (import.meta.env?.PROD && import.meta.env.MODE !== 'test');
export const sessionSchema = z.object({
  memberships: z.array(z.object({ role: z.enum(UserRole), public_slug: z.enum(BranchId) })).nonempty(),
  sessionRef: z.string().regex(/^[a-f0-9]{24}$/).optional(),
  expiresAt: z.iso.datetime({ offset: true }),
});
export type Session = z.infer<typeof sessionSchema>;

export function googleRedirect(data: unknown) {
  const parsed = z.object({ authorizationUrl: z.string().url() }).safeParse(data);
  if (!parsed.success) return null;
  const url = new URL(parsed.data.authorizationUrl);
  if (
    url.origin !== 'https://accounts.google.com' ||
    url.pathname !== '/o/oauth2/v2/auth' ||
    url.username ||
    url.password
  )
    return null;
  return url.href;
}

// Session mutations are single-use: never automatically retry or store bearer material.
export async function authRequest(
  action: 'session' | 'providers' | 'google/start' | 'session/refresh' | 'logout' | 'otp/start' | 'otp/verify' | 'register',
  payload: object = {},
) {
  const base = config.fastApiBaseUrl;
  if (!base || new URL(base, location.origin).origin !== location.origin)
    throw Error('Same-origin identity API required');
  const post = action !== 'session' && action !== 'providers';
  return fetch(`${base}/api/v1/auth/${action}`, {
    method: post ? 'POST' : 'GET',
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(11000),
    ...(post
      ? {
          headers: { 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      : {}),
  });
}
