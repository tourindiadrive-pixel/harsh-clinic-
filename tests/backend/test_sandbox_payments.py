"""Real local HTTP/PG; intercept every outbound Cashfree request in process."""

import base64
import hmac
import json
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from itertools import count
from types import SimpleNamespace
from uuid import UUID, uuid4

import httpx
import pytest

from app.services.cashfree import Sandbox
from app.services.payments import expected_paise

DAYS = count(60)
WEBHOOK = "/payments/cashfree/webhook-inbox"


def post(s, path, body, actor=None, key=None):
    return s.client.post(
        path,
        json=body,
        headers={
            "Cookie": "precure_session=" + (actor or s.user).token,
            "Idempotency-Key": key or str(uuid4()),
        },
    )


def book(s, mode="CASHFREE_ONLINE_30"):
    data = s.slot(next(DAYS))
    hold = post(s, "/booking-holds", data)
    assert hold.status_code == 200
    slug = data.pop("branchId")
    result = post(
        s,
        f"/branches/{slug}/appointments",
        dict(
            data,
            holdId=hold.json()["hold_id"],
            durationMinutes=30,
            paymentMode=mode,
            rebookingAfter30DaysConsent=False,
        ),
    )
    assert result.status_code == 200
    return result.json()["paymentReference"]


@pytest.fixture
def gateway(service):
    s = service
    remote = SimpleNamespace(
        requests=[],
        status="ACTIVE",
        amount=30,
        wrong_ref=False,
        fail=False,
        captured=True,
        payment_id=str(secrets.randbits(100)),
        session=secrets.token_urlsafe(32),
    )

    def reply(req):
        remote.requests.append(req)
        assert req.url.host == "sandbox.cashfree.com" and req.url.scheme == "https"
        assert (
            req.headers["x-client-secret"] == client.secret
            and req.headers["x-client-id"] == client.client_id
        )
        assert req.headers["x-api-version"] == "2026-01-01"
        if remote.fail:
            raise httpx.ReadTimeout("not logged")
        if req.method == "POST":
            assert req.url.path == "/pg/orders"
            ref = json.loads(req.content)["order_id"]
        else:
            assert req.method == "GET"
            ref = req.url.path.split("/")[3]
        if getattr(remote, "confirm_second_sync", False) and len(remote.requests) == 3:
            remote.status = "PAID"
        if req.url.path.endswith("/payments"):
            return httpx.Response(
                200,
                json=[
                    {
                        "order_id": ref,
                        "payment_status": "SUCCESS",
                        "cf_payment_id": remote.payment_id,
                        "payment_currency": "INR",
                        "payment_amount": remote.amount,
                        "is_captured": remote.captured,
                    }
                ],
            )
        return httpx.Response(
            200,
            json={
                "order_id": "wrong" if remote.wrong_ref else ref,
                "order_status": remote.status,
                "order_amount": remote.amount,
                "order_currency": "INR",
                "payment_session_id": remote.session,
            },
        )

    client = Sandbox(
        secrets.token_hex(16),
        secrets.token_hex(32),
        "9000000000",
        httpx.MockTransport(reply),
    )
    s.app.state.config = replace(s.config, cashfree=client)
    try:
        yield SimpleNamespace(s=s, remote=remote, client=client, ref=book(s))
    finally:
        s.app.state.config = s.config


def start(g, **kwargs):
    return post(g.s, "/payments/attempts", {"paymentReference": g.ref}, **kwargs)


def sync(g):
    return post(g.s, f"/payments/{g.ref}/sync", {})


def state(g):
    response = g.s.client.get(
        f"/payments/{g.ref}/reconcile",
        headers={"Cookie": "precure_session=" + g.s.user.token},
    )
    assert response.status_code == 200
    return response.json()["status"]


