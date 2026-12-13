import { createContext, useContext, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { apiClient } from '../../api/apiClient';
import { CLIENT_RUNTIME_CONFIG } from '../../core/config';
import type { BranchId, UserRole } from '../../types/domain';

export const SessionRef = createContext('');
export type Scope = { branch: BranchId; role: UserRole; path: string; navigate: (path: string) => void };
export const id = z.uuid(),
  text = z.string(),
  amount = z.int().nonnegative(),
  instant = z.iso.datetime({ offset: true });
export const dateLabel = (value: string) =>
  new Date(value).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
export const money = (value: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value / 100);
export const card = 'rounded-xl border border-[#d8dfdd] bg-white p-4 space-y-3 shadow-sm';
export const btn =
  'rounded-lg bg-[#10385a] px-4 py-2 text-sm font-semibold text-white hover:bg-[#185b72] disabled:opacity-50 disabled:cursor-not-allowed';
export const field = 'block w-full min-w-0 rounded-lg border border-slate-300 bg-white text-sm p-2 mt-1';
export const line = 'flex flex-wrap items-center gap-3';

// Display only fixed application messages, never a browser/network exception
// (which may contain a private document URL or other request details).
export class WorkspaceError extends Error {}

async function request<T>(
  session: string,
  path: string,
  schema: z.ZodType<T>,
  payload?: string,
  key?: string,
) {
  const base = CLIENT_RUNTIME_CONFIG.fastApiBaseUrl;
  if (!session || !base || new URL(base, location.origin).origin !== location.origin || !navigator.onLine)
    throw new WorkspaceError('Offline or unavailable. No action confirmed.');
  const result = await apiClient.requestWithTimeout('/api/v1' + path, {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'X-Workspace-Session': session, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
    ...(payload ? { method: 'POST', body: payload, idempotencyKey: key } : {}),
  });
  if (!result.ok) throw new WorkspaceError(result.error.safeMessage);
  const parsed = schema.safeParse(result.data);
  if (!parsed.success) throw new WorkspaceError('Unverified response. Refresh and check the record before retrying.');
  return parsed.data;
}

export function useRead<T>(path: string, schema: z.ZodType<T>, poll = false) {
  const session = useContext(SessionRef);
  const [state, set] = useState<{ path: string; session?: string; data?: T; error?: string }>({ path: '' });
  const [version, change] = useState(0);
  const refresh = useCallback(() => {
    set({ path: '' });
    change((n) => n + 1);
  }, []);
  const validator = useRef(schema);
  validator.current = schema;
  useEffect(() => {
    let active = true,
      reading = false,
      queued = false,
      timer = 0,
      retry = 0,
      failures = 0;
    let stream: EventSource | undefined;
    async function read() {
      if (!active || !path || document.hidden) return;
      if (reading) {
        queued = true;
        return;
      }
      clearTimeout(timer);
      reading = true;
      try {
        const data = await request(session, path, validator.current);
        if (active && !queued) set({ path, session, data });
      } catch (e) {
        if (active && !queued) set({ path, session, error: message(e) });
      } finally {
        reading = false;
        if (active && queued) {
          queued = false;
          void read();
        } else if (active && poll) timer = window.setTimeout(read, 15000);
      }
    }
    const base = CLIENT_RUNTIME_CONFIG.fastApiBaseUrl;
    function connect() {
      if (
        !active ||
        document.hidden ||
        !base ||
        !poll ||
        !path.match(/\/workspace\/(queue|display)$/) ||
        !window.EventSource ||
        new URL(base, location.origin).origin !== location.origin
      )
        return;
      const source = new EventSource(base + '/api/v1' + path.replace(/workspace\/[^/]+$/, 'queue/stream'));
      stream = source;
      const invalidate = () => {
        if (source === stream) {
          failures = 0;
          void read();
        }
      };
      source.addEventListener('resync', invalidate);
      source.addEventListener('queue', invalidate);
      source.onerror = () => {
        source.close();
        if (!active || source !== stream) return;
        stream = undefined;
        void read();
        retry = window.setTimeout(connect, Math.min(30000, 2000 * 2 ** failures++));
      };
    }
    function stop() {
      clearTimeout(retry);
      clearTimeout(timer);
      stream?.close();
      stream = undefined;
    }
    const visible = () => {
      if (document.hidden) stop();
      else refresh();
    };
    void read();
    connect();
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      stop();
      document.removeEventListener('visibilitychange', visible);
    };
  }, [path, version, poll, refresh, session]);
  return {
    data: state.path === path && state.session === session ? state.data : undefined,
    error: state.path === path && state.session === session ? state.error : undefined,
    refresh,
  };
}
const message = (e: unknown) =>
  e instanceof WorkspaceError ? e.message : 'Unable to verify. Refresh before retrying.';
export function useRows<T>(branch: string, area: string, schema: z.ZodType<T>, poll = false) {
  return useRead(
    `/branches/${branch}/workspace/${area}`,
    z.object({
      branch: z.literal(branch),
      area: z.literal(area),
      items: z.array(schema),
      cashier: z.boolean().optional(),
      corporate: z.boolean().optional(),
      clinical: z.boolean(),
      reminders: z.boolean(),
      refunds: z.boolean(),
    }),
    poll,
  );
}
export function Boundary({
  load,
  children,
}: {
  load: { error?: string; data?: unknown; refresh: () => void };
  children: ReactNode;
}) {
  return load.error ? (
    <div className={card} role="alert">
      {load.error}{' '}
      <button className={btn} onClick={load.refresh}>
        Retry
      </button>
    </div>
  ) : load.data === undefined ? (
    <p role="status">Checking records…</p>
  ) : (
    <>{children}</>
  );
}
export function useAction(refresh?: () => void) {
  const session = useContext(SessionRef);
  const [state, set] = useState({ busy: false, error: '', notice: '' });
  const lock = useRef(false),
    keys = useRef(new Map<string, string>());
  async function execute<T>(
    label: string,
    path: string,
    body: object | undefined,
    schema: z.ZodType<T>,
    receipt: (data: T) => string | Promise<string>,
  ) {
    if (lock.current) return;
    if (!navigator.onLine) {
      set({ busy: false, error: 'Offline. Reconnect and verify the record before retrying.', notice: '' });
      return;
    }
    if (body && !window.confirm(label)) return;
    lock.current = true;
    set({ busy: true, error: '', notice: '' });
    try {
      const payload = body ? JSON.stringify(body) : undefined;
      const token = path + payload;
      const key = keys.current.get(token) ?? crypto.randomUUID();
      if (body) keys.current.set(token, key);
      const data = await request(session, path, schema, payload, key);
      set({ busy: false, error: '', notice: await receipt(data) });
      keys.current.delete(token);
      if (body) refresh?.();
    } catch (e) {
      set({ busy: false, error: message(e), notice: '' });
    } finally {
      lock.current = false;
    }
  }
  const notice = state.busy ? (
    <p role="status">Checking with the server…</p>
  ) : state.error ? (
    <p role="alert" className="text-red-800">
      {state.error}
    </p>
  ) : state.notice ? (
    <p role="status" className="rounded-lg bg-teal-50 p-3 font-semibold text-teal-900">
      {state.notice}
    </p>
  ) : null;
  return { execute, busy: state.busy, notice };
}
export type Action = ReturnType<typeof useAction>;
