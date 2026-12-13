import { useEffect, useState } from 'react';
import { z } from 'zod';
import { ReportDownload } from './Clinical';
import { Boundary, btn, card, dateLabel, field, id, instant, text, useRead, useAction } from './shared';

export const familySchema = z.object({
  links: z.array(z.object({ id, patient: id.nullable(), name: text, expires: instant })),
  visits: z.array(
    z.object({
      id,
      patient: id,
      start: instant,
      status: text,
      token: text.nullable(),
      state: text.nullable(),
      reports: z.array(id),
    }),
  ),
});
const pass = z.object({
  image: text.regex(/^[A-Za-z0-9+/=]+$/),
  payload: text.length(134),
  expires: z.int(),
});
export function Pass({ branch, visit }: { branch: string; visit: string }) {
  const action = useAction(),
    [data, set] = useState<z.infer<typeof pass>>();
  useEffect(() => {
    if (!data) return;
    const timeout = setTimeout(() => set(undefined), Math.max(0, data.expires * 1000 - Date.now()));
    return () => clearTimeout(timeout);
  }, [data]);
  return (
    <div className="space-y-2">
      {action.notice}
      {data ? (
        <>
          <img width="260" height="260" alt="Check-in QR" src={'data:image/png;base64,' + data.image} />
          <p>Show only at this branch. Expires {dateLabel(new Date(data.expires * 1000).toISOString())}.</p>
          <details>
            <summary>Scanner text</summary>
            <code>{data.payload}</code>
          </details>
          <button className="underline" onClick={() => set(undefined)}>
            Hide code
          </button>
        </>
      ) : (
        <button
          className={btn}
          disabled={action.busy}
          onClick={() =>
            action.execute('', `/branches/${branch}/pass/${visit}`, undefined, pass, (x) => {
              set(x);
              return '';
            })
          }
        >
          Show check-in QR
        </button>
      )}
    </div>
  );
}
export function Scanner({ branch, refresh }: { branch: string; refresh: () => void }) {
  const action = useAction(refresh);
  return (
    <form
      className={card}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        void action.execute(
          'Verify this pass and check in now?',
          `/branches/${branch}/queue/scan`,
          { payload: new FormData(form).get('payload') },
          z.object({ token: text, status: z.literal('CHECKED_IN') }),
          (x) => {
            form.reset();
            return `Checked in · ${x.token}`;
          },
        );
      }}
    >
      <label>
        Scan a booking QR
        <input
          className={field}
          required
          name="payload"
          autoComplete="off"
          placeholder="USB scanner or paste scanner text"
          pattern="[A-Za-z0-9_\-]{134}"
        />
      </label>
      <button disabled={action.busy} className={btn}>
        Verify & check in
      </button>
      {action.notice}
    </form>
  );
}
const indiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
export function Family({ branch }: { branch: string }) {
  const [open, toggle] = useState(false);
  return (
    <section className={card}>
      <button className="font-semibold underline" aria-expanded={open} onClick={() => toggle(!open)}>
        Family access & dependent visits
      </button>
      {open && <Care branch={branch} />}
    </section>
  );
}
function Care({ branch }: { branch: string }) {
  const url = `/branches/${branch}/family`,
    list = useRead(url, familySchema, true),
    action = useAction(list.refresh);
  return (
    <>
      {action.notice}
      <Boundary load={list}>
        <p>
          To manage another patient’s care, give them your pairing code privately. They must approve it in
          their own portal.
        </p>
        <button
          className={btn}
          disabled={action.busy}
          onClick={() =>
            action.execute(
              'Create a private pairing code?',
              url + '/invite',
              {},
              z.object({ id, code: text }),
              (x) => `Pairing code · ${x.code} · valid for 10 minutes`,
            )
          }
        >
          Create pairing code
        </button>
        <form
          className={card}
          onSubmit={(e) => {
            e.preventDefault();
            void action.execute(
              'Allow this guardian to book, check in and read your released reports at this branch for 90 days?',
              url + '/grant',
              { code: new FormData(e.currentTarget).get('code'), consent: 'BOOK_CHECKIN_REPORTS_90_DAYS' },
              z.object({ id }),
              () => 'Access granted.',
            );
          }}
        >
          <label>
            Guardian’s pairing code
            <input name="code" autoComplete="off" required pattern="[a-f0-9]{32}" className={field} />
          </label>
          <p>
            Only use a code from someone you trust. This grants 90 days of bookings, check-in and released
            report access at this branch.
          </p>
          <button disabled={action.busy} className={btn}>
            Grant guardian access
          </button>
        </form>
        {!list.data?.links.length && <p>No active links.</p>}
        {list.data?.links.map((l) => (
          <section className={card} key={l.id}>
            <h2>
              {l.patient ? 'Dependent' : 'Guardian'} · {l.name}
            </h2>
            <p>Until {dateLabel(l.expires)}</p>
            <button
              className="underline"
              disabled={action.busy}
              onClick={() =>
                action.execute(
                  'Revoke this access?',
                  url + '/revoke',
                  { id: l.id },
                  z.object({ id }),
                  () => 'Access revoked.',
                )
              }
            >
              Revoke access
            </button>
            {l.patient && (
              <>
                <p>Choose this patient at checkout when booking a consultation.</p>
                {!list.data?.visits.some((v) => v.patient === l.patient) && <p>No dependent visits.</p>}
                {list.data?.visits
                  .filter((v) => v.patient === l.patient)
                  .map((v) => (
                    <div className={card} key={v.id}>
                      <p>
                        {dateLabel(v.start)} · {v.status} {v.token} {v.state}
                      </p>
                      {v.status === 'CONFIRMED' &&
                        indiaDay.format(new Date(v.start)) === indiaDay.format(new Date()) && (
                          <Pass branch={branch} visit={v.id} />
                        )}
                      {v.reports.map((r) => (
                        <ReportDownload key={r} report={r} />
                      ))}
                    </div>
                  ))}
              </>
            )}
          </section>
        ))}
      </Boundary>
    </>
  );
}
