import { Family, Pass, Scanner } from './Family';
import { useState } from 'react';
import { z } from 'zod';
import {
  type Scope,
  type Action,
  Boundary,
  id,
  instant,
  text,
  amount,
  money,
  dateLabel,
  card,
  line,
  field,
  btn,
  useAction,
  useRows,
} from './shared';
import { Choice } from './Clinical';

const when = z.object({ id, start: instant, practitioner: text });
const visit = when.extend({
  status: text,
  paid: amount,
  late: z.boolean(),
  today: z.boolean(),
  cancel: z.boolean(),
  token: text.nullable(),
  ahead: amount.nullable(),
  queue: text.nullable(),
  deadline: instant.nullable(),
  reviewed: z.boolean(),
  refunds: z.array(z.object({ status: text, paise: amount })),
  options: z.array(when),
});
const receipt = z.object({
  status: z.enum([
    'INITIATED',
    'AWAITING_PAYOUT_DETAILS',
    'PENDING_PATIENT_CHOICE',
    'ZERO_AUTOMATIC_REFUND',
    'FREE_RESCHEDULED',
  ]),
  amountPaise: amount,
});
function Recovery({
  v,
  action,
  patient,
  admin,
}: {
  v: z.infer<typeof visit>;
  action: Action;
  patient: boolean;
  admin: boolean;
}) {
  const base = `/appointments/${v.id}`;
  function decide(label: string, path: string, payload: object) {
    return action.execute(
      `${label} for visit ${v.id.slice(0, 8)} on ${dateLabel(v.start)}? This does not confirm a payout.`,
      path,
      { ...payload, intentConfirmed: true },
      receipt,
      (r) =>
        `Decision: ${r.status} · ${money(r.amountPaise)}. Check the current status before any further action.`,
    );
  }
  if (v.status !== 'CONFIRMED' || v.queue || v.refunds.length || !v.paid) return null;
  if (!v.deadline && Date.parse(v.start) <= Date.now()) return null;
  if (v.deadline)
    return (
      <div className={card}>
        <p>Practitioner unavailable · Patient decision due by {dateLabel(v.deadline)}.</p>
        {patient && (
          <>
            <button
              disabled={action.busy}
              className={btn}
              onClick={() =>
                decide(`Request full refund ${money(v.paid)}`, '/payments/refunds', {
                  appointmentId: v.id,
                  action: 'FULL_REFUND',
                  amountPaise: v.paid,
                })
              }
            >
              Request full refund
            </button>
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                const slot = v.options.find((x) => x.id === new FormData(e.currentTarget).get('slot'));
                if (slot)
                  void decide(
                    `Move to ${dateLabel(slot.start)} with ${slot.practitioner}`,
                    base + '/reschedule',
                    { targetSlotId: slot.id },
                  );
              }}
            >
              <label>
                Replacement window
                <select className={field} name="slot" required>
                  <option value="">Select a new time</option>
                  {v.options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {dateLabel(o.start)} · {o.practitioner}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className={btn}
                disabled={!v.options.length || action.busy || Date.parse(v.deadline) <= Date.now()}
              >
                Reschedule at no charge
              </button>
            </form>
          </>
        )}
      </div>
    );
  return (
    <div className="space-y-2">
      <p>{v.late ? 'Inside five hours: no automatic refund.' : `Cancellation quote: ${money(v.paid)}.`}</p>
      <div className={line}>
        {v.cancel && (
          <button
            className={btn}
            disabled={action.busy}
            onClick={() =>
              decide(
                v.late
                  ? 'Cancel with ZERO automatic refund'
                  : `Cancel with ${money(v.paid)} refund requested`,
                base + '/cancel',
                { amountPaise: v.late ? 0 : v.paid, acceptZeroRefund: v.late },
              )
            }
          >
            Cancel visit
          </button>
        )}
        {!patient && (
          <button
            className={btn}
            disabled={action.busy}
            onClick={() =>
              decide(
                'Mark practitioner unavailable and open patient choice',
                '/staff/practitioners/unavailable',
                { appointmentId: v.id },
              )
            }
          >
            Practitioner unavailable
          </button>
        )}
        {admin && v.late && (
          <button
            className={btn}
            disabled={action.busy}
            onClick={() =>
              decide(`Approve late exception for ${money(v.paid)}`, '/payments/refunds', {
                appointmentId: v.id,
                action: 'LATE_EXCEPTION',
                amountPaise: v.paid,
                reason: 'APPROVED_EXCEPTION',
              })
            }
          >
            Approve late exception
          </button>
        )}
      </div>
      {admin && !v.late && v.paid > 1 && (
        <form
          className={line}
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(new FormData(e.currentTarget).get('paise'));
            void decide(`Cancel and request fee adjustment ${money(n)}`, '/payments/refunds', {
              appointmentId: v.id,
              action: 'PARTIAL',
              amountPaise: n,
              reason: 'FEE_ADJUSTMENT',
            });
          }}
        >
          <label>
            Adjustment in paise
            <input className={field} required type="number" min="1" max={v.paid - 1} name="paise" />
          </label>
          <button className={btn} disabled={action.busy}>
            Request partial refund
          </button>
        </form>
      )}
    </div>
  );
}
function Reminder({
  branch,
  visitId,
  action,
  queue,
}: {
  branch: string;
  visitId: string;
  action: Action;
  queue: boolean;
}) {
  return (
    <form
      className={line}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void action.execute(
          `Queue dry run for ${visitId.slice(0, 8)} via ${f.get('channel')}?`,
          '/notifications/send',
          {
            branchId: branch,
            appointmentId: visitId,
            channel: f.get('channel'),
            template: queue ? 'QUEUE_30' : 'REMINDER_60',
            intentConfirmed: true,
          },
          z.object({ mode: z.literal('dry-run'), status: z.literal('QUEUED') }),
          () => 'Dry run queued. No message sent.',
        );
      }}
    >
      <label>
        Reminder channel
        <select name="channel" className={field}>
          <option>EMAIL</option>
          <option>WHATSAPP</option>
          <option>SMS</option>
        </select>
      </label>
      <button className={btn} disabled={action.busy}>
        Queue {queue ? '30' : '60'} min dry run
      </button>
    </form>
  );
}
function Feedback({ visitId, action }: { visitId: string; action: Action }) {
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void action.execute(
          'Submit this review for the completed visit?',
          '/patient/feedback',
          {
            appointmentId: visitId,
            rating: Number(f.get('rating')),
            comment: f.get('comment'),
            consentPublicReview: f.has('consent'),
          },
          z.object({ status: z.literal('PENDING') }),
          () => 'Feedback received. Not published.',
        );
      }}
    >
      <label>
        Rating
        <select className={field} name="rating" required>
          <option value="">Choose rating</option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        Feedback · omit private details
        <textarea className={field} required minLength={5} maxLength={1000} name="comment" />
      </label>
      <label className="block">
        <input type="checkbox" name="consent" /> Allow public review after moderation
      </label>
      <button disabled={action.busy} className={btn}>
        Submit feedback
      </button>
    </form>
  );
}
export function Visits({ branch, path, role, navigate }: Scope) {
  const patient = path.startsWith('/patient'),
    detail = path.startsWith('/patient/bookings/') ? path.split('/').pop() : undefined;
  const list = useRows(branch, patient ? 'visits' : 'bookings', visit, patient && !detail),
    action = useAction(list.refresh);
  const [choice, set] = useState('');
  const rows = list.data?.items.filter((v) => !detail || v.id === detail) ?? [];
  return (
    <>
      <h1>{patient ? 'My visits' : 'Branch bookings'}</h1>
      {patient && !detail && <Family branch={branch}/> }
      <p>Showing up to 100 visits nearest to today.</p>
      <div className={line}>
        <button className={btn} disabled={action.busy} onClick={list.refresh}>
          Refresh visits
        </button>
        {role !== 'SUPER_ADMIN' && (
          <button className={btn} onClick={() => navigate(patient ? '/patient/reports' : '/staff/queue')}>
            {patient ? 'My reports' : 'Open desk queue'}
          </button>
        )}
      </div>
      {action.notice}
      <Boundary load={list}>
        {!rows.length && <p>{detail ? 'Booking unavailable.' : 'No visits in this branch.'}</p>}
        {rows.map((v) => (
          <article className={card} key={v.id}>
            <h2>
              {v.practitioner} · {dateLabel(v.start)}
            </h2>
            <p>
              {v.id.slice(0, 8)} · {v.status} · Paid {money(v.paid)}
            </p>
            {v.token && (
              <p>
                Token {v.token} · {v.queue} · {v.ahead} ahead
              </p>
            )}
            {patient && v.status==='CONFIRMED' && v.today && <Pass branch={branch} visit={v.id}/>}
            {v.refunds.map((r, i) => (
              <p key={i}>
                Refund status: {r.status} · {money(r.paise)}
              </p>
            ))}
            {patient && !detail ? (
              <button className={btn} onClick={() => navigate('/patient/bookings/' + v.id)}>
                Visit details
              </button>
            ) : (
              <>
                {list.data?.refunds ? (
                  <Recovery
                    v={v}
                    patient={patient}
                    admin={role === 'ADMIN' || role === 'SUPER_ADMIN'}
                    action={action}
                  />
                ) : (
                  <p>Recovery actions disabled.</p>
                )}
                {!patient &&
                  role !== 'SUPER_ADMIN' &&
                  v.today &&
                  !v.queue &&
                  !v.deadline &&
                  v.status === 'CONFIRMED' && (
                    <button
                      className={btn}
                      disabled={action.busy}
                      onClick={() =>
                        action.execute(
                          `Admit ${v.id.slice(0, 8)} to ${v.practitioner}'s queue?`,
                          `/branches/${branch}/queue/admit`,
                          { appointmentId: v.id },
                          z.object({ status: z.literal('WAITING') }),
                          () => 'Visit added to queue.',
                        )
                      }
                    >
                      Add to queue
                    </button>
                  )}
                {!patient && list.data?.reminders && v.status === 'CONFIRMED' && (
                  <Reminder action={action} branch={branch} visitId={v.id} queue={false} />
                )}
                {patient &&
                  v.status === 'COMPLETED' &&
                  (v.reviewed ? <p>Feedback recorded</p> : <Feedback visitId={v.id} action={action} />)}
                {patient && list.data?.clinical && ['COMPLETED', 'IN_CONSULT'].includes(v.status) && (
                  <button className={btn} onClick={() => set(v.id)}>
                    Review lab choice
                  </button>
                )}
                {choice === v.id && <Choice visit={v.id} />}
              </>
            )}
          </article>
        ))}
        {patient && list.data?.reminders && (
          <form
            className={card}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const optedIn = f.get('choice') === 'yes';
              void action.execute(
                `${optedIn ? 'Allow' : 'Stop'} ${f.get('channel')} ${f.get('purpose')} notifications?`,
                '/notifications/preferences',
                {
                  branchId: branch,
                  channel: f.get('channel'),
                  purpose: f.get('purpose'),
                  optedIn,
                  intentConfirmed: true,
                },
                z.object({ status: z.literal(optedIn ? 'OPTED_IN' : 'OPTED_OUT') }),
                (x) => x.status,
              );
            }}
          >
            <h2>Notification preferences · dry run</h2>
            <label>
              Channel
              <select name="channel" className={field}>
                <option>EMAIL</option>
                <option>WHATSAPP</option>
                <option>SMS</option>
              </select>
            </label>
            <label>
              Purpose
              <select name="purpose" className={field}>
                <option>APPOINTMENT</option>
                <option>RECALL</option>
                  <option>MARKETING</option>
              </select>
            </label>
            <label>
              Permission
              <select required className={field} name="choice">
                <option value="">Choose</option>
                <option value="no">Opt out</option>
                <option value="yes">Opt in</option>
              </select>
            </label>
            <button className={btn} disabled={action.busy}>
              Save preference
            </button>
          </form>
        )}
      </Boundary>
    </>
  );
}
const display = z.object({ token: text, practitioner: text, state: text });
const lane = display.extend({
  resource: id,
  visit: id,
  version: amount,
  ahead: amount,
  available: z.boolean(),
});
export function Queue({ branch }: Scope) {
  const list = useRows(branch, 'queue', lane, true),
    action = useAction(list.refresh);
  const [doctor, set] = useState('');
  const items = list.data?.items ?? [];
  const shown = items.filter((x) => !doctor || x.resource === doctor);
  return (
    <>
      <h1>Today’s queue</h1>
      <Scanner branch={branch} refresh={list.refresh}/>
      <p>Checked-in visits first · live updates with 15-second polling fallback</p>
      {action.notice}
      <Boundary load={list}>
        <label>
          Assigned practitioner
          <select className={field} value={doctor} onChange={(e) => set(e.target.value)}>
            <option value="">All practitioners</option>
            {Array.from(new Map(items.map((x) => [x.resource, x.practitioner]))).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {!shown.length && <p>No active tokens.</p>}
        {shown.map((v) => {
          const busy = items.some(
            (x) => x.resource === v.resource && ['CALLED', 'IN_CONSULT'].includes(x.state),
          );
          function change(toState: string, label: string) {
            const path =
              toState === 'CALLED'
                ? `/branches/${branch}/queue/call-next`
                : toState === 'CHECKED_IN'
                  ? `/appointments/${v.visit}/check-in`
                  : `/staff/queue/${v.visit}/transition`;
            return (
              <button
                className={btn}
                disabled={action.busy}
                onClick={() =>
                  action.execute(
                    `${label} · ${v.token} with ${v.practitioner}?`,
                    path,
                    {
                      fromState: v.state,
                      version: v.version,
                      ...(toState === 'CALLED'
                        ? { practitionerId: v.resource, appointmentId: v.visit }
                        : { toState }),
                    },
                    z.object({ state: z.literal(toState), version: z.literal(v.version + 1) }),
                    () => `${v.token} · ${toState}`,
                  )
                }
              >
                {label}
              </button>
            );
          }
          return (
            <article key={v.visit} className={card}>
              <h2>
                {v.token} · {v.practitioner}
              </h2>
              <p>
                {v.state} · {v.ahead} ahead
              </p>
              {!v.available ? (
                <p>Practitioner unavailable</p>
              ) : (
                <div className={line}>
                  {v.state === 'WAITING' && change('CHECKED_IN', 'Check in')}
                  {!busy && v.ahead === 0 && change('CALLED', 'Call Next')}
                  {v.state === 'CALLED' && change('IN_CONSULT', 'Start visit')}
                  {v.state === 'IN_CONSULT' && change('COMPLETED', 'Complete visit')}
                  {list.data?.reminders && ['WAITING', 'CHECKED_IN'].includes(v.state) && (
                    <Reminder branch={branch} visitId={v.visit} action={action} queue />
                  )}
                </div>
              )}
            </article>
          );
        })}
      </Boundary>
    </>
  );
}
export function Display({ branch, navigate }: Scope) {
  const list = useRows(branch, 'display', display, true);
  return (
    <>
      <h1>Today’s tokens</h1>
      <Boundary load={list}>
        {list.data?.items.map((v, i) => (
          <article key={i} className={card}>
            <h2>
              {v.token} · {v.practitioner}
            </h2>
            <p>{v.state}</p>
          </article>
        ))}
      </Boundary>
      <button className={btn} onClick={() => navigate('/staff/queue')}>
        Exit display
      </button>
    </>
  );
}