def event(g, status="SUCCESS", order_amount=30, payment_amount=30):
    return json.dumps(
        {
            "type": f"PAYMENT_{status}_WEBHOOK",
            "data": {
                "order": {
                    "order_id": g.ref,
                    "order_amount": order_amount,
                    "order_currency": "INR",
                },
                "payment": {
                    "cf_payment_id": g.remote.payment_id,
                    "payment_status": status,
                    "is_captured": status == "SUCCESS",
                    "payment_amount": payment_amount,
                    "payment_currency": "INR",
                },
                "customer_details": {"customer_name": "Never store this"},
            },
        }
    ).encode()


def send(g, raw, sign=None, offset=0):
    stamp = str(int(time.time() * 1000) + offset)
    sig = base64.b64encode(
        hmac.digest(g.client.secret.encode(), stamp.encode() + (sign or raw), "sha256")
    ).decode()
    return g.s.client.post(
        WEBHOOK,
        content=raw,
        headers={
            "content-type": "application/json",
            "x-webhook-timestamp": stamp,
            "x-webhook-signature": sig,
        },
    )


def journal(g):
    return g.s.db.execute(
        """SELECT p.status,a.status,a.advance_paid_paise,h.status,w.booked_count,
            (SELECT count(*) FROM sandbox_captures WHERE attempt_id=p.id),
            (SELECT count(*) FROM outbox_messages WHERE event_key='sandbox-capture:'||p.id)
        FROM payment_attempts p JOIN appointments a ON a.id=p.entity_reference_id
        JOIN slot_holds h ON h.id=a.hold_id JOIN slots w ON w.id=h.slot_id WHERE provider_ref=%s""",
        (g.ref,),
    ).fetchone()


def test_gate_requires_explicit_sandbox_and_secrets(monkeypatch, service):
    for name in (
        "PRECURE_CASHFREE_ENABLED",
        "CASHFREE_ENV",
        "CASHFREE_SANDBOX_CLIENT_ID",
        "CASHFREE_SANDBOX_CLIENT_SECRET",
        "CASHFREE_SANDBOX_TEST_PHONE",
    ):
        monkeypatch.delenv(name, raising=False)
    assert Sandbox.configured() is None
    monkeypatch.setenv("PRECURE_CASHFREE_ENABLED", "1")
    monkeypatch.setenv("CASHFREE_ENV", "sandbox")
    assert Sandbox.configured() is None
    monkeypatch.setenv("CASHFREE_SANDBOX_CLIENT_ID", secrets.token_hex(12))
    monkeypatch.setenv("CASHFREE_SANDBOX_CLIENT_SECRET", secrets.token_hex(32))
    monkeypatch.setenv("CASHFREE_SANDBOX_TEST_PHONE", "9000000000")
    assert Sandbox.configured() is not None
    monkeypatch.setenv("CASHFREE_ENV", "production")
    assert Sandbox.configured() is None
    assert post(service, "/payments/example/sync", {}).status_code == 503


def test_exact_server_price_and_idempotency(gateway):
    g = gateway
    assert expected_paise(10005, "CASHFREE_ONLINE_30") == 3002
    key = str(uuid4())
    for used in [key, key, str(uuid4())]:
        response = start(g, key=used)
        assert (
            response.status_code == 200
            and response.json()["paymentSessionId"] == g.remote.session
        )
        assert response.json()["environment"] == "sandbox"
    first = g.remote.requests[0]
    assert [r.method for r in g.remote.requests] == ["POST", "GET", "GET"]
    assert all(r.url.path == "/pg/orders/" + g.ref for r in g.remote.requests[1:])
    UUID(first.headers["x-idempotency-key"])
    body = json.loads(first.content)
    assert (
        body["order_amount"] == 30
        and body["order_currency"] == "INR"
        and body["order_id"] == g.ref
    )
    assert set(body) == {
        "customer_details",
        "order_expiry_time",
        "order_amount",
        "order_id",
        "order_currency",
    }
    assert state(g) == "ACTIVE"
    assert g.s.db.execute(
        "SELECT raw_payload_json FROM payment_attempts WHERE provider_ref=%s", (g.ref,)
    ).fetchone() == (None,)
    g.ref = book(g.s, "CASHFREE_ONLINE_100")
    assert start(g, key=key).status_code == 409
    g.remote.amount = 100
    assert start(g).status_code == 200
    assert json.loads(g.remote.requests[-1].content)["order_amount"] == 100


