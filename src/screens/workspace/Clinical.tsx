import { CLIENT_RUNTIME_CONFIG } from '../../core/config';
import { SessionRef, WorkspaceError } from './shared';
import { useContext, useState } from 'react';
import { z } from 'zod';
import {
  type Scope,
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
  useRead,
  useRows,
} from './shared';

const panels = z.array(text);
const referral = z.object({
  appointmentId: id,
  encounterId: id,
  panelCodes: panels,
  totalPaise: amount,
  status: text,
});
const encounter = z.object({
  id,
  start: instant,
  status: text,
  practitioner: text,
  category: text,
  encounter: id.nullable(),
  panels: panels.nullable(),
  ready: z.boolean(),
});
const slot = z.object({ id, start: instant, practitioner: text });
const sample = z.object({
  id,
  number: text,
  start: instant,
  stage: text,
  report: id.nullable(),
  collect: z.boolean(),
  verify: z.boolean(),
});

export function Choice({ visit }: { visit: string }) {
  const view = useRead(
    `/clinical/appointments/${visit}/lab-choice`,
    referral.refine((x) => x.appointmentId === visit),
  );
  const action = useAction(view.refresh),
    offer = view.data;
  return (
    <section className={card}>
      <h3>Review lab recommendation</h3>
      {action.notice}
      <Boundary load={view}>
        {offer && (
          <>
            <p>
              {offer.panelCodes.join(', ')} · {money(offer.totalPaise)} · {offer.status}
            </p>
            <p>You may choose an external lab. This does not create an order or take payment.</p>
            <div className={line}>
              {[true, false].map((accept) => (
                <button
                  className={btn}
                  key={String(accept)}
                  disabled={action.busy}
                  onClick={() =>
                    action.execute(
                      accept
                        ? `Consent to internal testing for ${money(offer.totalPaise)}?`
                        : 'Choose an external lab and withdraw any internal consent?',
                      '/clinical/lab-choice',
                      {
                        appointmentId: visit,
                        encounterId: offer.encounterId,
                        panelCodes: offer.panelCodes,
                        totalPaise: accept ? offer.totalPaise : 0,
                        acceptInternal: accept,
                        intentConfirmed: true,
                      },
                      z.object({ status: z.literal(accept ? 'INTERNAL_ACCEPTED' : 'EXTERNAL_ONLY') }),
                      () => 'Choice recorded.',
                    )
                  }
                >
                  {accept ? 'Accept internal quote' : 'External lab only'}
                </button>
              ))}
            </div>
          </>
        )}
      </Boundary>
    </section>
  );
}

