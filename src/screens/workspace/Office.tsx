import { useState } from 'react';
import { z } from 'zod';
import { buildSafeCsv } from '../../core/errors';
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
  useRows,
} from './shared';
import { Reconciliation } from './Finance';

const person = z.object({ ref: text, visits: amount, billed: amount, vip: z.boolean() });
const review = z.object({ id, comment: text, rating: z.int().min(1).max(5), submitted: instant });
const member = z.object({
  role: text,
  ref: text,
  active: z.boolean(),
  pos: z.boolean(),
  cash: z.boolean(),
  cancellation: z.boolean(),
  assignments: amount,
  actions: amount,
});
export function Crm({ branch }: Scope) {
  const clients = useRows(branch, 'clients', person),
    reviews = useRows(branch, 'reviews', review),
    stats = useRows(branch, 'ratings', z.object({ count: amount, average: z.number().nullable() }));
  const action = useAction(() => {
    reviews.refresh();
    stats.refresh();
  });
  const [search, find] = useState(''),
    [vip, toggle] = useState(false);
  const visible =
    clients.data?.items.filter(
      (p) => (!vip || p.vip) && p.ref.toLowerCase().includes(search.toLowerCase().trim()),
    ) ?? [];
  function download() {
    const csv = buildSafeCsv(
      ['Client', 'Branch', 'Completed visits', 'POS billed (paise)', 'VIP'],
      visible.map((x) => [x.ref, branch, x.visits, x.billed, x.vip]),
    );
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    anchor.download = `${branch}-clients.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  }
  return (
    <>
      <h1>Client directory</h1>
      <p>Up to 500 recent clients. VIP is non-clinical and does not imply marketing consent.</p>
      <Boundary load={clients}>
        <div className={line}>
          <label>
            Masked client reference
            <input type="search" value={search} onChange={(e) => find(e.target.value)} className={field} />
          </label>
          <label>
            <input type="checkbox" checked={vip} onChange={(e) => toggle(e.target.checked)} /> VIP only
          </label>
          <button className={btn} disabled={!visible.length} onClick={download}>
            Export filtered CSV
          </button>
        </div>
        <p>{visible.length} matching clients</p>
        {visible.map((p) => (
          <article key={p.ref} className={card}>
            <h2>
              {p.ref} {p.vip ? '· VIP' : ''}
            </h2>
            <p>
              {p.visits} completed visits · POS billed {money(p.billed)}
            </p>
          </article>
        ))}
      </Boundary>
      <h2>Review moderation</h2>
      <p>Only consented reviews. Reject only for abuse or privacy, not for low ratings.</p>
      {action.notice}
      <Boundary load={stats}>
        {stats.data?.items.map((x) => (
          <p key="aggregate">
            Approved: {x.count} · Average: {x.average ?? '—'}
          </p>
        ))}
      </Boundary>
      <Boundary load={reviews}>
        {!reviews.data?.items.length && <p>No pending reviews.</p>}
        {reviews.data?.items.map((r) => (
          <article key={r.id} className={card}>
            <h3>
              {r.rating}/5 · {dateLabel(r.submitted)}
            </h3>
            <p>{r.comment}</p>
            <div className={line}>
              {['REVIEWED', 'PRIVACY', 'ABUSE'].map((reason) => {
                const decision = reason === 'REVIEWED' ? 'APPROVED' : 'REJECTED';
                const label = reason === 'REVIEWED' ? 'Approve review' : `Reject: ${reason}`;
                return (
                  <button
                    className={btn}
                    disabled={action.busy}
                    key={reason}
                    onClick={() =>
                      action.execute(
                        label + '?',
                        `/branches/${branch}/reviews/${r.id}/moderation`,
                        { decision, reason },
                        z.object({ status: z.literal(decision) }),
                        () => `Review ${decision}`,
                      )
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </article>
        ))}
      </Boundary>
    </>
  );
}
export function Team(props: Scope) {
  const list = useRows(props.branch, 'team', member);
  return (
    <>
      <h1>Branch operations</h1>
      <p>
        Memberships and selected audited desk actions today · India time. Not a payroll or shift report.
      </p>
      {props.path === '/admin/reports' && <Reconciliation {...props} />}
      <Boundary load={list}>
        {list.data?.items.map((x) => (
          <article className={card} key={x.ref}>
            <h2>
              {x.role} · {x.ref} · {x.active ? 'Active' : 'Inactive'}
            </h2>
            <p>
              {x.actions} desk actions · {x.assignments} clinical assignments
            </p>
            <p>
              Grants:{' '}
              {[x.pos && 'POS', x.cash && 'cash', x.cancellation && 'cancellation']
                .filter(Boolean)
                .join(', ') || 'No additional desk permissions'}
            </p>
          </article>
        ))}
      </Boundary>
    </>
  );
}
