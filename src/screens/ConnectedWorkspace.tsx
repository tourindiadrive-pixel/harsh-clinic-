import {Campaign} from './workspace/Business';
import { useEffect, useState } from 'react';
import { Display, Queue, Visits } from './workspace/Visits';
import { Doctor, Laboratory } from './workspace/Clinical';
import { Crm, Team } from './workspace/Office';
import { Invoices, Pos } from './workspace/Finance';
import { btn, SessionRef, type Scope } from './workspace/shared';

function Route(props: Scope) {
  switch (props.path) {
    case '/admin/pos':
      return <Pos {...props} />;
    case '/admin/invoices':
      return <Invoices {...props} />;
    case '/admin/campaigns':
      return <Campaign {...props}/>;
    case '/admin/crm':
      return <Crm {...props} />;
    case '/admin':
    case '/admin/staff':
    case '/admin/reports':
      return <Team {...props} />;
    case '/staff/queue':
      return <Queue {...props} />;
    case '/display/queue':
      return <Display {...props} />;
    case '/doctor':
      return <Doctor {...props} />;
    case '/lab':
    case '/patient/reports':
      return <Laboratory {...props} />;
    case '/staff/bookings':
    case '/patient':
      return <Visits {...props} />;
    default:
      return props.path.startsWith('/patient/bookings/') ? (
        <Visits {...props} />
      ) : (
        <p>Unavailable in connected mode. No preview records or provider actions are enabled.</p>
      );
  }
}
export default function ConnectedWorkspace(props: Scope & { session: string }) {
  const [offline, set] = useState(!navigator.onLine);
  useEffect(() => {
    const stop = () => set(true);
    window.addEventListener('offline', stop);
    return () => window.removeEventListener('offline', stop);
  }, []);
  return (
    <section className="mx-auto max-w-4xl space-y-5 text-sm leading-relaxed text-[#10385a] [overflow-wrap:anywhere] [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:text-lg [&_h2]:font-semibold [&_button]:cursor-pointer [&_label]:block">
      <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
        {props.branch} · India time
      </p>
      {offline ? (
        <div role="alert">
          Offline. Reconnect and verify your records before retrying.{' '}
          <button className={btn} onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      ) : (
        <SessionRef.Provider value={props.session}>
          <Route {...props} />
        </SessionRef.Provider>
      )}
    </section>
  );
}
