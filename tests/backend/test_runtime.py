import base64
import hmac
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC
from uuid import UUID, uuid4


def headers(user=None, key=None):
    result = {}
    if user:
        result["Cookie"] = "precure_session=" + user.token
    if key:
        result["Idempotency-Key"] = key
    return result


def post(s, path, body, user=None, key=None):
    return s.client.post(path, json=body, headers=headers(user, key or str(uuid4())))


def test_flags_and_validation(service):
    s = service
    try:
        s.app.state.config = replace(s.config, enabled=False)
        assert s.client.get("/branches").status_code == 503
    finally:
        s.app.state.config = s.config
    response = post(s, "/booking-holds", {"private": "not echoed"})
    assert response.status_code == 422
    assert "not echoed" not in response.text
    assert UUID(response.json()["request_id"]) == UUID(response.headers["X-Request-ID"])
    assert response.headers["Cache-Control"] == "no-store"
    assert (
        s.client.post(
            "/booking-holds", json={}, headers={"Origin": "https://external.invalid"}
        ).status_code
        == 403
    )
    assert post(s, "/booking-holds", {"data": "a" * 17000}).status_code == 413


def test_catalogue(service):
    s = service
    assert len(s.client.get("/branches").json()) == 2
    assert [
        x["service_code"]
        for x in s.client.get("/branches/jhotwara-clinic/catalogue").json()
    ] == ["SRV-DIET-01"]
    assert s.client.get("/branches/vaishali-nagar-centre/catalogue").json() == []
    assert s.client.get("/branches/absent/catalogue").status_code == 404


def test_sessions(service):
    s = service
    assert s.client.get("/auth/session").status_code == 401
    assert s.client.get("/auth/session", headers=headers(s.old)).status_code == 401
    actor = s.identity("revoked")
    assert (
        s.client.get("/auth/session", headers=headers(actor)).json()["memberships"][0][
            "role"
        ]
        == "PATIENT"
    )
    s.db.execute(
        "UPDATE sessions SET revoked_at=now() WHERE account_id=%s", (actor.account,)
    )
    assert s.client.get("/auth/session", headers=headers(actor)).status_code == 401


def test_rls_and_identity(service):
    s = service
    body = s.slot(6)
    assert post(s, "/booking-holds", body).status_code == 401
    assert (
        post(s, "/booking-holds", dict(body, actorRole="ADMIN"), s.user).status_code
        == 422
    )
    assert post(s, "/booking-holds", body, s.desk).status_code == 403
    assert (
        post(
            s, "/booking-holds", dict(body, branchId="vaishali-nagar-centre"), s.user
        ).status_code
        == 403
    )
    assert (
        post(s, "/booking-holds", dict(body, serviceId="HIDDEN"), s.user).status_code
        == 409
    )
    assert post(s, "/booking-holds", body, s.user, "bad").status_code == 422
    assert (
        s.client.post("/booking-holds", json=body, headers=headers(s.user)).status_code
        == 422
    )
    body["patientId"] = str(s.other.patient)
    assert post(s, "/booking-holds", body, s.user).status_code == 403
    s.db.execute(
        "INSERT INTO family_grants(primary_patient_id,dependent_patient_id,relationship,consent_recorded) VALUES (%s,%s,'test',true)",
        (s.user.patient, s.other.patient),
    )
    assert post(s, "/booking-holds", body, s.user, "family-01").status_code == 200
    s.db.execute(
        "UPDATE family_grants SET consent_recorded=false WHERE primary_patient_id=%s",
        (s.user.patient,),
    )
    assert post(s, "/booking-holds", body, s.user, "family-01").status_code == 403


def booking(body, hold):
    return {
        **{k: v for k, v in body.items() if k != "branchId"},
        "holdId": hold,
        "durationMinutes": 30,
        "paymentMode": "CASHFREE_ONLINE_30",
        "rebookingAfter30DaysConsent": False,
    }