def test_client_cannot_set_amount_or_use_another_patient(gateway):
    g = gateway
    assert start(g, actor=g.s.other).status_code == 404
    assert (
        post(
            g.s, "/payments/attempts", {"paymentReference": g.ref, "amount": 1}
        ).status_code
        == 422
    )
    assert (
        post(
            g.s, "/payments/attempts", {"paymentReference": g.ref}, key="bad"
        ).status_code
        == 422
    )
    assert not g.remote.requests


def test_timeout_recovery_keeps_one_order_identity(gateway):
    g = gateway
    g.remote.fail = True
    res = start(g)
    assert (
        res.status_code == 503
        and "not logged" not in res.text
        and state(g) == "INITIATING"
    )
    g.remote.fail = False
    assert start(g).status_code == 200
    assert g.remote.requests[0].content == g.remote.requests[1].content
    assert (
        g.remote.requests[0].headers["x-idempotency-key"]
        == g.remote.requests[1].headers["x-idempotency-key"]
    )


def test_provider_response_mismatch_never_settles(gateway):
    g = gateway
    g.remote.wrong_ref = True
    assert start(g).status_code == 502
    g.remote.wrong_ref = False
    g.remote.amount = 30.01
    assert start(g).status_code == 409
    assert state(g) == "INITIATING"
    assert journal(g)[-2:] == (0, 0)


def test_raw_signature_freshness_and_json_ambiguity(gateway):
    g = gateway
    assert start(g).status_code == 200
    raw = event(g)
    assert send(g, raw + b" ", sign=raw).status_code == 401
    assert send(g, raw, offset=-301000).status_code == 401
    assert send(g, raw, offset=301000).status_code == 401
    assert send(g, b"{bad", sign=raw).status_code == 401
    assert send(g, b'{"type":"x",' + raw[1:]).status_code == 422
    assert send(g, raw.replace(b"INR", b"USD")).status_code == 422
    assert state(g) == "ACTIVE"


@pytest.mark.parametrize(
    ("order", "payment", "status"),
    [
        (31, 31, 409),
        (30, 30.01, 409),
        (30, 29.999, 422),
        (30, True, 422),
        (30, "30", 422),
    ],
)
def test_amount_mismatch_rolls_back_inbox(gateway, order, payment, status):
    g = gateway
    assert start(g).status_code == 200
    assert (
        send(g, event(g, order_amount=order, payment_amount=payment)).status_code
        == status
    )
    assert journal(g) == ("ACTIVE", "PENDING_PAYMENT", 0, "ACTIVE", 0, 0, 0)
    assert send(g, event(g)).status_code == 200


def test_concurrent_replay_exactly_one_booking_and_capture(gateway):
    g = gateway
    assert start(g).status_code == 200
    raw = event(g)
    with ThreadPoolExecutor(6) as pool:
        assert list(pool.map(lambda _: send(g, raw).status_code, range(6))) == [200] * 6
    assert send(g, raw + b" ").status_code == 409
    assert journal(g) == ("SUCCESS", "CONFIRMED", 3000, "CONFIRMED", 1, 1, 1)
    assert g.s.db.execute(
        "SELECT payload_json,processed FROM webhook_inbox WHERE event_id=%s",
        (f"cf:{g.client.merchant}:{g.remote.payment_id}:SUCCESS",),
    ).fetchall() == [({"status": "SUCCESS"}, True)]
    assert start(g).status_code == 409
    g.remote.payment_id = str(secrets.randbits(100))
    assert send(g, event(g)).status_code == 409
    assert journal(g)[-2:] == (1, 1)


