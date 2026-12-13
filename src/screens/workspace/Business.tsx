import { useContext, useState } from 'react';
import { z } from 'zod';
import { CLIENT_RUNTIME_CONFIG } from '../../core/config';
import {
  SessionRef,
  Boundary,
  amount,
  btn,
  card,
  dateLabel,
  field,
  id,
  instant,
  line,
  money,
  text,
  useRead,
  useAction,
} from './shared';

type Props = { branch: string };
function Paise({
  label,
  name,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
}: {
  label: string;
  name: string;
  min?: number;
  max?: number;
}) {
  return (
    <label>
      {label}
      <input required type="number" className={field} name={name} min={min} max={max} step="1" />
    </label>
  );
}
const shift = z.object({
  id,
  opened: instant,
  closed: instant.nullable(),
  opening: amount,
  expected: amount,
  counted: amount.nullable(),
  variance: z.int().nullable(),
});
export function Register({ branch }: { branch: string }) {
  const list = useRead(`/branches/${branch}/pos/register`, z.union([shift, z.strictObject({})])),
    action = useAction(list.refresh);
  const last = list.data && 'id' in list.data ? list.data : null,
    open = last && !last.closed;
  return (
    <div className={card}>
      <h2>Cash drawer</h2>
      {action.notice}
      <Boundary load={list}>
        {last ? (
          <p>
            Opened {dateLabel(last.opened)} · Float {money(last.opening)} · Expected {money(last.expected)}{' '}
            {last.closed && `· Counted ${money(last.counted!)} · Variance ${money(last.variance!)}`}
          </p>
        ) : (
          <p>No previous shifts.</p>
        )}
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void action.execute(
              open ? 'Close this drawer?' : 'Open this drawer?',
              `/pos/registers/${open ? 'close' : 'open'}`,
              {
                branchId: branch,
                amount: Number(new FormData(e.currentTarget).get('amount')),
                ...(open ? { shift: last.id } : {}),
              },
              shift,
              (x) => (x.closed ? `Closed · variance ${money(x.variance!)}` : 'Shift open.'),
            );
          }}
        >
          <Paise label={open ? 'Counted cash (paise)' : 'Opening float (paise)'} name="amount" />
          <button className={btn} disabled={action.busy}>
            {open ? 'Close shift' : 'Open shift'}
          </button>
        </form>
      </Boundary>
    </div>
  );
}
const posting = z.object({
  id,
  revenue_debit: amount,
  tax_debit: amount,
  payable_credit: amount,
  reason: text,
});
export function Adjust({ branch, invoice }: { branch: string; invoice: string }) {
  const list = useRead(`/branches/${branch}/credits/${invoice}`, z.array(posting)),
    action = useAction(list.refresh);
  return (
    <section className={card}>
      <h2>Credit notes</h2>
      <p>Separate ledger entry, not a cash payout.</p>
      {action.notice}
      <Boundary load={list}>
        {!list.data?.length && <p>No credits posted.</p>}
        {list.data?.map((n) => (
          <p key={n.id}>
            Dr revenue {money(n.revenue_debit)} + tax {money(n.tax_debit)} · Cr payable{' '}
            {money(n.payable_credit)} · {n.reason}
          </p>
        ))}
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            void action.execute(
              'Post a permanent adjustment?',
              `/invoices/${invoice}/credit-note`,
              { branchId: branch, amount: Number(form.get('amount')), reason: form.get('reason') },
              posting,
              (x) => 'Credit posted · ' + money(x.payable_credit),
            );
          }}
        >
          <Paise label="Adjustment (paise)" name="amount" min={1} />
          <label>
            Reason
            <input name="reason" className={field} required minLength={5} maxLength={140} />
          </label>
          <button className={btn} disabled={action.busy}>
            Post credit note
          </button>
        </form>
      </Boundary>
    </section>
  );
}
export function Documents({ invoice }: { invoice: string }) {
  const session = useContext(SessionRef),
    [busy, set] = useState(false),
    [issue, fail] = useState(false);
  async function download(kind: string) {
    set(true);
    fail(false);
    try {
      const response = await fetch(
        `${CLIENT_RUNTIME_CONFIG.fastApiBaseUrl}/api/v1/invoices/${invoice}/${kind}.pdf`,
        {
          headers: { 'X-Workspace-Session': session },
          cache: 'no-store',
          mode: 'same-origin',
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!response.ok || response.headers.get('content-type') !== 'application/pdf') throw Error();
      const blob = await response.blob();
      if ((await blob.slice(0, 5).text()) !== '%PDF-') throw Error();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = kind + '.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    } catch {
      fail(true);
    } finally {
      set(false);
    }
  }
  return (
    <div className={line}>
      {['Invoice', 'Receipt'].map((kind) => (
        <button key={kind} className={btn} disabled={busy} onClick={() => download(kind.toLowerCase())}>
          {kind} PDF
        </button>
      ))}
      {busy && <p role="status">Preparing PDF…</p>}
      {issue && <p role="alert">Download unavailable. Refresh and try again.</p>}
    </div>
  );
}
const audience = z.object({
  eligible: amount,
  candidates: amount,
  queued: amount,
  mode: z.literal('dry-run'),
});
export function Campaign({ branch }: Props) {
  const [channel, set] = useState('SMS'),
    [segment, choose] = useState('ALL');
  return (
    <section className={card}>
      <h1>Branch announcement campaigns</h1>
      <p>
        Completed visits only. This simulation checks explicit marketing consent for the selected channel. No
        messages leave the clinic.
      </p>
      <label>
        Audience
        <select className={field} value={segment} onChange={(e) => choose(e.target.value)}>
          <option>ALL</option>
          <option>VIP</option>
        </select>
      </label>
      <label>
        Channel
        <select className={field} value={channel} onChange={(e) => set(e.target.value)}>
          {['SMS', 'EMAIL', 'WHATSAPP'].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <Dispatch key={segment + channel} segment={segment} channel={channel} branch={branch} />
    </section>
  );
}
function Dispatch({ branch, channel, segment }: Props & { channel: string; segment: string }) {
  const [ready, set] = useState(false),
    action = useAction();
  function run(send: boolean) {
    set(false);
    void action.execute(
      send ? 'Recheck consent and queue this simulated branch announcement?' : 'Check this audience?',
      `/admin/campaigns/${send ? 'approve' : 'preview'}`,
      { segment, channel, branchId: branch },
      audience,
      (x) => {
        set(!send && x.eligible > 0);
        return `${x.eligible} of ${x.candidates} eligible · ${x.queued} queued · dry run only`;
      },
    );
  }
  return (
    <div className={line}>
      <button disabled={action.busy} className={btn} onClick={() => run(false)}>
        Preview audience
      </button>
      <button disabled={!ready || action.busy} className={btn} onClick={() => run(true)}>
        Queue dry run
      </button>
      {action.notice}
    </div>
  );
}
const employer = z.object({
  id,
  label: text,
  discount: amount,
  ceiling: amount,
  visits: z.array(z.object({ id, ref: text, gross: amount })),
  bills: z.array(
    z.object({
      id,
      total: amount,
      issued: instant,
      lines: z.array(z.object({ visit: id, list_price: amount, charge: amount })),
    }),
  ),
});
export function Corporate({ branch }: Props) {
  const list = useRead(`/branches/${branch}/employers`, z.array(employer)),
    action = useAction(list.refresh);
  function run(op: string, body: object) {
    void action.execute(
      `Confirm corporate ${op}?`,
      `/employers/${op}`,
      { branchId: branch, ...body },
      z.object({ id, total: amount.optional() }),
      (x) => (x.total ? `Consolidated invoice · ${money(x.total)}` : 'Employer record saved.'),
    );
  }
  return (
    <section className={card}>
      <h2>Corporate accounts</h2>
      <p>
        Local consultation billing. Only completed, unpaid cash visits qualify. Charges use the negotiated
        discount, rounded per visit.
      </p>
      {action.notice}
      <Boundary load={list}>
        <form
          className={card}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run('create', {
              label: f.get('label'),
              discount: Number(f.get('discount')),
              ceiling: Number(f.get('ceiling')),
            });
          }}
        >
          <label>
            Employer name
            <input required className={field} name="label" minLength={2} maxLength={80} />
          </label>
          <Paise name="discount" label="Discount (basis points · 100 = 1%)" max={9900} />
          <Paise name="ceiling" label="Credit limit (paise)" min={1} />
          <button className={btn} disabled={action.busy}>
            Create employer
          </button>
        </form>
        {!list.data?.length && <p>No employer accounts.</p>}
        {list.data?.map((c) => (
          <section key={c.id} className={card}>
            <h2>
              {c.label} · {c.discount / 100}% off
            </h2>
            <p>
              Limit {money(c.ceiling)} · Remaining{' '}
              {money(c.ceiling - c.bills.reduce((a, b) => a + b.total, 0))}
            </p>
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                run('link', { company: c.id, ref: new FormData(e.currentTarget).get('ref') });
              }}
            >
              <label>
                CRM reference
                <input className={field} required name="ref" pattern="C-[a-f0-9]{12}" />
              </label>
              <button className={btn} disabled={action.busy}>
                Link employee
              </button>
            </form>
            {!c.visits.length ? (
              <p>No outstanding visits.</p>
            ) : (
              <Bill company={c} busy={action.busy} submit={run} />
            )}
            {c.bills.map((b) => (
              <div className={card} key={b.id}>
                <h2>Corporate invoice · {money(b.total)}</h2>
                <p>
                  {b.id} · {dateLabel(b.issued)}
                </p>
                {b.lines.map((l) => (
                  <p key={l.visit}>
                    {l.visit.slice(0, 8)} · {money(l.list_price)} → {money(l.charge)}
                  </p>
                ))}
              </div>
            ))}
          </section>
        ))}
      </Boundary>
    </section>
  );
}
function Bill({
  company,
  busy,
  submit,
}: {
  company: z.infer<typeof employer>;
  busy: boolean;
  submit: (op: string, data: object) => void;
}) {
  const [selected, set] = useState<string[]>([]);
  return (
    <div className="space-y-2">
      {company.visits.map((v) => (
        <label key={v.id}>
          <input
            type="checkbox"
            checked={selected.includes(v.id)}
            onChange={(e) => set(e.target.checked ? [...selected, v.id] : selected.filter((k) => k !== v.id))}
          />{' '}
          {v.ref} · {v.id.slice(0, 8)} · {money(v.gross)}
        </label>
      ))}
      <button
        className={btn}
        disabled={busy || selected.length === 0 || selected.length > 100}
        onClick={() => submit('invoice', { company: company.id, visits: selected })}
      >
        Issue consolidated invoice
      </button>
    </div>
  );
}
