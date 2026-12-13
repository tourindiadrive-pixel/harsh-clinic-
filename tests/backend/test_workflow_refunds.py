"""S6: real loopback API, isolated PostgreSQL and intercepted sandbox refund HTTP."""

import base64
import hmac
import json
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from itertools import count
from types import SimpleNamespace
from uuid import uuid4

import httpx
import psycopg
import pytest

from app.services.cashfree import Sandbox
from app.workers.recovery import tick

DAYS = count(200)


@pytest.fixture
def flow(service):
    s = service
    admin = s.identity(secrets.token_hex(9), "ADMIN")
    payment = str(secrets.randbits(80))
    remote = SimpleNamespace(
        status="PENDING", calls=[], timeout=False, amount=None, ids={}
    )

    def reply(req):
        remote.calls.append(req)
        assert req.url.host == "sandbox.cashfree.com"
        if remote.timeout:
            raise httpx.ReadTimeout("private")
        if req.method == "POST":
            body = json.loads(req.content)
            assert set(body) == {"refund_id", "refund_amount"}
            assert req.headers["x-idempotency-key"]
            ref = body["refund_id"]
            paise = body["refund_amount"]
        else:
            assert req.method == "GET"
            ref = req.url.path.split("/")[-1]
            paise = (
                s.db.execute(
                    "SELECT amount_paise FROM refunds WHERE refund_reference=%s", (ref,)
                ).fetchone()[0]
                / 100
            )
        return httpx.Response(
            200, json=receipt(ref, remote.amount or paise, remote.status)
        )

    client = Sandbox(
        secrets.token_hex(16),
        secrets.token_hex(32),
        "9000000000",
        httpx.MockTransport(reply),
    )
    order = "PG261213_" + secrets.token_hex(6).upper()

    def receipt(ref, amount, status):
        return {
            "order_id": order,
            "cf_payment_id": payment,
            "refund_status": status,
            "refund_currency": "INR",
            "refund_amount": amount,
            "refund_id": ref,
            "cf_refund_id": remote.ids.setdefault(ref, str(secrets.randbits(80))),
        }

    def slot():
        body = s.slot(next(DAYS))
        return s.db.execute(
            "SELECT id FROM slots WHERE start_at=%s AND practitioner_id=%s",
            (body["slotStartIso"], s.practitioner),
        ).fetchone()[0]

    def seed(*, cash=False, late=False, expired=False):
        old = slot()
        if late:
            s.db.execute(
                "UPDATE slots SET start_at=now()+interval '4 hours',end_at=now()+interval '270 minutes' WHERE id=%s",
                (old,),
            )
        if not expired:
            s.db.execute("UPDATE slots SET booked_count=1 WHERE id=%s", (old,))
        held = s.db.execute(
            """INSERT INTO slot_holds(slot_id,patient_id,service_id,actor_id,price_paise,hold_expires_at,status)
            SELECT %s,%s,id,%s,10000,now()-interval '1 minute',%s FROM services WHERE service_code='SRV-DIET-01' RETURNING id""",
            (old, s.user.patient, s.user.account, "ACTIVE" if expired else "CONFIRMED"),
        ).fetchone()[0]
        target = s.db.execute(
            """INSERT INTO appointments(org_id,branch_id,patient_id,practitioner_id,booking_code,slot_start_at,status,
            payment_mode,payment_reference,amount_paise,advance_paid_paise,hold_id)
            SELECT b.org_id,b.id,%s,w.practitioner_id,%s,w.start_at,%s,%s,%s,10000,%s,%s FROM slots w JOIN branches b ON w.branch_id=b.id
            WHERE w.id=%s RETURNING id""",
            (
                s.user.patient,
                order,
                "PENDING_PAYMENT" if expired else "CONFIRMED",
                "OFFLINE_AUTHORIZED_CASH" if cash else "CASHFREE_ONLINE_30",
                order,
                0 if expired else 3000,
                held,
                old,
            ),
        ).fetchone()[0]
        if not cash:
            status = "REFUND_REQUIRED" if expired else "SUCCESS"
            attempt = s.db.execute(
                """INSERT INTO payment_attempts(entity_reference_id,provider_ref,amount_paise,status,provider_name,merchant_hash)
                 VALUES (%s,%s,3000,%s,'CASHFREE_SANDBOX',%s) RETURNING id""",
                (target, order, status, client.merchant),
            ).fetchone()[0]
            s.db.execute(
                "INSERT INTO sandbox_captures VALUES (%s,%s,3000,%s,now())",
                (attempt, payment, status),
            )
        f.old = old
        f.id = str(target)
        f.cancel = f"/appointments/{target}/cancel"
        f.move = f"/appointments/{target}/reschedule"

    f = SimpleNamespace(
        s=s,
        admin=admin,
        slot=slot,
        seed=seed,
        client=client,
        remote=remote,
        receipt=receipt,
    )
    s.app.state.config = replace(
        s.config, refunds_enabled=True, cashfree=client, refund_sandbox=True
    )
    try:
        yield f
    finally:
        s.app.state.config = s.config


