"""S7 synthetic local checkout over Uvicorn and PostgreSQL, no provider calls."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from itertools import count
from types import SimpleNamespace
from uuid import uuid4

import psycopg
import pytest

DAYS = count(500)


@pytest.fixture
def pos(service):
    s = service
    db = s.db
    actor = s.identity(str(uuid4())[:15], "STAFF")
    membership = db.execute(
        "SELECT id FROM memberships WHERE account_id=%s", (actor.account,)
    ).fetchone()[0]
    db.execute("INSERT INTO pos_permissions VALUES (%s,true)", (membership,))
    f = SimpleNamespace(s=s, actor=actor, member=membership)

    def seed(kind="CONSULTATION", *, upi=0, advance=0, rate=1250):
        code = "S7" + uuid4().hex[:14]
        gross = 10001
        consult = kind == "CONSULTATION"

        def insert(sql, *values):
            return db.execute(sql + " RETURNING id", values).fetchone()[0]

        org = db.execute("SELECT org_id FROM branches WHERE id=%s", (s.a,)).fetchone()[
            0
        ]
        item = insert(
            """INSERT INTO services(org_id,service_code,title,stream,price_paise,glucose_protocol)
            VALUES (%s,%s,'Synthetic line',%s,%s,'NOT_APPLICABLE')""",
            org,
            code,
            "DIET_NUTRITION" if consult else "DIAGNOSTIC_LAB",
            gross,
        )
        db.execute(
            """INSERT INTO branch_services(branch_id,service_id,published,price_confirmed,approved_price_paise,availability_confirmed)
            VALUES (%s,%s,true,true,%s,true)""",
            (s.a, item, gross),
        )
        db.execute(
            "INSERT INTO pos_tax_rules VALUES (%s,%s,%s,%s,true)",
            (s.a, item, rate, uuid4()),
        )
        if consult:
            slot = insert(
                """INSERT INTO slots(branch_id,practitioner_id,start_at,end_at,booked_count)
            VALUES (%s,%s,now()-%s*interval '1 day',now()-%s*interval '1 day'+interval '30 minutes',1)""",
                s.a,
                s.practitioner,
                (day := next(DAYS)),
                day,
            )
            hold = insert(
                """INSERT INTO slot_holds(slot_id,patient_id,service_id,actor_id,price_paise,hold_expires_at,status)
                VALUES (%s,%s,%s,%s,%s,now(),'CONFIRMED')""",
                slot,
                s.user.patient,
                item,
                s.user.account,
                gross,
            )
            source = insert(
                """INSERT INTO appointments(org_id,branch_id,patient_id,practitioner_id,booking_code,slot_start_at,status,
              payment_mode,payment_reference,amount_paise,advance_paid_paise,hold_id)
              SELECT %s,%s,%s,%s,%s,start_at,'COMPLETED',%s,%s,%s,%s,%s FROM slots WHERE id=%s""",
                org,
                s.a,
                s.user.patient,
                s.practitioner,
                code,
                "CASHFREE_ONLINE_30" if advance else "OFFLINE_AUTHORIZED_CASH",
                code,
                gross,
                advance,
                hold,
                slot,
            )
            if advance:
                attempt = insert(
                    """INSERT INTO payment_attempts(entity_reference_id,provider_ref,amount_paise,status,provider_name,merchant_hash)
                     VALUES (%s,%s,%s,'SUCCESS','CASHFREE_SANDBOX',%s)""",
                    source,
                    code,
                    advance,
                    "a" * 64,
                )
                db.execute(
                    "INSERT INTO sandbox_captures VALUES (%s,%s,%s,'SUCCESS',now())",
                    (attempt, code, advance),
                )
        else:
            lab = insert(
                """INSERT INTO practitioners(org_id,branch_id,display_label,category,credentials_verified)
             VALUES (%s,%s,'Synthetic','LAB_RESOURCE',true)""",
                org,
                s.a,
            )
            source = insert(
                """INSERT INTO diagnostic_orders(branch_id,patient_id,lab_resource_id,order_number,collection_window_at,
                status,payment_mode,payment_reference,amount_paise,paid_paise)
                VALUES (%s,%s,%s,%s,now(),'RELEASED','OFFLINE_AUTHORIZED_CASH',%s,%s,0)""",
                s.a,
                s.user.patient,
                lab,
                code,
                code,
                gross,
            )
            db.execute(
                "INSERT INTO diagnostic_order_panels VALUES (%s,%s)", (source, item)
            )
        f.item = item
        body = {
            "branchId": "jhotwara-clinic",
            "sourceType": kind,
            "sourceId": str(source),
            "totalPaise": gross,
            "taxPaise": (gross * rate + (10000 + rate) // 2) // (10000 + rate),
            "cashPaise": gross - advance - upi,
            "intentConfirmed": True,
        }
        if upi:
            ref = uuid4()
            db.execute(
                "INSERT INTO pos_upi_receipts VALUES (%s,%s,%s,%s,%s,true)",
                (ref, s.a, kind, source, upi),
            )
            body["upiReceiptId"] = str(ref)
        return body

    f.seed = seed
    s.app.state.config = replace(s.config, pos_enabled=True)
    try:
        yield f
    finally:
        s.app.state.config = s.config
        db.execute(
            "UPDATE branch_services SET published=false WHERE service_id IN (SELECT id FROM services WHERE service_code LIKE 'S7%')"
        )


def post(f, body, key=None, actor=None):
    return f.s.client.post(
        "/pos/settle",
        json=body,
        headers={
            "Cookie": "precure_session=" + (actor or f.actor).token,
            "Idempotency-Key": key or str(uuid4()),
        },
    )


def read(f, id, actor, ledger=False):
    return f.s.client.get(
        "/invoices/" + id + ("/ledger" if ledger else ""),
        headers={"Cookie": "precure_session=" + actor.token},
    )


def test_pos_split_and_immutable_snapshot(pos):
    f = pos
    cmd = f.seed(upi=4001, advance=3000)
    response = post(f, cmd)
    assert response.status_code == 200, response.text
    receipt = response.json()
    assert receipt["line"]["taxPaise"] == 1111 and receipt["totalPaise"] == 10001
    assert receipt["invoiceNumber"].startswith("LOCAL-C-")
    id = receipt["invoiceId"]
    journal = read(f, id, f.actor, True).json()["ledger"]
    assert journal == {
        "debits": {"cash": 3000, "upiClearing": 4001, "advanceApplied": 3000},
        "credits": {"revenue": 8890, "taxPayable": 1111},
        "differencePaise": 0,
    }
    db = f.s.db
    db.execute("UPDATE pos_tax_rules SET basis_points=0 WHERE service_id=%s", (f.item,))
    db.execute("UPDATE services SET title='Changed' WHERE id=%s", (f.item,))
    assert read(f, id, f.s.user).json() == receipt
    assert db.execute(
        "SELECT action FROM audit_events WHERE target_id=%s ORDER BY action", (id,)
    ).fetchall() == [("INVOICE_READ",), ("LEDGER_READ",), ("POS_SETTLE",)]
    assert db.execute(
        "SELECT count(*) FROM outbox_messages WHERE event_key=%s",
        ("LOCAL_INVOICE_ISSUED:" + id + ":1",),
    ).fetchone() == (1,)


def test_pos_distinct_streams_and_sequence(pos):
    f = pos
    one = post(f, f.seed(rate=0)).json()
    lab = post(f, f.seed("DIAGNOSTIC", rate=2800)).json()
    two = post(f, f.seed()).json()
    assert (
        lab["invoiceNumber"].startswith("LOCAL-D-")
        and lab["invoiceType"] == "DIAGNOSTIC_INVOICE"
    )
    assert lab["line"]["taxPaise"] == 2188
    assert one["invoiceType"] == "CONSULTATION_INVOICE" and one["line"]["taxPaise"] == 0
    assert int(two["invoiceNumber"][-12:]) == 1 + int(one["invoiceNumber"][-12:])
    assert read(f, lab["invoiceId"], f.s.user).json() == lab


@pytest.mark.parametrize("same_key", [True, False])
def test_pos_concurrent_dupes(pos, same_key):
    f = pos
    body = f.seed(upi=1234)
    key = str(uuid4())
    with ThreadPoolExecutor(5) as pool:
        replies = list(
            pool.map(lambda _: post(f, body, key if same_key else None), range(5))
        )
    assert sorted(r.status_code for r in replies) == (
        [200] * 5 if same_key else [200] + [409] * 4
    )
    assert len({r.json()["invoiceId"] for r in replies if r.status_code == 200}) == 1
    if same_key:
        assert post(f, {**body, "taxPaise": 0}, key).status_code == 409
    assert f.s.db.execute(
        """SELECT count(*) FROM invoices i JOIN pos_journal j ON j.invoice_id=i.id
         JOIN audit_events e ON e.target_id=i.id WHERE i.entity_id=%s AND e.action='POS_SETTLE' """,
        (body["sourceId"],),
    ).fetchone() == (1,)


def test_pos_access_and_replay_revocation(pos):
    f = pos
    s = f.s
    body = f.seed()
    assert (
        s.client.post(
            "/pos/settle", json=body, headers={"Idempotency-Key": str(uuid4())}
        ).status_code
        == 401
    )
    for user in (s.user, s.other, s.desk, s.away):
        assert post(f, body, actor=user).status_code == 403
    assert post(f, {**body, "branchId": "vaishali-nagar-centre"}).status_code == 403
    key = str(uuid4())
    id = post(f, body, key).json()["invoiceId"]
    for user in (s.other, s.away, s.desk):
        assert read(f, id, user).status_code == 404
    assert read(f, id, s.user, True).status_code == 404
    assert s.client.get("/invoices/" + id).status_code == 401
    s.db.execute(
        "UPDATE pos_permissions SET authorize_cash=false WHERE membership_id=%s",
        (f.member,),
    )
    assert post(f, body, key).status_code == 403
    s.db.execute("DELETE FROM pos_permissions WHERE membership_id=%s", (f.member,))
    assert read(f, id, f.actor, True).status_code == 404


@pytest.mark.parametrize(
    "patch",
    [
        {"cashPaise": True},
        {"cashPaise": -1},
        {"cashPaise": 0.01},
        {"cashPaise": 2**53},
        {"actorRole": "ADMIN"},
        {"basisPoints": 0},
        {"intentConfirmed": False},
        {"sourceType": "MIXED"},
        {"taxPaise": "1111"},
    ],
)
def test_pos_reject_invalid_contract(pos, patch):
    assert post(pos, {**pos.seed(), **patch}).status_code == 422


def test_pos_evidence_and_tax_review(pos):
    f = pos
    cmd = f.seed(upi=5001)
    db = f.s.db
    for patch in [
        {"totalPaise": 10000},
        {"taxPaise": 0},
        {"cashPaise": 4999},
        {"cashPaise": 5001},
        {"sourceType": "DIAGNOSTIC"},
        {"upiReceiptId": None, "cashPaise": 10001},
        {"upiReceiptId": str(uuid4())},
    ]:
        assert post(f, {**cmd, **patch}).status_code == 409
    db.execute(
        "UPDATE pos_upi_receipts SET verified=false WHERE id=%s", (cmd["upiReceiptId"],)
    )
    assert post(f, cmd).status_code == 409
    cmd = f.seed()
    db.execute("UPDATE pos_tax_rules SET basis_points=0 WHERE service_id=%s", (f.item,))
    assert post(f, {**cmd, "taxPaise": 0}).status_code == 409
    db.execute("DELETE FROM pos_tax_rules WHERE service_id=%s", (f.item,))
    assert post(f, cmd).status_code == 409
    assert db.execute(
        "SELECT count(*) FROM pos_journal WHERE issued_by=%s", (f.actor.account,)
    ).fetchone() == (0,)


def test_pos_db_immutability_and_balance(pos):
    f = pos
    db = f.s.db
    id = post(f, f.seed()).json()["invoiceId"]
    for sql in [
        "UPDATE pos_journal SET cash=cash-1 WHERE invoice_id=%s",
        "DELETE FROM pos_journal WHERE invoice_id=%s",
        "UPDATE invoices SET total_paise=1 WHERE id=%s",
        "DELETE FROM invoices WHERE id=%s",
    ]:
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(sql, (id,))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute(
            """INSERT INTO pos_journal(invoice_id,patient_id,issued_by,gross,cash,upi,advance,revenue,tax)
           VALUES (%s,%s,%s,100,99,0,0,100,0)""",
            (uuid4(), f.s.user.patient, f.actor.account),
        )
    with db.transaction():
        db.execute("SET LOCAL ROLE precure_api")
        for sql in [
            "SELECT * FROM pos_journal",
            "UPDATE invoices SET total_paise=1",
            "DELETE FROM pos_journal",
            "UPDATE pos_tax_rules SET accountant_approved=true",
        ]:
            with pytest.raises(psycopg.errors.InsufficientPrivilege), db.transaction():
                db.execute(sql)
    assert read(f, id, f.actor, True).json()["ledger"]["differencePaise"] == 0


def test_pos_fail_closed_and_key_guards(pos):
    f = pos
    s = f.s
    data = f.seed()
    enabled = s.app.state.config
    s.app.state.config = s.config
    assert post(f, data).status_code == 503
    assert read(f, str(uuid4()), f.actor).status_code == 503
    s.app.state.config = enabled
    for keys in [
        [],
        [("Idempotency-Key", "short")],
        [("Idempotency-Key", str(uuid4()))] * 2,
    ]:
        assert (
            s.client.post(
                "/pos/settle",
                json=data,
                headers=[("Cookie", "precure_session=" + f.actor.token), *keys],
            ).status_code
            == 422
        )
    assert s.db.execute(
        "SELECT count(*) FROM pos_journal WHERE issued_by=%s", (f.actor.account,)
    ).fetchone() == (0,)


def test_pos_invalid_sources(pos):
    f = pos
    db = f.s.db
    cmd = f.seed()
    db.execute(
        "UPDATE appointments SET status='CANCELLED' WHERE id=%s", (cmd["sourceId"],)
    )
    assert post(f, cmd).status_code == 409
    cmd = f.seed(advance=3000)
    db.execute(
        "UPDATE appointments SET advance_paid_paise=2999 WHERE id=%s",
        (cmd["sourceId"],),
    )
    assert post(f, {**cmd, "cashPaise": 7002}).status_code == 409
    cmd = f.seed()
    db.execute(
        "INSERT INTO refunds(appointment_id,refund_reference,amount_paise) VALUES (%s,%s,1)",
        (cmd["sourceId"], str(uuid4())),
    )
    assert post(f, cmd).status_code == 409
    cmd = f.seed("DIAGNOSTIC")
    db.execute(
        "INSERT INTO diagnostic_order_panels SELECT %s,id FROM services WHERE service_code='SRV-DIET-01'",
        (cmd["sourceId"],),
    )
    assert post(f, cmd).status_code == 409


def test_pos_outbox_failure_rolls_back_sequence_and_journal(pos):
    f = pos
    db = f.s.db
    data = f.seed()
    key = str(uuid4())

    def series():
        return db.execute(
            "SELECT last_number FROM pos_series WHERE branch_id=%s AND kind='CONSULTATION'",
            (f.s.a,),
        ).fetchone()

    start = series()
    db.execute("REVOKE INSERT ON outbox_messages FROM precure_api")
    try:
        assert post(f, data, key).status_code == 503
        assert series() == start
        assert db.execute(
            "SELECT count(*) FROM pos_journal WHERE issued_by=%s", (f.actor.account,)
        ).fetchone() == (0,)
        assert db.execute(
            "SELECT count(*) FROM invoices WHERE entity_id=%s", (data["sourceId"],)
        ).fetchone() == (0,)
    finally:
        db.execute("GRANT INSERT ON outbox_messages TO precure_api")
    assert post(f, data, key).status_code == 200
    assert series() == ((start or (0,))[0] + 1,)


def test_pos_cash_permission_and_cross_branch(pos):
    f = pos
    db = f.s.db
    db.execute(
        "UPDATE pos_permissions SET authorize_cash=false WHERE membership_id=%s",
        (f.member,),
    )
    assert post(f, f.seed()).status_code == 403
    cmd = f.seed(upi=10001)
    db.execute(
        "INSERT INTO pos_permissions SELECT id,true FROM memberships WHERE account_id=%s",
        (f.s.away.account,),
    )
    assert post(f, cmd, actor=f.s.away).status_code == 403
    assert (
        post(
            f, {**cmd, "branchId": "vaishali-nagar-centre"}, actor=f.s.away
        ).status_code
        == 409
    )
    invoice = post(f, cmd).json()["invoiceId"]
    assert read(f, invoice, f.s.away, True).status_code == 404
    assert read(f, invoice, f.s.away).status_code == 404


def test_pos_branch_day_reconciliation(pos):
    f = pos
    s = f.s
    admin = s.identity(str(uuid4())[:15], "ADMIN")
    s.db.execute(
        "INSERT INTO pos_permissions SELECT id,false FROM memberships WHERE account_id=%s",
        (admin.account,),
    )
    today = (
        s.db.execute("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date")
        .fetchone()[0]
        .isoformat()
    )

    def report(user, day=today, branch="jhotwara-clinic"):
        return s.client.get(
            f"/branches/{branch}/pos/reconciliation?businessDate={day}",
            headers={"Cookie": "precure_session=" + user.token},
        )

    for user in (f.actor, s.user, s.away):
        assert report(user).status_code == 403
    assert report(admin, branch="vaishali-nagar-centre").status_code == 403
    assert report(admin, day="2026-02-30").status_code == 422
    assert report(admin, day=today + "&businessDate=" + today).status_code == 422
    assert report(admin, day="2000-01-01").json()["streams"] == []

    def streams():
        return {r["kind"]: r for r in report(admin).json()["streams"]}

    before = streams()
    for kind in ["DIAGNOSTIC", "CONSULTATION"]:
        assert post(f, f.seed(kind, upi=4001)).status_code == 200
    after = streams()
    assert set(after) == {"CONSULTATION_INVOICE", "DIAGNOSTIC_INVOICE"}
    for kind, row in after.items():
        changes = {
            k: v - before.get(kind, {}).get(k, 0) for k, v in row.items() if k != "kind"
        }
        assert changes == {
            "invoices": 1,
            "gross": 10001,
            "cash": 6000,
            "upi": 4001,
            "advance": 0,
            "revenue": 8890,
            "tax": 1111,
            "tender_difference": 0,
            "credit_difference": 0,
        }
        assert row["tender_difference"] == row["credit_difference"] == 0
    assert s.db.execute(
        "SELECT count(*) FROM audit_events WHERE actor_account_id=%s AND action='POS_RECONCILIATION_READ'",
        (admin.account,),
    ).fetchone() == (3,)
