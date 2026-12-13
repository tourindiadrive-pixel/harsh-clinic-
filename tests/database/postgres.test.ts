import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';

let cluster: EmbeddedPostgres;
let db: Pool;
// Pool.end() can resolve after dequeuing idle clients but before their sockets
// finish closing. Wait for each actual disconnect before signaling PostgreSQL.
const disconnected: Promise<void>[] = [];
const [org, branch, account, other, self, child, outsider, doctor, slot] = Array.from({ length: 9 }, () =>
  randomUUID()
);
const migration = (file: string) => readFileSync(`docs/database_${file}_v1.1.sql`, 'utf8');
before(async () => {
  const socket = createServer();
  await new Promise<void>((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  const options = { port: address.port, user: 'postgres', password: randomUUID() };
  cluster = new EmbeddedPostgres({
    ...options,
    databaseDir: mkdtempSync(join(tmpdir(), 'precure-pg-')),
    postgresFlags: ['-h', '127.0.0.1'],
    persistent: false,
    onLog: () => {},
  });
  await cluster.initialise();
  await cluster.start();
  db = new Pool({ ...options, host: '127.0.0.1', database: 'postgres', max: 24, statement_timeout: 10000 });
  db.on('connect', client => disconnected.push(new Promise<void>(resolve => client.once('end', resolve))));
  console.log((await db.query('show server_version')).rows[0]);
  await db.query(migration('migration'));
  await db.query(migration('auth_rls'));
  await db.query(migration('relations'));
  await db.query(`
    insert into organizations(id,org_key,legal_display_name) values ('${org}','test','Synthetic');
    insert into branches(id,org_id,branch_code,name,locality,full_address) values ('${branch}','${org}','A','A','A','A');
    insert into accounts(id,org_id,phone,full_name) values ('${account}','${org}','SYN-A','A'),('${other}','${org}','SYN-B','B');
    insert into patients(id,org_id,primary_account_id,permanent_patient_code,full_name,phone) values
      ('${self}','${org}','${account}','P1','A','shared'),('${child}','${org}',null,'P2','B','shared'),('${outsider}','${org}','${other}','P3','C','shared');
    insert into practitioners(id,org_id,branch_id,display_label,category) values ('${doctor}','${org}','${branch}','Synthetic','DOCTOR');
    insert into slots(id,branch_id,practitioner_id,start_at,end_at) values ('${slot}','${branch}','${doctor}',now(),now()+interval '30 minutes');
    insert into appointments(org_id,branch_id,patient_id,practitioner_id,booking_code,slot_start_at,payment_mode,payment_reference,amount_paise,advance_paid_paise)
      values ('${org}','${branch}','${self}','${doctor}','SYN-PAST',now()-interval '1 day','ONLINE','SYN-PAST',5000,1500);
    insert into diagnostic_orders(branch_id,patient_id,lab_resource_id,order_number,collection_window_at,payment_mode,payment_reference,amount_paise,paid_paise)
      values ('${branch}','${self}','${doctor}','SYN-PAST',now(),'ONLINE','SYN-PAST',500,0);
    update appointments set status='COMPLETED' where booking_code='SYN-PAST';
    create role synthetic_reader nologin;
    grant select on patients, appointments, diagnostic_orders to synthetic_reader;
  `);
});
after(async () => {
  try {
    await db?.end();
    await Promise.all(disconnected);
  } finally {
    await cluster?.stop();
  }
});

test('apply relation migration and enforce no self-grant or invoice without source', async () => {
  await assert.rejects(
    db.query(
      `insert into family_grants(primary_patient_id,dependent_patient_id,relationship) values($1,$1,'self')`,
      [self]
    ),
    { code: '23514' }
  );
  await assert.rejects(
    db.query(
      `insert into invoices(branch_id,invoice_number,invoice_type,entity_id,total_paise,tax_snapshot_json) values($1,'I1','CONSULTATION_INVOICE',$2,100,'{}')`,
      [branch, randomUUID()]
    ),
    { code: '23514' }
  );
});

test('T09 third login revokes only oldest device; 30-day inactivity excluded from active sessions', async () => {
  for (const hours of [4, 2, 1])
    await db.query(
      `insert into sessions(account_id,token_hash,last_seen_at) values ($1,$2,now()-$3::int*interval '1 hour')`,
      [account, `syn-${hours}`, hours]
    );
  const active = await db.query(
    'select token_hash from sessions where revoked_at is null order by token_hash'
  );
  assert.deepEqual(
    active.rows.map((r) => r.token_hash),
    ['syn-1', 'syn-2']
  );
  await db.query(
    `insert into sessions(account_id,token_hash,last_seen_at) values ($1,'expired',now()-interval '30 days')`,
    [other]
  );
  assert.deepEqual(
    (await db.query('select token_hash from active_sessions order by token_hash')).rows.map(
      (r) => r.token_hash
    ),
    ['syn-1', 'syn-2']
  );
});

test('T01 twenty simultaneous reservation transactions, capacity one, 19 constraint conflicts', async () => {
  const clients = await Promise.all(Array.from({ length: 20 }, () => db.connect()));
  try {
    const results = await Promise.all(
      clients.map(async (client, i) => {
        await client.query('BEGIN');
        try {
          await client.query('update slots set booked_count=booked_count+1 where id=$1', [slot]);
          await client.query(
            `insert into appointments(org_id,branch_id,patient_id,practitioner_id,booking_code,slot_start_at,payment_mode,payment_reference,amount_paise,advance_paid_paise)
          select $1,branch_id,$2,practitioner_id,$3,start_at,'ONLINE',$3,5000,1500 from slots where id=$4`,
            [org, self, `SYN-${i}`, slot]
          );
          await client.query('COMMIT');
          return 'reserved';
        } catch (err) {
          await client.query('ROLLBACK');
          assert.match(String(err), /slots_check/);
          return (err as { code: string }).code;
        }
      })
    );
    assert.equal(results.filter((x) => x === 'reserved').length, 1);
    assert.equal(results.filter((x) => x === '23514').length, 19);
    assert.equal((await db.query('select booked_count from slots')).rows[0].booked_count, 1);
    assert.equal(
      (
        await db.query(
          "select a.* from appointments a join slots s on a.practitioner_id=s.practitioner_id and a.slot_start_at=s.start_at where a.status='BOOKED'"
        )
      ).rowCount,
      1
    );
  } finally {
    clients.forEach((c) => c.release());
  }
});

test('T10 duplicate lab order rejected', async () => {
  const insert = () =>
    db.query(
      `insert into diagnostic_orders(branch_id,patient_id,lab_resource_id,order_number,collection_window_at,payment_mode,payment_reference,amount_paise,paid_paise) values ($1,$2,$3,'SYN-LAB',now(),'ONLINE','SYN-PAY',500,0)`,
      [branch, self, doctor]
    );
  await insert();
  await assert.rejects(insert(), { code: '23505' });
  assert.equal((await db.query("select id from diagnostic_orders where order_number='SYN-LAB'")).rowCount, 1);
});

test('T08 actual non-owner RLS: shared phone is not authority, grant requires consent, scope and expiry', async () => {
  const client = await db.connect();
  try {
    await client.query('set role synthetic_reader');
    const visible = async () =>
      (await client.query('select permanent_patient_code from patients order by 1')).rows.map(
        (r) => r.permanent_patient_code
      );
    assert.deepEqual(await visible(), []);
    await client.query("select set_config('request.jwt.claim.account_id',$1,false)", [account]);
    assert.deepEqual(await visible(), ['P1']);
    await db.query(
      `insert into family_grants(primary_patient_id,dependent_patient_id,relationship,consent_recorded) values($1,$2,'dependent',false)`,
      [self, child]
    );
    assert.deepEqual(await visible(), ['P1']);
    await db.query("update family_grants set consent_recorded=true,grant_scope='NONE'");
    assert.deepEqual(await visible(), ['P1']);
    await db.query("update family_grants set grant_scope='VIEW_REPORTS_AND_BOOK'");
    assert.deepEqual(await visible(), ['P1', 'P2']);
    await db.query('update family_grants set expires_at=now()');
    assert.deepEqual(await visible(), ['P1']);
    for (const table of ['appointments', 'diagnostic_orders'])
      assert.equal(
        (await client.query(`select * from ${table} where payment_reference='SYN-PAST'`)).rowCount,
        1
      );
    await client.query("select set_config('request.jwt.claim.account_id',$1,false)", [other]);
    assert.deepEqual(await visible(), ['P3']);
    for (const table of ['appointments', 'diagnostic_orders'])
      assert.equal(
        (await client.query(`select * from ${table} where payment_reference='SYN-PAST'`)).rowCount,
        0
      );
  } finally {
    client.release(true);
  }
});

test('T03 webhook inbox and idempotency keys enforce unique effects; no nonpositive refund', async () => {
  for (const sql of [
    "insert into webhook_inbox(provider,event_id,payload_json) values('synthetic','evt-1','{}')",
    "insert into idempotency_keys values('request-1',200,'{}')",
  ]) {
    await db.query(sql);
    await assert.rejects(db.query(sql), { code: '23505' });
  }
  await assert.rejects(db.query("insert into refunds(refund_reference,amount_paise) values('SYN',0)"), {
    code: '23514',
  });
});

test('T07 duplicate queue sequence fails and concurrent conditional transitions update one row', async () => {
  const insert = () =>
    db.query(`insert into queue_entries(branch_id,appointment_id,practitioner_id,business_date,queue_sequence,token_number)
    select branch_id,id,practitioner_id,current_date,1,'T-01' from appointments where booking_code='SYN-PAST' returning id`);
  const { rows } = await insert();
  await assert.rejects(insert(), { code: '23505' });
  const callNext = () =>
    db.query(`update queue_entries set state='CALLED' where id=$1 and state='WAITING'`, [rows[0].id]);
  const calls = await Promise.all([callNext(), callNext()]);
  assert.deepEqual(calls.map((r) => r.rowCount).sort(), [0, 1]);
});

test('T13 one review per appointment, constrained rating, pending moderation by default', async () => {
  const insert = (rating: number) =>
    db.query(
      `insert into patient_reviews(appointment_id,patient_id,rating)
    select id,patient_id,$1 from appointments where booking_code='SYN-PAST' returning moderation_status`,
      [rating]
    );
  await assert.rejects(insert(6), { code: '23514' });
  assert.equal((await insert(1)).rows[0].moderation_status, 'PENDING');
  await assert.rejects(insert(5), { code: '23505' });
});

test('T09 simultaneous device inserts also respect the two-session cap', async () => {
  const id = randomUUID();
  await db.query("insert into accounts(id,org_id,phone,full_name) values($1,$2,'SYN-RACE','Synthetic')", [
    id,
    org,
  ]);
  await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      db.query('insert into sessions(account_id,token_hash) values($1,$2)', [id, `concurrent-${i}`])
    )
  );
  assert.equal((await db.query('select id from active_sessions where account_id=$1', [id])).rowCount, 2);
});