export function Doctor({ branch }: Scope) {
  const list = useRows(branch, 'doctor', encounter),
    slots = useRows(branch, 'windows', slot),
    action = useAction(list.refresh);
  return (
    <>
      <h1>Assigned visits</h1>
      <p>Local encounters only. Use synthetic records.</p>
      {action.notice}
      <Boundary load={list}>
        {!list.data?.items.length && <p>No visits assigned for signing.</p>}
        {list.data?.items.map((v) => (
          <article key={v.id} className={card}>
            <h2>
              {dateLabel(v.start)} · {v.practitioner}
            </h2>
            <p>
              {v.id.slice(0, 8)} · {v.status}
            </p>
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                const f = new FormData(event.currentTarget);
                const codes = String(f.get('panels') ?? '')
                  .split(',')
                  .map((x) => x.trim())
                  .filter(Boolean);
                void action.execute(
                  `Sign ${v.encounter ? 'an amendment' : 'this encounter'} for ${v.id.slice(0, 8)}?`,
                  '/clinical/encounters',
                  {
                    appointmentId: v.id,
                    kind: v.category === 'DIETITIAN' ? 'DIET_PLAN' : 'CONSULTATION',
                    content: f.get('content'),
                    panelCodes: codes,
                    ...(v.encounter
                      ? { previousEncounterId: v.encounter, amendmentReason: f.get('reason') }
                      : {}),
                    intentConfirmed: true,
                  },
                  z.object({ status: z.literal('SIGNED_LOCAL'), encounterId: id }),
                  () => 'Encounter signed locally.',
                );
              }}
            >
              <label>
                Clinical note
                <textarea className={field} name="content" required maxLength={4000} />
              </label>
              {v.category === 'DOCTOR' && (
                <label>
                  Recommended panel codes, comma separated
                  <input className={field} name="panels" defaultValue={v.panels?.join(', ')} />
                </label>
              )}
              {v.encounter && (
                <label>
                  Amendment reason
                  <input className={field} required name="reason" maxLength={256} />
                </label>
              )}
              <button disabled={action.busy} className={btn}>
                {v.encounter ? 'Sign amendment' : 'Sign encounter'}
              </button>
            </form>
            {v.ready && v.encounter && (
              <Boundary load={slots}>
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const when = new FormData(event.currentTarget).get('window');
                    void action.execute(
                      'Create the single consented diagnostic order for this visit?',
                      `/branches/${branch}/diagnostic-orders`,
                      {
                        appointmentId: v.id,
                        encounterId: v.encounter,
                        panelCodes: v.panels,
                        slotId: when,
                        intentConfirmed: true,
                      },
                      z.object({ orderId: id, stage: z.literal('ORDERED') }),
                      () => 'Diagnostic order created.',
                    );
                  }}
                >
                  <label>
                    Collection window · {v.panels?.join(', ')}
                    <select className={field} required name="window">
                      <option value="">Select window</option>
                      {slots.data?.items.map((w) => (
                        <option key={w.id} value={w.id}>
                          {dateLabel(w.start)} · {w.practitioner}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className={btn} disabled={action.busy}>
                    Create diagnostic order
                  </button>
                </form>
              </Boundary>
            )}
          </article>
        ))}
        <button
          className={btn}
          onClick={() => {
            list.refresh();
            slots.refresh();
          }}
        >
          Refresh assignments
        </button>
      </Boundary>
    </>
  );
}
const next: Record<string, string> = {
  ORDERED: 'BARCODE_COLLECTED',
  BARCODE_COLLECTED: 'PROCESSING',
  PROCESSING: 'VERIFIED',
  VERIFIED: 'RELEASED',
};
export function Laboratory({ branch, path }: Scope) {
  const patient = path === '/patient/reports';
  const list = useRows(branch, patient ? 'reports' : 'lab', sample),
    action = useAction(() => {
      set('');
      list.refresh();
    });
  const [order, set] = useState('');
  const details = useRead(
    order ? `/lab/orders/${order}` : '',
    z.object({ orderId: id, stage: text, reportId: id.nullable() }).refine((x) => x.orderId === order),
  );
  return (
    <>
      <h1>{patient ? 'My reports' : 'Assigned laboratory orders'}</h1>
      <p>Private downloads require an authorized release. External PATHLAB delivery is disabled.</p>
      {action.notice}
      <Boundary load={list}>
        {!list.data?.items.length && <p>No accessible orders.</p>}
        {list.data?.items.map((v) => {
          const stage = next[v.stage];
          const digest = ['VERIFIED', 'RELEASED'].includes(stage);
          return (
            <article key={v.id} className={card}>
              <h2>{v.number}</h2>
              <p>
                {dateLabel(v.start)} · {v.stage}
              </p>
              <button
                className={btn}
                onClick={() => {
                  set(v.id);
                  details.refresh();
                }}
              >
                Check order status
              </button>
              {order === v.id && (
                <Boundary load={details}>
                  <p>Current stage: {details.data?.stage}</p>
                  {patient && details.data?.reportId && <ReportDownload report={details.data.reportId} />}
                </Boundary>
              )}
              {!patient && stage && (digest ? v.verify : v.collect) && (
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const f = new FormData(event.currentTarget);
                    void action.execute(
                      `Advance ${v.number} to ${stage}?`,
                      `/lab/orders/${v.id}/${stage.toLowerCase()}`,
                      {
                        currentStage: v.stage,
                        targetStage: stage,
                        barcode: f.get('barcode'),
                        ...(digest ? { reportSha256: f.get('hash') } : {}),
                        intentConfirmed: true,
                      },
                      z.object({ stage: z.literal(stage), orderId: z.literal(v.id) }),
                      () => `Sample updated: ${stage}`,
                    );
                  }}
                >
                  <label>
                    Specimen barcode
                    <input name="barcode" required minLength={8} maxLength={64} className={field} />
                  </label>
                  {digest && (
                    <label>
                      Reviewed report SHA-256
                      <input name="hash" required pattern="[a-f0-9]{64}" className={field} />
                    </label>
                  )}
                  <button className={btn} disabled={action.busy}>
                    Advance to {stage}
                  </button>
                </form>
              )}
            </article>
          );
        })}
      </Boundary>
    </>
  );
}

export function ReportDownload({ report }: { report: string }) {
  const session = useContext(SessionRef),
    action = useAction();
  return (
    <>
      {action.notice}
      <button
        className={btn}
        disabled={action.busy}
        onClick={() =>
          action.execute(
            '',
            `/reports/${report}/download`,
            undefined,
            z.object({
              signed_url: z.string(),
              expires_at: instant,
            }),
            async (grant) => {
              if (grant.signed_url.startsWith('https://reports.invalid/'))
                return 'Test grant only. No live PDF available.';
              const prefix = `/api/v1/reports/${report}/private/`;
              if (
                !grant.signed_url.startsWith(prefix) ||
                !/^\d{10}\.[a-f0-9]{48}\.[a-f0-9]{64}$/.test(grant.signed_url.slice(prefix.length)) ||
                Date.parse(grant.expires_at) <= Date.now()
              )
                throw new WorkspaceError('Invalid or expired download.');
              const response = await fetch(CLIENT_RUNTIME_CONFIG.fastApiBaseUrl + grant.signed_url, {
                headers: { 'X-Workspace-Session': session },
                cache: 'no-store',
                mode: 'same-origin',
                redirect: 'error',
                signal: AbortSignal.timeout(10000),
              });
              if (!response.ok || response.headers.get('Content-Type') !== 'application/pdf')
                throw new WorkspaceError('Report unavailable. Request a fresh link.');
              const file = await response.blob();
              if ((await file.slice(0, 5).text()) !== '%PDF-')
                throw new WorkspaceError('Report unavailable. Request a fresh link.');
              const link = document.createElement('a');
              link.href = URL.createObjectURL(file);
              link.download = 'report.pdf';
              link.click();
              setTimeout(() => URL.revokeObjectURL(link.href), 1000);
              return 'Download requested.';
            },
          )
        }
      >
        Request private report
      </button>
    </>
  );
}