def test_t01_twenty_parallel_http_requests(service):
    s = service
    body = s.slot(5)
    path = "/branches/jhotwara-clinic/appointments"
    assert any(
        x["remaining_capacity"] == 1
        for x in s.client.get("/branches/jhotwara-clinic/availability").json()
    )
    with ThreadPoolExecutor(20) as pool:
        holds = list(
            pool.map(
                lambda i: post(s, "/booking-holds", body, s.user if i % 2 else s.other),
                range(20),
            )
        )
        assert sorted(x.status_code for x in holds) == [200] + [409] * 19
        winner = next(i for i, x in enumerate(holds) if x.status_code == 200)
        actor = s.user if winner % 2 else s.other
        other = s.other if winner % 2 else s.user
        order = booking(body, holds[winner].json()["hold_id"])
        assert post(s, path, order, other).status_code == 409
        responses = list(
            pool.map(lambda i: post(s, path, order, actor, f"booking-{i}"), range(20))
        )
    assert sorted(x.status_code for x in responses) == [200] + [409] * 19
    i = next(i for i, x in enumerate(responses) if x.status_code == 200)
    data = responses[i].json()
    assert data["status"] == "PENDING_PAYMENT"
    assert post(s, path, order, actor, f"booking-{i}").json() == data
    assert (
        post(
            s,
            path,
            dict(order, paymentMode="CASHFREE_ONLINE_100"),
            actor,
            f"booking-{i}",
        ).json()["code"]
        == "IDEMPOTENCY_BODY_MISMATCH"
    )
    assert s.db.execute(
        "SELECT count(*) FROM appointments WHERE hold_id=%s", (order["holdId"],)
    ).fetchone() == (1,)
    assert s.db.execute(
        "SELECT count(*) FROM outbox_messages WHERE event_type='BOOKING_REQUESTED' AND event_key=%s",
        (f"BOOKING_REQUESTED:{data['appointmentId']}:1",),
    ).fetchone() == (1,)
    assert (
        s.client.get(
            "/appointments/" + data["appointmentId"], headers=headers(other)
        ).status_code
        == 404
    )
    assert (
        s.client.get(
            "/appointments/" + data["appointmentId"], headers=headers(actor)
        ).json()["status"]
        == "PENDING_PAYMENT"
    )
    ref = "/payments/" + data["paymentReference"] + "/reconcile"
    assert s.client.get(ref, headers=headers(other)).status_code == 404
    assert s.client.get(ref, headers=headers(actor)).json()["status"] == "UNKNOWN"


def test_expired_hold_and_replay(service):
    s = service
    body = s.slot(3)
    with ThreadPoolExecutor(4) as pool:
        results = list(
            pool.map(
                lambda _: post(s, "/booking-holds", body, s.user, "same-key-03"),
                range(4),
            )
        )
    assert all(x.status_code == 200 and x.json() == results[0].json() for x in results)
    hold = results[0].json()["hold_id"]
    s.db.execute(
        "UPDATE slot_holds SET hold_expires_at=now()-interval '1 minute' WHERE id=%s",
        (hold,),
    )
    assert (
        post(
            s, "/branches/jhotwara-clinic/appointments", booking(body, hold), s.user
        ).status_code
        == 409
    )
    assert post(s, "/booking-holds", body, s.other, "same-key-03").status_code == 200


def test_queue_branch_and_one_atomic_change(service):
    s = service
    path = f"/staff/queue/{s.waiting}/transition"
    checkin = f"/appointments/{s.waiting}/check-in"
    body = {"fromState": "WAITING", "toState": "CHECKED_IN"}
    for actor in (s.user, s.away):
        assert post(s, checkin, body, actor).status_code == 403
    assert post(s, checkin, body, s.desk).json() == {
        "state": "CHECKED_IN",
        "version": 2,
    }
    assert post(s, path, dict(body, toState="COMPLETED"), s.desk).status_code == 409
    with ThreadPoolExecutor(2) as pool:
        calls = list(
            pool.map(
                lambda _: post(
                    s, path, {"fromState": "CHECKED_IN", "toState": "CALLED"}, s.desk
                ),
                range(2),
            )
        )
    assert sorted(r.status_code for r in calls) == [200, 409]
    assert s.db.execute(
        "SELECT state,version FROM queue_entries WHERE appointment_id=%s", (s.waiting,)
    ).fetchone() == ("CALLED", 3)
    assert s.db.execute(
        "SELECT count(*) FROM outbox_messages WHERE event_type='QUEUE_CHANGED'"
    ).fetchone() == (2,)
    assert s.db.execute(
        "SELECT count(*) FROM audit_events WHERE action='QUEUE'"
    ).fetchone() == (2,)


def test_completed_review_consent_and_uniqueness(service):
    s = service
    body = {
        "appointmentId": s.done,
        "rating": 1,
        "comment": "Synthetic review",
        "consentPublicReview": False,
    }

    def send(data, user=s.user, key=None):
        return post(s, "/patient/feedback", data, user, key)

    assert send(body, s.other).status_code == 404
    assert send(dict(body, appointmentId=s.waiting)).status_code == 409
    assert send(dict(body, rating=True)).status_code == 422
    for _ in range(2):
        assert send(body, key="feedback-01").json() == {"status": "PENDING"}
    assert send(body).status_code == 409
    assert s.db.execute(
        "SELECT rating,consent_public_review,moderation_status FROM patient_reviews"
    ).fetchall() == [(1, False, "PENDING")]