def post(f, path, body, actor=None, key=None):
    return f.s.client.post(
        path,
        json={"intentConfirmed": True, **body},
        headers={
            "Cookie": "precure_session=" + (actor or f.s.user).token,
            "Idempotency-Key": key or str(uuid4()),
        },
    )


def request(f, action, amount=3000, actor=None, **extra):
    return post(
        f,
        "/payments/refunds",
        dict(action=action, appointmentId=f.id, amountPaise=amount, **extra),
        actor,
    )


def provider(f, ref, paise=3000, action="submit", actor=None):
    return post(
        f,
        f"/payments/refunds/{ref}/{action}",
        {"appointmentId": f.id, "amountPaise": paise},
        actor or f.admin,
    )


def send(f, ref, status, amount=30, invalid=False):
    raw = json.dumps(
        {
            "type": "REFUND_STATUS_WEBHOOK",
            "data": {"refund": f.receipt(ref, amount, status)},
        }
    ).encode()
    stamp = str(int(time.time() * 1000))
    sig = base64.b64encode(
        hmac.digest(f.client.secret.encode(), stamp.encode() + raw, "sha256")
    ).decode()
    return f.s.client.post(
        "/payments/cashfree/webhook-inbox",
        content=raw + (b" " if invalid else b""),
        headers={
            "Content-Type": "application/json",
            "x-webhook-timestamp": stamp,
            "x-webhook-signature": sig,
        },
    )


def totals(f):
    return f.s.db.execute(
        """SELECT count(*),coalesce(sum(p.amount_paise),0) FROM refunds r
        LEFT JOIN sandbox_refund_postings p ON r.id=p.refund_id WHERE appointment_id=%s""",
        (f.id,),
    ).fetchone()


def test_duplicate_cancel_and_idempotency_conflict(flow):
    f = flow
    f.seed()
    key = str(uuid4())

    def cancel(_):
        return post(f, f.cancel, {"amountPaise": 3000}, key=key)

    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(cancel, range(4)))
    assert [r.status_code for r in results] == [200] * 4
    assert len({r.json()["refundReference"] for r in results}) == 1
    assert results[0].json()["status"] == "INITIATED"
    assert post(f, f.cancel, {"amountPaise": 2999}, key=key).status_code == 409
    assert post(f, f.cancel, {"amountPaise": 3000}).status_code == 409
    assert totals(f) == (1, 0) and not f.remote.calls
    assert f.s.db.execute(
        "SELECT booked_count FROM slots WHERE id=%s", (f.old,)
    ).fetchone() == (0,)
    assert f.s.db.execute(
        "SELECT count(*) FROM outbox_messages WHERE event_key=%s",
        ("recovery:" + f.id + ":CANCEL",),
    ).fetchone() == (1,)


def test_reject_invalid_and_unconfirmed_requests(flow):
    f = flow
    f.seed()
    for patch in [
        {"amountPaise": True},
        {"intentConfirmed": False},
        {"intentConfirmed": 1},
        {"actorRole": "ADMIN"},
        {"amountPaise": 0.1},
    ]:
        assert post(f, f.cancel, {"amountPaise": 3000, **patch}).status_code == 422
    assert post(f, f.cancel, {"amountPaise": 3000}, key="abc").status_code == 422
    assert post(f, f.cancel, {"amountPaise": 3000}, f.s.other).status_code == 403
    assert post(f, f.cancel, {"amountPaise": 10000}).status_code == 409
    assert totals(f) == (0, 0)


@pytest.mark.parametrize(
    "state", ["COMPLETED", "CANCELLED", "CHECKED_IN", "PENDING_PAYMENT", "NO_SHOW"]
)
def test_invalid_visit_state(flow, state):
    f = flow
    f.seed()
    f.s.db.execute("UPDATE appointments SET status=%s WHERE id=%s", (state, f.id))
    assert post(f, f.cancel, {"amountPaise": 3000}).status_code == 409
    assert totals(f) == (0, 0)


