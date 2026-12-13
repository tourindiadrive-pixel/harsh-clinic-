import { Register, Adjust, Documents, Corporate } from './Business';
import { useState } from 'react';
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

const source = z.object({
  id,
  start: instant,
  title: text,
  kind: z.enum(['CONSULTATION', 'DIAGNOSTIC']),
  gross: amount,
  tax: amount,
  upi: amount,
  receipt: id.nullable(),
  advance: amount,
  cash: amount,
  cashier: z.boolean(),
});
const documentSchema = z.object({
  invoiceId: id,
  invoiceNumber: text,
  invoiceType: text,
  sourceId: id,
  currency: z.literal('INR'),
  issuedAt: instant,
  totalPaise: amount,
  line: z.object({ title: text, taxPaise: amount }),
  tenders: z.object({ cashPaise: amount, upiPaise: amount, advancePaise: amount }),
  ledger: z
    .object({
      debits: z.object({ cash: amount, upiClearing: amount, advanceApplied: amount }),
      credits: z.object({ revenue: amount, taxPayable: amount }),
      differencePaise: z.literal(0),
    })
    .optional(),
});
const invoice = z.object({ id, number: text, gross: amount, issued: instant });
const day = z.object({
  businessDate: z.iso.date(),
  streams: z.array(
    z.object({
      kind: text,
      invoices: amount,
      gross: amount,
      cash: amount,
      upi: amount,
      advance: amount,
      tax: amount,
      revenue: amount,
      tender_difference: z.int(),
      credit_difference: z.int(),
    }),
  ),
});

export function Pos({ branch, navigate }: Scope) {
  const list = useRows(branch, 'pos', source),
    action = useAction(list.refresh);
  return (
    <>
      <h1>Settle a visit</h1>
      <p>Reviewed prices only. Check cash received and matched payments before issuing an invoice.</p>
      <div className={line}>
        <button className={btn} onClick={() => navigate('/admin/invoices')}>
          Invoices & ledger
        </button>
        <button className={btn} onClick={list.refresh}>
          Refresh sources
        </button>
      </div>
      {action.notice}
      <Boundary load={list}>
        {list.data?.cashier && <Register branch={branch} />}
        {!list.data?.items.length && <p>No eligible items awaiting settlement.</p>}
        {list.data?.items.map((s) => (
          <article key={s.id} className={card}>
            <h2>
              {s.title} · {money(s.gross)}
            </h2>
            <p>
              {s.kind} · {dateLabel(s.start)} · {s.id.slice(0, 8)}
            </p>
            <p>
              Tax included {money(s.tax)} · Advance {money(s.advance)} · Verified UPI {money(s.upi)}
            </p>
            <button
              className={btn}
              disabled={action.busy || (!s.cashier && s.cash > 0)}
              onClick={() =>
                action.execute(
                  `Issue ${money(s.gross)} invoice for ${s.title}? Confirm ${money(s.cash)} cash received and ${money(s.upi)} verified UPI.`,
                  '/pos/settle',
                  {
                    branchId: branch,
                    sourceId: s.id,
                    sourceType: s.kind,
                    totalPaise: s.gross,
                    taxPaise: s.tax,
                    cashPaise: s.cash,
                    upiReceiptId: s.receipt,
                    intentConfirmed: true,
                  },
                  documentSchema.refine((x) => x.sourceId === s.id && x.totalPaise === s.gross),
                  (x) => `Invoice issued: ${x.invoiceNumber}`,
                )
              }
            >
              Settle · cash {money(s.cash)}
            </button>
            {s.cash > 0 && !s.cashier && <p>Cash authorization required.</p>}
          </article>
        ))}
      </Boundary>
    </>
  );
}

export function Invoices({ branch }: Scope) {
  const list = useRows(branch, 'invoices', invoice);
  const [path, select] = useState('');
  const receipt = useRead(
    path,
    documentSchema.refine((x) => path.includes(x.invoiceId) && (!path.endsWith('ledger') || !!x.ledger)),
  );
  const doc = receipt.data;
  return (
    <>
      <h1>Invoices & ledger</h1>
      <Boundary load={list}>
        {path && (
          <Boundary load={receipt}>
            {doc && (
              <article className={card}>
                <h2>
                  {doc.invoiceNumber} · {money(doc.totalPaise)}
                </h2>
                <p>
                  {doc.line.title} · Tax {money(doc.line.taxPaise)}
                </p>
                <p>
                  Cash {money(doc.tenders.cashPaise)} · UPI {money(doc.tenders.upiPaise)} · Advance{' '}
                  {money(doc.tenders.advancePaise)}
                </p>
                <Documents invoice={doc.invoiceId} />
                {list.data?.cashier && <Adjust key={doc.invoiceId} invoice={doc.invoiceId} branch={branch} />}
                {doc.ledger && (
                  <p>
                    Balanced ledger · Revenue {money(doc.ledger.credits.revenue)} · Tax payable{' '}
                    {money(doc.ledger.credits.taxPayable)} · Difference {money(doc.ledger.differencePaise)}
                  </p>
                )}
              </article>
            )}
          </Boundary>
        )}
        {list.data?.corporate && <Corporate branch={branch} />}
        {!list.data?.items.length && <p>No issued invoices.</p>}
        {list.data?.items.map((i) => (
          <article key={i.id} className={card}>
            <h2>
              {i.number} · {money(i.gross)}
            </h2>
            <p>{dateLabel(i.issued)}</p>
            <div className={line}>
              {['Invoice', 'Ledger'].map((label) => (
                <button
                  key={label}
                  className={btn}
                  onClick={() => {
                    select(`/invoices/${i.id}` + (label === 'Ledger' ? '/ledger' : ''));
                    receipt.refresh();
                    window.scrollTo(0, 0);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </article>
        ))}
      </Boundary>
    </>
  );
}

export function Reconciliation({ branch }: Scope) {
  const [date, set] = useState(() => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }));
  const summary = useRead(
    date ? `/branches/${branch}/pos/reconciliation?businessDate=${encodeURIComponent(date)}` : '',
    day.refine((d) => d.businessDate === date),
  );
  return (
    <section className={card}>
      <h2>Daily reconciliation</h2>
      <label>
        Business date · India
        <input className={field} type="date" value={date} onChange={(e) => set(e.target.value)} />
      </label>
      <button className={btn} disabled={!date} onClick={summary.refresh}>
        Refresh totals
      </button>
      {date && (
        <Boundary load={summary}>
          {!summary.data?.streams.length && <p>No postings on this date.</p>}
          {summary.data?.streams.map((s) => (
            <article key={s.kind}>
              <h3>
                {s.kind} · {s.invoices} invoices
              </h3>
              <p>
                Gross {money(s.gross)} · Revenue {money(s.revenue)} · Tax {money(s.tax)}
              </p>
              <p>
                Cash {money(s.cash)} · UPI {money(s.upi)} · Advance {money(s.advance)}
              </p>
              <p>{s.credit_difference || s.tender_difference ? 'Mismatch — review ledger' : 'Balanced'}</p>
            </article>
          ))}
        </Boundary>
      )}
    </section>
  );
}