def test_private_reports_fail_closed(service):
    s = service
    order = s.db.execute(
        """INSERT INTO diagnostic_orders(branch_id,patient_id,lab_resource_id,order_number,collection_window_at,
      payment_mode,payment_reference,amount_paise,paid_paise) VALUES (%s,%s,%s,'test',now(),'ONLINE','test',500,0) RETURNING id""",
        (s.a, s.user.patient, s.practitioner),
    ).fetchone()[0]
    sample = s.db.execute(
        "INSERT INTO laboratory_samples(diagnostic_order_id,barcode,stage) VALUES (%s,'test','RELEASED') RETURNING id",
        (order,),
    ).fetchone()[0]
    path = f"/reports/{sample}/download"
    assert s.client.get(path, headers=headers(s.user)).status_code == 404
    s.db.execute("UPDATE diagnostic_orders SET status='RELEASED' WHERE id=%s", (order,))
    assert s.client.get(path, headers=headers(s.other)).status_code == 404
    assert (
        s.client.get(path, headers=headers(s.user)).json()["code"]
        == "PRIVATE_STORAGE_DISABLED"
    )


def test_invoice_and_refund_scoped_read(service):
    s = service
    path = f"/appointments/{s.done}/billing"
    s.db.execute(
        """INSERT INTO invoices(branch_id,invoice_number,invoice_type,entity_id,total_paise,tax_snapshot_json,consultation_appointment_id)
       VALUES (%s,'T1','CONSULTATION_INVOICE',%s,10000,'{}',%s)""",
        (s.a, s.done, s.done),
    )
    s.db.execute(
        "INSERT INTO refunds(appointment_id,refund_reference,amount_paise) VALUES (%s,'test',1000)",
        (s.done,),
    )
    assert s.client.get(path, headers=headers(s.other)).status_code == 404
    assert s.client.get(path, headers=headers(s.user)).json() == {
        "consultationInvoices": [{"total_paise": 10000}],
        "refunds": [{"amount_paise": 1000, "status": "INITIATED"}],
    }


def test_mock_webhook_raw_signature_and_replay(service):
    s = service
    path = "/payments/cashfree/webhook-inbox"
    raw = b'{"event_id":"mock-order-1", "event_type":"PAYMENT_SUCCESS_WEBHOOK"}'

    def send(payload, stamp=None, sign=None):
        stamp = stamp or str(int(time.time() * 1000))
        sig = base64.b64encode(
            hmac.digest(
                s.config.mock_inbox_key, stamp.encode() + (sign or payload), "sha256"
            )
        ).decode()
        return s.client.post(
            path,
            content=payload,
            headers={
                "content-type": "application/json",
                "x-webhook-signature": sig,
                "x-webhook-timestamp": stamp,
            },
        )

    try:
        s.app.state.config = replace(s.config, mock_inbox_key=None)
        assert send(raw).status_code == 503
    finally:
        s.app.state.config = s.config
    assert send(raw, "1000000000000").status_code == 401
    assert send(raw + b" ", sign=raw).status_code == 401
    assert send(b"{}").status_code == 422
    for _ in range(2):
        assert send(raw).json() == {"status": "RECEIVED"}
    assert send(raw + b" ").status_code == 409
    assert s.db.execute("SELECT provider,processed FROM webhook_inbox").fetchall() == [
        ("MOCK_CASHFREE", False)
    ]
    assert s.db.execute(
        "SELECT count(*) FROM payment_attempts WHERE provider_ref='mock-order-1'"
    ).fetchone() == (0,)


def test_disabled_provider_and_protected_routes(service):
    s = service
    for path in (
        "auth/google/start",
        "auth/register",
        "payments/attempts",
        "payments/refunds",
        "notifications/send",
        "admin/campaigns/approve",
        "mcp",
        "clinical/encounters",
        "pos/settle",
        "pos/registers/close",
        "staff/practitioners/unavailable",
        "branches/test/diagnostic-orders",
        "lab/orders/test/released",
        "appointments/test/cancel",
        "appointments/test/reschedule",
        "invoices/test/credit-note",
    ):
        response = post(s, "/" + path, {}, s.desk)
        assert (
            response.status_code == 503
            and response.json()["code"] == "FEATURE_DISABLED_FAIL_CLOSED"
        )
    assert s.client.get("/branches/test/queue/stream").status_code == 401
    assert s.client.get("/crm/patients").status_code == 503