def test_late_cancellation_requires_explicit_zero(flow):
    f = flow
    f.seed(late=True)
    assert post(f, f.cancel, {"amountPaise": 0}).status_code == 409
    assert (
        post(f, f.cancel, {"amountPaise": 3000, "acceptZeroRefund": True}).status_code
        == 409
    )
    assert (
        post(f, f.cancel, {"amountPaise": 0, "acceptZeroRefund": True}).json()["status"]
        == "ZERO_AUTOMATIC_REFUND"
    )
    assert totals(f) == (0, 0)


def test_late_exception_is_audited_and_branch_authorized(flow):
    f = flow
    f.seed(late=True)
    assert request(f, "LATE_EXCEPTION", actor=f.admin).status_code == 422
    for actor in (f.s.user, f.s.desk, f.s.away):
        assert (
            request(f, "LATE_EXCEPTION", actor=actor, reason="CLINIC_ERROR").status_code
            == 403
        )
    assert (
        request(f, "LATE_EXCEPTION", actor=f.admin, reason="CLINIC_ERROR").json()[
            "amountPaise"
        ]
        == 3000
    )
    assert f.s.db.execute(
        "SELECT actor_account_id,metadata_json->>'reason' FROM audit_events WHERE action='RECOVERY_LATE_EXCEPTION' AND target_id=%s",
        (f.id,),
    ).fetchall() == [(f.admin.account, "CLINIC_ERROR")]


def test_partial_then_only_exact_remaining_after_verified_success(flow):
    f = flow
    f.seed()
    assert (
        request(f, "PARTIAL", 3000, f.admin, reason="FEE_ADJUSTMENT").status_code == 409
    )
    first = request(f, "PARTIAL", 1001, f.admin, reason="FEE_ADJUSTMENT").json()[
        "refundReference"
    ]
    assert request(f, "REMAINDER", 1999, f.admin).status_code == 409
    assert provider(f, first, 1001).json()["status"] == "PENDING"
    assert totals(f) == (1, 0)
    assert send(f, first, "SUCCESS", 10.01).status_code == 200
    assert totals(f) == (1, 1001)
    assert (
        request(f, "PARTIAL", 200, f.admin, reason="FEE_ADJUSTMENT").status_code == 409
    )
    for price in [1998, 2000]:
        assert request(f, "REMAINDER", price, f.admin).status_code == 409
    second = request(f, "REMAINDER", 1999, f.admin).json()["refundReference"]
    f.remote.status = "SUCCESS"
    assert provider(f, second, 1999).json()["status"] == "SUCCESS"
    assert totals(f) == (2, 3000)
    assert request(f, "REMAINDER", 1, f.admin).status_code == 409


def test_sandbox_gate_and_signed_refund_replay(flow):
    f = flow
    f.seed()
    ref = post(f, f.cancel, {"amountPaise": 3000}).json()["refundReference"]
    assert provider(f, ref, actor=f.s.user).status_code == 403
    assert provider(f, ref, 2999).status_code == 409
    assert send(f, ref, "SUCCESS").status_code == 409
    config = f.s.app.state.config
    f.s.app.state.config = replace(config, refund_sandbox=False)
    assert (
        provider(f, ref).status_code == 503
        and send(f, ref, "SUCCESS").status_code == 503
    )
    assert not f.remote.calls
    f.s.app.state.config = config
    assert provider(f, ref).json()["status"] == "PENDING"
    assert send(f, ref, "SUCCESS", invalid=True).status_code == 401
    assert send(f, ref, "SUCCESS", 29).status_code == 409
    assert totals(f) == (1, 0)
    for status in ["SUCCESS", "SUCCESS", "CANCELLED", "ONHOLD"]:
        assert send(f, ref, status).status_code == 200
    assert totals(f) == (1, 3000)
    assert provider(f, ref).json()["status"] == "SUCCESS"
    assert [r.method for r in f.remote.calls] == ["POST", "GET"]


def test_timeout_and_failed_reconciliation_preserve_balance(flow):
    f = flow
    f.seed()
    ref = post(f, f.cancel, {"amountPaise": 3000}).json()["refundReference"]
    f.remote.timeout = True
    assert provider(f, ref).status_code == 503
    f.remote.timeout = False
    f.remote.status = "FAILED"
    assert provider(f, ref).json()["status"] == "REFUND_FAILED_RECONCILE"
    f.remote.status = "PENDING"
    assert provider(f, ref, action="sync").json()["status"] == "REFUND_FAILED_RECONCILE"
    assert totals(f) == (1, 0)
    f.remote.status = "SUCCESS"
    assert provider(f, ref, action="sync").json()["status"] == "SUCCESS"
    assert totals(f) == (1, 3000)
    assert [r.method for r in f.remote.calls] == ["POST", "GET", "GET", "GET"]