def test_failed_dropped_retry_success_then_stale_failure(gateway):
    g = gateway
    assert start(g).status_code == 200
    for kind, expected in [
        ("FAILED", "FAILED"),
        ("USER_DROPPED", "ABANDONED"),
        ("SUCCESS", "SUCCESS"),
        ("FAILED", "SUCCESS"),
    ]:
        g.remote.payment_id = str(secrets.randbits(100))
        assert send(g, event(g, kind)).status_code == 200
        assert state(g) == expected
        if expected != "SUCCESS":
            assert start(g).json()["paymentSessionId"] == g.remote.session
    assert journal(g) == ("SUCCESS", "CONFIRMED", 3000, "CONFIRMED", 1, 1, 1)


def test_sync_requires_paid_and_captured_and_deduplicates_webhook(gateway):
    g = gateway
    assert start(g).status_code == 200
    g.remote.status = "PAID"
    g.remote.captured = False
    assert sync(g).status_code == 409 and state(g) == "ACTIVE"
    g.remote.captured = True
    assert sync(g).json()["status"] == "SUCCESS"
    assert send(g, event(g)).status_code == 200
    g.remote.status = "ACTIVE"
    assert sync(g).json()["status"] == "SUCCESS"
    assert journal(g) == ("SUCCESS", "CONFIRMED", 3000, "CONFIRMED", 1, 1, 1)


def test_closed_order_cannot_be_reopened(gateway):
    g = gateway
    assert start(g).status_code == 200
    g.remote.status = "EXPIRED"
    assert sync(g).json()["status"] == "EXPIRED"
    g.remote.status = "ACTIVE"
    assert sync(g).json()["status"] == "EXPIRED" and start(g).status_code == 409


def test_late_capture_requires_recovery_without_overbooking(gateway):
    g = gateway
    assert start(g).status_code == 200
    slot = g.s.db.execute(
        """UPDATE slot_holds SET hold_expires_at=now()-interval '1 second'
          WHERE id=(SELECT hold_id FROM appointments WHERE payment_reference=%s) RETURNING slot_id""",
        (g.ref,),
    ).fetchone()[0]
    g.s.db.execute("UPDATE slots SET booked_count=capacity_limit WHERE id=%s", (slot,))
    for _ in range(2):
        assert send(g, event(g)).status_code == 200
    assert journal(g) == ("REFUND_REQUIRED", "PENDING_PAYMENT", 0, "ACTIVE", 1, 1, 1)
    assert state(g) == "REFUND_REQUIRED"


@pytest.mark.parametrize("confirmed", [False, True])
def test_chromium_ignores_checkout_success_without_server_evidence(gateway, confirmed):
    import os
    import subprocess

    g = gateway
    g.s.slot(next(DAYS))
    user = g.s.identity(f"sandbox-web-{int(confirmed)}")
    g.remote.confirm_second_sync = confirmed
    env = {k: os.environ[k] for k in ("HOME", "PATH")}
    env.update(
        PRECURE_LOCAL_API="1",
        VITE_FASTAPI_BASE_URL="/local-api",
        PRECURE_LOCAL_HTTP_PORT=str(g.s.client.base_url.port),
        VITE_CASHFREE_SANDBOX="1",
    )
    subprocess.run(
        [
            "node",
            "tests/backend/browser.mjs",
            "cashfree",
            "confirmed" if confirmed else "pending",
        ],
        input=user.token,
        text=True,
        check=True,
        env=env,
        timeout=70,
    )
    assert [r.method for r in g.remote.requests] == ["POST", "GET", "GET"] + (
        ["GET"] if confirmed else []
    )
    assert g.s.db.execute(
        "SELECT status,advance_paid_paise FROM appointments WHERE patient_id=%s",
        (user.patient,),
    ).fetchall() == [("CONFIRMED", 3000) if confirmed else ("PENDING_PAYMENT", 0)]