def test_t19_inquiry_replay_and_quota(service):
    s = service
    body = {
        "branchId": "jhotwara-clinic",
        "fullName": "Synthetic Name",
        "phone": "9000000000",
        "topic": "GENERAL",
        "message": "Synthetic request",
        "consentToContact": True,
    }

    def send(data, key=None):
        return post(s, "/support/inquiries", data, key=key)

    assert send(dict(body, consentToContact=False)).status_code == 422
    assert send(dict(body, phone="invalid")).status_code == 422
    result = send(body, "inquiry-test")
    assert result.status_code == 200 and result.json()["status"] == "RECEIVED"
    assert send(body, "inquiry-test").json() == result.json()
    assert (
        send(dict(body, message="Changed question"), "inquiry-test").status_code == 409
    )
    assert s.db.execute(
        "SELECT count(*) FROM support_inquiries WHERE id=%s",
        (result.json()["receipt"],),
    ).fetchone() == (1,)
    assert s.db.execute(
        "SELECT count(*) FROM outbox_messages WHERE event_key=%s",
        ("INQUIRY_RECEIVED:" + result.json()["receipt"] + ":1",),
    ).fetchone() == (1,)
    # Reset fixture counters between scenarios. Only new requests consume quota.
    with s.db.transaction():
        s.db.execute("UPDATE inquiry_quota SET attempts=0")
    for i in range(5):
        assert send(dict(body, message=f"Synthetic request {i}")).status_code == 200
    assert send(body).status_code == 429
    s.db.execute("UPDATE inquiry_quota SET attempts=0")


def test_rollback_when_outbox_unavailable(service):
    s = service
    data = {
        "branchId": "jhotwara-clinic",
        "fullName": "Synthetic Test",
        "phone": "9000000000",
        "topic": "GENERAL",
        "message": "Rollback this request",
        "consentToContact": True,
    }
    before = s.db.execute("SELECT count(*) FROM support_inquiries").fetchone()
    s.db.execute("REVOKE INSERT ON outbox_messages FROM precure_api")
    try:
        response = post(s, "/support/inquiries", data, key="rollback-id")
        assert response.status_code == 503 and "INSERT" not in response.text
        assert (
            s.db.execute("SELECT count(*) FROM support_inquiries").fetchone() == before
        )
    finally:
        s.db.execute("GRANT INSERT ON outbox_messages TO precure_api")
    assert post(s, "/support/inquiries", data, key="rollback-id").status_code == 200


def test_chromium_vite_fastapi_postgres(service):
    import os
    import subprocess
    from datetime import datetime
    from zoneinfo import ZoneInfo

    s = service
    now = datetime.now(UTC)
    s.slot(1 + (now.astimezone(ZoneInfo("Asia/Kolkata")).date() - now.date()).days)
    user = s.identity("browser")
    env = {k: os.environ[k] for k in ("PATH", "HOME")}
    env.update(
        PRECURE_LOCAL_API="1",
        PRECURE_LOCAL_HTTP_PORT=str(s.client.base_url.port),
        VITE_FASTAPI_BASE_URL="/local-api",
    )
    subprocess.run(
        ["node", "tests/backend/browser.mjs"],
        input=user.token,
        text=True,
        check=True,
        env=env,
        timeout=70,
    )
    assert s.db.execute(
        "SELECT count(*) FROM support_inquiries WHERE full_name='Synthetic Browser'"
    ).fetchone() == (1,)
    assert s.db.execute(
        "SELECT status,advance_paid_paise FROM appointments WHERE patient_id=%s",
        (user.patient,),
    ).fetchall() == [("PENDING_PAYMENT", 0)]


def test_staff_summary_branch_scope(service):
    s = service
    path = "/branches/jhotwara-clinic/queue/summary"
    assert s.client.get(path, headers=headers(s.away)).status_code == 403
    assert s.client.get(path, headers=headers(s.user)).status_code == 403
    rows = s.client.get(path, headers=headers(s.desk)).json()
    assert sum(row["count"] for row in rows) == 1
    assert all(set(row) == {"state", "count"} for row in rows)