def test_late_capture_requires_full_admin_recovery(flow):
    f = flow
    f.seed(expired=True)
    assert post(f, f.cancel, {"amountPaise": 3000}).status_code == 409
    assert request(f, "LATE_CAPTURE", 2999, f.admin).status_code == 409
    assert request(f, "LATE_CAPTURE", 3000, f.admin).json()["status"] == "INITIATED"
    assert request(f, "LATE_CAPTURE", 3000, f.admin).status_code == 409
    assert totals(f) == (1, 0)


def mark(f):
    return post(
        f, "/staff/practitioners/unavailable", {"appointmentId": f.id}, f.s.desk
    )


def test_choice_race(flow):
    f = flow
    f.seed()
    new = f.slot()
    assert mark(f).json()["status"] == "PENDING_PATIENT_CHOICE"
    assert post(f, f.cancel, {"amountPaise": 3000}).status_code == 409
    with ThreadPoolExecutor(2) as pool:
        move = pool.submit(post, f, f.move, {"targetSlotId": str(new)})
        refund = pool.submit(request, f, "FULL_REFUND")
        assert sorted([move.result().status_code, refund.result().status_code]) == [
            200,
            409,
        ]
    moved = int(move.result().status_code == 200)
    assert totals(f) == (1 - moved, 0)
    assert f.s.db.execute(
        "SELECT booked_count FROM slots WHERE id=%s", (new,)
    ).fetchone() == (moved,)


def test_reschedule_full_slot_rolls_back_then_free_move(flow):
    f = flow
    f.seed()
    new = f.slot()
    assert mark(f).status_code == 200
    f.s.db.execute("UPDATE slots SET booked_count=1 WHERE id=%s", (new,))
    assert post(f, f.move, {"targetSlotId": str(new)}).status_code == 409
    f.s.db.execute("UPDATE slots SET booked_count=0 WHERE id=%s", (new,))
    assert (
        post(f, f.move, {"targetSlotId": str(new)}).json()["status"]
        == "FREE_RESCHEDULED"
    )
    assert request(f, "FULL_REFUND").status_code == 409
    assert totals(f) == (0, 0)


def test_due_choice_worker_restart_and_cash_safety(flow, monkeypatch):
    f = flow
    f.seed(cash=True)
    assert mark(f).status_code == 200

    def job():
        with psycopg.connect(
            **f.s.db.info.get_parameters(),
            password=f.s.db.info.password,
            autocommit=True,
        ) as db:
            db.execute("SET ROLE precure_worker")
            return tick(db)

    monkeypatch.delenv("PRECURE_LOCAL_REFUNDS", raising=False)
    with pytest.raises(RuntimeError):
        job()
    monkeypatch.setenv("PRECURE_LOCAL_REFUNDS", "1")
    assert not job()
    f.s.db.execute(
        "UPDATE recovery_choices SET due_at=now()-interval '1 second' WHERE appointment_id=%s",
        (f.id,),
    )
    assert post(f, f.move, {"targetSlotId": str(f.slot())}).status_code == 409
    assert job() and not job()
    assert totals(f) == (1, 0)
    assert f.s.db.execute(
        "SELECT status FROM refunds WHERE appointment_id=%s", (f.id,)
    ).fetchone() == ("AWAITING_PAYOUT_DETAILS",)
    assert not f.remote.calls


def test_concurrent_dispatch_and_identity_validation(flow):
    f = flow
    f.seed()
    assert mark(f).status_code == 200
    ref = request(f, "FULL_REFUND").json()["refundReference"]
    assert provider(f, ref, action="sync").status_code == 409
    with ThreadPoolExecutor(4) as pool:
        replies = list(pool.map(lambda _: provider(f, ref), range(4)))
    assert [r.json()["status"] for r in replies] == ["PENDING"] * 4
    assert sorted(r.method for r in f.remote.calls) == ["GET"] * 3 + ["POST"]
    f.remote.ids[ref] = "123"
    assert send(f, ref, "SUCCESS").status_code == 409
    assert totals(f) == (1, 0)


def test_cancel_after_free_reschedule_preserves_new_capacity(flow):
    f = flow
    f.seed()
    new = f.slot()
    assert mark(f).status_code == 200
    assert post(f, f.move, {"targetSlotId": str(new)}).status_code == 200
    assert post(f, f.cancel, {"amountPaise": 3000}).json()["status"] == "INITIATED"
    assert f.s.db.execute(
        "SELECT booked_count,capacity_limit FROM slots WHERE id=%s", (new,)
    ).fetchone() == (0, 1)