def test_capture_collision_rolls_back_slot_and_inbox(gateway):
    g = gateway
    assert start(g).status_code == 200
    g.remote.status = "PAID"
    assert sync(g).json()["status"] == "SUCCESS"
    g.ref = book(g.s)
    g.remote.status = "ACTIVE"
    assert start(g).status_code == 200
    # Force an append-only journal conflict after state updates. No partial writes.
    assert send(g, event(g)).status_code == 409
    assert journal(g) == ("ACTIVE", "PENDING_PAYMENT", 0, "ACTIVE", 0, 0, 0)
    assert g.s.db.execute(
        "SELECT count(*) FROM webhook_inbox WHERE event_id=%s",
        (f"cf:{g.client.merchant}:{g.remote.payment_id}:SUCCESS",),
    ).fetchone() == (0,)
    g.remote.payment_id = str(secrets.randbits(100))
    assert send(g, event(g)).status_code == 200
    assert journal(g) == ("SUCCESS", "CONFIRMED", 3000, "CONFIRMED", 1, 1, 1)


def test_unpublished_service_cannot_start_order(gateway):
    g = gateway
    sql = "UPDATE branch_services SET published=%s WHERE service_id=(SELECT id FROM services WHERE service_code='SRV-DIET-01')"
    try:
        g.s.db.execute(sql, (False,))
        assert start(g).status_code == 409
        assert not g.remote.requests
    finally:
        g.s.db.execute(sql, (True,))


def test_paid_capture_after_timeout_recovered_by_sync(gateway):
    g = gateway
    g.remote.fail = True
    assert start(g).status_code == 503
    g.remote.fail = False
    g.remote.status = "PAID"
    assert sync(g).json()["status"] == "SUCCESS"
    assert [r.method for r in g.remote.requests] == ["POST", "GET", "GET"]
    assert journal(g) == ("SUCCESS", "CONFIRMED", 3000, "CONFIRMED", 1, 1, 1)


def test_webhook_unknown_order_and_cross_merchant_denied(gateway):
    g = gateway
    assert send(g, event(g)).status_code == 404
    assert start(g).status_code == 200
    second = replace(g.client, client_id=secrets.token_hex(16))
    g.s.app.state.config = replace(g.s.config, cashfree=second)
    assert send(g, event(g)).status_code == 404
    assert sync(g).status_code == 409
    assert journal(g) == ("ACTIVE", "PENDING_PAYMENT", 0, "ACTIVE", 0, 0, 0)


def test_failed_then_expired_capture_recovery(gateway):
    g = gateway
    s = g.s
    s.app.state.config = replace(s.app.state.config, refunds_enabled=True)
    assert start(g).status_code == 200
    assert send(g, event(g, "FAILED")).status_code == 200
    target, hold = s.db.execute(
        "SELECT id,hold_id FROM appointments WHERE payment_reference=%s", (g.ref,)
    ).fetchone()
    admin = s.identity("late-recovery", "ADMIN")
    body = {
        "appointmentId": str(target),
        "amountPaise": 3000,
        "intentConfirmed": True,
        "action": "LATE_CAPTURE",
    }
    assert post(s, "/payments/refunds", body, admin).status_code == 409
    assert start(g).json()["paymentSessionId"] == g.remote.session
    s.db.execute(
        "UPDATE slot_holds SET hold_expires_at=now()-interval '1 minute' WHERE id=%s",
        (hold,),
    )
    g.remote.payment_id = str(secrets.randbits(90))
    assert send(g, event(g)).status_code == 200
    assert post(s, "/payments/refunds", body, admin).json()["status"] == "INITIATED"
    assert journal(g)[:5] == ("REFUND_REQUIRED", "CANCELLED", 0, "EXPIRED", 0)


