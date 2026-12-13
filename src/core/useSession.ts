import { useCallback, useEffect, useRef, useState } from 'react';
import { authRequest, connected, sessionSchema, type Session } from './session';
import { clearPendingBookingIntent } from '../modules/screenRegistry';

export function useSession(path: string, required: boolean) {
  const [state, setState] = useState<{ path: string; user?: Session; failed?: boolean }>({ path: '' });
  const generation = useRef(0);
  const check = useCallback(async () => {
    const id = ++generation.current;
    try {
      const response = await authRequest('session');
      if (!response.ok && response.status !== 401 && response.status !== 403) throw Error();
      const user = response.ok ? sessionSchema.parse(await response.json()) : undefined;
      if (user && !user.sessionRef) throw Error();
      if (id === generation.current)
        setState({ path, user: user && Date.parse(user.expiresAt) > Date.now() ? user : undefined });
    } catch {
      if (id === generation.current) setState({ path, failed: true });
    }
  }, [path]);
  const logout = useCallback(async () => {
    ++generation.current;
    setState({ path: '' });
    try {
      const result = await authRequest('logout');
      if (!result.ok && result.status !== 401) throw Error();
      clearPendingBookingIntent();
      const channel = new BroadcastChannel('precure-auth');
      channel.postMessage('logout');
      channel.close();
      window.location.replace('/login');
    } catch {
      setState({ path, failed: true });
    }
  }, [path]);
  useEffect(() => {
    if (!connected) return;
    if (!required) {
      setState({ path: '' });
      return;
    }
    void check();
    const channel = new BroadcastChannel('precure-auth');
    const refresh = () => {
      if (!document.hidden) void check();
    };
    const denied = () => {
      ++generation.current;
      setState({ path });
    };
    channel.onmessage = () => {
      clearPendingBookingIntent();
      denied();
    };
    const interval = window.setInterval(refresh, 60000);
    window.addEventListener('precure:unauthorized', denied);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      ++generation.current;
      window.clearInterval(interval);
      channel.close();
      window.removeEventListener('precure:unauthorized', denied);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [path, required, check]);
  const user = state.path === path ? state.user : undefined;
  useEffect(() => {
    if (!user) return;
    const remaining = Date.parse(user.expiresAt) - Date.now();
    if (remaining > 2147483647) return;
    const timer = window.setTimeout(
      () => {
        setState({ path: '' });
        void check();
      },
      Math.max(0, remaining),
    );
    return () => window.clearTimeout(timer);
  }, [user, check]);
  return { user, loading: state.path !== path, failed: state.failed, check, logout };
}