def test_worker_lease_fencing_and_retry_exhaustion(service):
    import psycopg

    from app.workers.outbox import claim, finish

    s = service

    def add(key):
        s.db.execute(
            """INSERT INTO outbox_messages(event_type,payload_json,event_key,next_attempt_at)
                     VALUES ('LOCAL_TEST','{}',%s,now()-interval '5 days')""",
            (key,),
        )

    add("lease-1")

    def connect():
        c = psycopg.connect(
            **s.db.info.get_parameters(), password=s.db.info.password, autocommit=True
        )
        c.execute("SET ROLE precure_worker")
        return c

    with connect() as first, connect() as second:
        with first.transaction():
            first.execute(
                "SELECT id FROM outbox_messages WHERE event_key='lease-1' FOR UPDATE"
            )
            add("lease-2")
            skipped = claim(second)
            assert skipped["event_key"] == "lease-2"
            assert finish(second, skipped, accepted=True)
        stale = claim(first)
        assert stale["event_key"] == "lease-1"
        s.db.execute(
            "UPDATE outbox_messages SET lease_until=now()-interval '1 second' WHERE id=%s",
            (stale["id"],),
        )
        retry = claim(second)
        assert (
            retry["event_key"] == stale["event_key"]
            and retry["lease"] != stale["lease"]
        )
        assert not finish(first, stale, accepted=True)
        assert finish(second, retry, accepted=False)
        s.db.execute(
            "UPDATE outbox_messages SET attempts=5,next_attempt_at=now()-interval '1 day' WHERE id=%s",
            (retry["id"],),
        )
        assert claim(first) is None
        assert s.db.execute(
            "SELECT reason FROM worker_dead_letters WHERE event_id=%s", (retry["id"],)
        ).fetchone() == ("RETRY_EXHAUSTED",)


def test_reconciliation_requires_matching_paise(service):
    s = service
    body = s.slot(7)
    held = post(s, "/booking-holds", body, s.user).json()
    result = post(
        s,
        "/branches/jhotwara-clinic/appointments",
        booking(body, held["hold_id"]),
        s.user,
    ).json()
    ref = result["paymentReference"]
    s.db.execute(
        """INSERT INTO payment_attempts(entity_reference_id,provider_ref,amount_paise,status)
                 VALUES (%s,%s,2999,'SUCCESS')""",
        (result["appointmentId"], ref),
    )
    path = f"/payments/{ref}/reconcile"
    assert (
        s.client.get(path, headers=headers(s.user)).json()["code"]
        == "PAYMENT_AMOUNT_MISMATCH"
    )
    s.db.execute(
        "UPDATE payment_attempts SET amount_paise=3000 WHERE provider_ref=%s", (ref,)
    )
    assert s.client.get(path, headers=headers(s.user)).json() == {
        "paymentReference": ref,
        "status": "SUCCESS",
        "bookingStatus": "PENDING_PAYMENT",
    }


def test_server_rejects_changed_price_and_wrong_resource(service):
    s = service
    body = s.slot(8)
    held = post(s, "/booking-holds", body, s.user).json()
    path = "/branches/jhotwara-clinic/appointments"
    req = booking(body, held["hold_id"])
    assert post(s, path, dict(req, practitionerId="other"), s.user).status_code == 409
    assert (
        post(
            s, path, dict(req, paymentMode="OFFLINE_AUTHORIZED_CASH"), s.user
        ).status_code
        == 422
    )
    try:
        s.db.execute(
            "UPDATE services SET price_paise=11000 WHERE service_code='SRV-DIET-01'"
        )
        assert post(s, path, req, s.user).status_code == 409
    finally:
        s.db.execute(
            "UPDATE services SET price_paise=10000 WHERE service_code='SRV-DIET-01'"
        )
    assert s.db.execute(
        "SELECT count(*) FROM appointments WHERE hold_id=%s", (held["hold_id"],)
    ).fetchone() == (0,)


def test_same_patient_two_authorized_accounts_cannot_duplicate_hold(service):
    s = service
    body = s.slot(9)
    s.db.execute(
        "UPDATE slots SET capacity_limit=2 WHERE start_at=%s", (body["slotStartIso"],)
    )
    guardian = s.identity("guardian")
    s.db.execute(
        "INSERT INTO family_grants(primary_patient_id,dependent_patient_id,relationship,consent_recorded) VALUES (%s,%s,'test',true)",
        (guardian.patient, s.user.patient),
    )
    assert (
        post(
            s, "/booking-holds", dict(body, patientId=str(s.user.patient)), guardian
        ).status_code
        == 200
    )
    assert post(s, "/booking-holds", body, s.user).json()["code"] == "EXISTING_HOLD"
    assert post(s, "/booking-holds", body, s.other).status_code == 200