def test_missing_capture_requires_matching_lookup_then_replays_offline(gateway):
    g = gateway
    assert start(g).status_code == 200
    message = json.loads(event(g))
    del message["data"]["payment"]["is_captured"]
    raw = json.dumps(message).encode()
    # An authorization alone and the wrong successful attempt are not enough.
    assert send(g, raw).status_code == 409
    g.remote.status = "PAID"
    original = g.remote.payment_id
    g.remote.payment_id = str(secrets.randbits(100))
    assert send(g, raw).status_code == 409
    g.remote.payment_id = original
    g.remote.fail = True
    assert send(g, raw).status_code == 503
    assert journal(g) == ("ACTIVE", "PENDING_PAYMENT", 0, "ACTIVE", 0, 0, 0)
    g.remote.fail = False
    assert send(g, raw).status_code == 200
    n = len(g.remote.requests)
    g.remote.fail = True
    assert send(g, raw).status_code == 200
    assert send(g, raw + b" ").status_code == 409
    assert len(g.remote.requests) == n
    assert journal(g) == ("SUCCESS", "CONFIRMED", 3000, "CONFIRMED", 1, 1, 1)


def test_strict_signature_headers_rejected_before_lookup(gateway):
    g = gateway
    assert start(g).status_code == 200
    raw = event(g)
    stamp = str(int(time.time() * 1000))
    sig = base64.b64encode(
        hmac.digest(g.client.secret.encode(), stamp.encode() + raw, "sha256")
    ).decode()
    headers = [
        ("content-type", "application/json"),
        ("x-webhook-timestamp", stamp),
        ("x-webhook-signature", sig),
    ]
    for invalid in [
        headers + [headers[1]],
        headers + [headers[2]],
        headers[:-1],
        headers[:-1] + [("x-webhook-signature", sig[:-1])],
    ]:
        assert g.s.client.post(WEBHOOK, content=raw, headers=invalid).status_code == 401
    assert len(g.remote.requests) == 1 and state(g) == "ACTIVE"
    assert send(g, raw).status_code == 200


def test_signed_contradictory_capture_and_currency_rejected(gateway):
    g = gateway
    assert start(g).status_code == 200
    for kind, patch, code in [
        ("SUCCESS", {"is_captured": False}, 422),
        ("SUCCESS", {"is_captured": 1}, 422),
        ("FAILED", {"is_captured": True}, 422),
        ("SUCCESS", {"order_currency": "USD"}, 409),
        ("SUCCESS", {"order_id": "PG000000_000000000000"}, 409),
    ]:
        payload = json.loads(event(g, kind))
        payload["data"]["payment"].update(patch)
        assert send(g, json.dumps(payload).encode()).status_code == code
        assert journal(g) == ("ACTIVE", "PENDING_PAYMENT", 0, "ACTIVE", 0, 0, 0)
    assert send(g, event(g)).status_code == 200


def test_create_conflict_recovers_only_original_order(gateway):
    g = gateway
    seen = []

    def responder(req):
        seen.append((req.method, req.url.path))
        if req.method == "POST":
            return httpx.Response(409, json={"order_id": "unrelated"})
        return httpx.Response(
            200,
            json={
                "order_id": g.ref,
                "order_currency": "INR",
                "order_amount": 30,
                "order_status": "ACTIVE",
                "payment_session_id": g.remote.session,
            },
        )

    client = replace(g.client, transport=httpx.MockTransport(responder))
    g.s.app.state.config = replace(g.s.config, cashfree=client)
    assert start(g).json()["paymentSessionId"] == g.remote.session
    assert seen == [("POST", "/pg/orders"), ("GET", "/pg/orders/" + g.ref)]
    assert journal(g) == ("ACTIVE", "PENDING_PAYMENT", 0, "ACTIVE", 0, 0, 0)


@pytest.mark.parametrize(
    ("body", "mime"),
    [
        (b"{}", "text/html"),
        (b" " * 524289, "application/json"),
        (b'{"order_amount":30,"order_amount":31}', "application/json"),
    ],
)
def test_bad_provider_response_keeps_recoverable_intent(gateway, body, mime):
    g = gateway
    client = replace(
        g.client,
        transport=httpx.MockTransport(
            lambda req: httpx.Response(
                200, content=body, headers={"content-type": mime}
            )
        ),
    )
    g.s.app.state.config = replace(g.s.config, cashfree=client)
    assert start(g).status_code == 502
    assert journal(g) == ("INITIATING", "PENDING_PAYMENT", 0, "ACTIVE", 0, 0, 0)
    g.s.app.state.config = replace(g.s.config, cashfree=g.client)
    assert sync(g).json()["status"] == "ACTIVE"
    assert [req.method for req in g.remote.requests] == ["GET"]


def test_paid_lookup_checks_payment_independently(gateway):
    g = gateway
    assert start(g).status_code == 200
    payment = {
        "order_id": g.ref,
        "cf_payment_id": g.remote.payment_id,
        "payment_status": "SUCCESS",
        "is_captured": True,
        "payment_amount": 30,
        "payment_currency": "INR",
    }

    def responder(req):
        if req.url.path.endswith("/payments"):
            return httpx.Response(200, json=rows)
        return httpx.Response(
            200,
            json={
                "order_id": g.ref,
                "order_status": "PAID",
                "order_currency": "INR",
                "order_amount": 30,
            },
        )

    client = replace(g.client, transport=httpx.MockTransport(responder))
    g.s.app.state.config = replace(g.s.config, cashfree=client)
    for rows, expected in [
        ([dict(payment, payment_amount=30.01)], 409),
        ([dict(payment, order_amount=29)], 409),
        ([payment, payment], 409),
        ([payment, dict(payment, order_id="other")], 502),
        ([dict(payment, is_captured="true")], 409),
    ]:
        assert sync(g).status_code == expected
        assert journal(g) == ("ACTIVE", "PENDING_PAYMENT", 0, "ACTIVE", 0, 0, 0)
    rows = [payment]
    assert sync(g).json()["status"] == "SUCCESS"
    assert journal(g) == ("SUCCESS", "CONFIRMED", 3000, "CONFIRMED", 1, 1, 1)


def test_sync_and_webhook_race_post_once(gateway):
    g = gateway
    assert start(g).status_code == 200
    g.remote.status = "PAID"
    raw = event(g)
    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(lambda i: send(g, raw) if i % 2 else sync(g), range(4)))
    assert [r.status_code for r in results] == [200] * 4
    assert all(r.json()["bookingStatus"] == "CONFIRMED" for r in results[::2])
    assert journal(g) == ("SUCCESS", "CONFIRMED", 3000, "CONFIRMED", 1, 1, 1)


def test_terminated_then_late_payment_never_reopens(gateway):
    g = gateway
    assert start(g).status_code == 200
    g.remote.status = "TERMINATED"
    assert sync(g).json()["status"] == "TERMINATED"
    g.remote.status = "ACTIVE"
    assert sync(g).json()["status"] == "TERMINATED"
    assert start(g).status_code == 409
    g.remote.status = "PAID"
    assert sync(g).json()["status"] == "REFUND_REQUIRED"
    assert send(g, event(g)).status_code == 200
    assert journal(g) == ("REFUND_REQUIRED", "PENDING_PAYMENT", 0, "ACTIVE", 0, 1, 1)


def test_reconcile_merchant_binding_and_disabled_provider(gateway):
    g = gateway
    assert start(g).status_code == 200
    g.s.app.state.config = replace(
        g.s.config, cashfree=replace(g.client, client_id=secrets.token_hex(16))
    )
    assert (
        g.s.client.get(
            f"/payments/{g.ref}/reconcile",
            headers={"Cookie": "precure_session=" + g.s.user.token},
        ).status_code
        == 409
    )
    g.s.app.state.config = g.s.config
    assert state(g) == "ACTIVE"
    assert sync(g).status_code == 503 and start(g).status_code == 503
    assert len(g.remote.requests) == 1
