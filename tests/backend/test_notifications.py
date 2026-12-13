"""Dry-run only: loopback FastAPI and disposable PostgreSQL. Never provide destinations."""

import secrets
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
from types import SimpleNamespace
from uuid import uuid4

import psycopg
import pytest

from app.services.brevo import Result
from app.workers.notifications import complete, tick
from app.workers.outbox import claim, finish

SEND = "/notifications/send"
PREF = "/notifications/preferences"


@pytest.fixture
def notify(service, monkeypatch):
    s = service
    db = s.db

    def one(sql, *args):
        return db.execute(sql, args).fetchone()[0]

    patient = s.identity(secrets.token_hex(9))
    code = secrets.token_hex(10)
    visit = one(
        """INSERT INTO appointments(org_id,branch_id,patient_id,practitioner_id,booking_code,slot_start_at,status,
          payment_mode,payment_reference,amount_paise,advance_paid_paise)
          SELECT org_id,id,%s,%s,%s,now()+interval '45 minutes','CONFIRMED','ONLINE',%s,10000,0 FROM branches WHERE id=%s RETURNING id""",
        patient.patient,
        s.practitioner,
        code,
        code,
        s.a,
    )
    f = SimpleNamespace(s=s, patient=patient, visit=visit, db=db, one=one)

    @contextmanager
    def worker():
        with psycopg.connect(
            **db.info.get_parameters(), password=db.info.password, autocommit=True
        ) as conn:
            conn.execute("SET ROLE precure_worker")
            yield conn

    f.worker = worker
    f.cmd = {
        "branchId": "jhotwara-clinic",
        "appointmentId": str(visit),
        "channel": "EMAIL",
        "template": "CONFIRMATION",
        "intentConfirmed": True,
    }
    s.app.state.config = replace(s.config, notification_mode="dry-run")
    monkeypatch.setenv("PRECURE_NOTIFICATION_MODE", "dry-run")
    try:
        yield f
    finally:
        s.app.state.config = s.config
        db.execute("DELETE FROM notification_templates WHERE branch_id=%s", (s.a,))
        db.execute(
            """UPDATE outbox_messages SET next_attempt_at=now()+interval '2 days' WHERE state='PENDING'
         AND id IN (SELECT event_id FROM notification_intents WHERE appointment_id=%s)""",
            (visit,),
        )


def post(f, cmd=None, *, actor=None, key=None, path=SEND):
    return f.s.client.post(
        path,
        json=f.cmd if cmd is None else cmd,
        headers={
            "Cookie": "precure_session=" + (actor or f.s.desk).token,
            "Idempotency-Key": key or str(uuid4()),
        },
    )


def consent(f, allowed=True, purpose="APPOINTMENT", actor=None, channel=None):
    return post(
        f,
        {
            "branchId": "jhotwara-clinic",
            "intentConfirmed": True,
            "channel": channel or f.cmd["channel"],
            "purpose": purpose,
            "optedIn": allowed,
        },
        actor=actor or f.patient,
        path=PREF,
    )


def review(f, *, owner=True, provider=True, threshold=None):
    f.db.execute(
        """INSERT INTO notification_templates(branch_id,channel,template,owner_reviewed,provider_reviewed,delay_threshold)
        VALUES (%s,%s,%s,%s,%s,%s)""",
        (f.s.a, f.cmd["channel"], f.cmd["template"], owner, provider, threshold),
    )


def prepare(f):
    review(f)
    assert consent(f).json()["status"] == "OPTED_IN"


def queue(f):
    r = post(f)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "QUEUED" and r.json()["mode"] == "dry-run"
    return f.one(
        "SELECT event_id FROM notification_intents WHERE id=%s", r.json()["intentId"]
    )


def status(f, event):
    return f.db.execute(
        "SELECT state,attempts FROM outbox_messages WHERE id=%s", (event,)
    ).fetchone()


def run(f, sink=None):
    with f.worker() as db:
        return tick(db, adapter=sink)


class Recorder:
    def __init__(self, *outcomes):
        self.calls = []
        self.results = iter(outcomes)

    def record(self, channel, msg):
        self.calls.append((channel, msg))
        result = next(self.results, Result.SIMULATED)
        if isinstance(result, Exception):
            raise result
        return result

    def email(self, msg):
        return self.record("EMAIL", msg)

    def sms(self, msg):
        return self.record("SMS", msg)

    def whatsapp(self, msg):
        return self.record("WHATSAPP", msg)


@pytest.mark.parametrize("channel", ["EMAIL", "SMS", "WHATSAPP"])
def test_notifications_channel_consent_and_routing(notify, channel):
    f = notify
    f.cmd["channel"] = channel
    review(f)
    assert post(f).status_code == 409
    assert (
        consent(f, channel="EMAIL" if channel != "EMAIL" else "SMS").status_code == 200
    )
    assert consent(f, purpose="RECALL").status_code == 200
    assert consent(f, actor=f.s.other).status_code == 200
    assert post(f).status_code == 409
    assert consent(f).status_code == 200
    event = queue(f)
    sink = Recorder()
    assert run(f, sink) == "DRY_RUN_ACCEPTED"
    assert run(f, sink) is None
    assert status(f, event) == ("DRY_RUN_ACCEPTED", 1)
    assert len(sink.calls) == 1 and sink.calls[0][0] == channel
    msg = sink.calls[0][1]
    assert msg.event_key.startswith("notify:") and msg.template == "CONFIRMATION"
    assert f.one("SELECT payload_json FROM outbox_messages WHERE id=%s", event) == {
        "intentId": msg.event_key.split(":")[1]
    }
    assert str(f.visit) not in repr(msg) and str(f.patient.account) not in repr(msg)


def test_notifications_gates_and_authorization(notify, monkeypatch):
    f = notify
    prepare(f)
    assert consent(f, actor=f.s.desk).status_code == 403
    for user in (f.patient, f.s.away, f.s.other):
        assert post(f, actor=user).status_code == 403
    assert (
        f.s.client.post(
            SEND, json=f.cmd, headers={"Idempotency-Key": str(uuid4())}
        ).status_code
        == 401
    )
    for mode in ["disabled", "live", "sandbox", ""]:
        f.s.app.state.config = replace(f.s.config, notification_mode=mode)
        assert post(f).status_code == 503 and consent(f).status_code == 503
        monkeypatch.setenv("PRECURE_NOTIFICATION_MODE", mode)
        with pytest.raises(RuntimeError, match="NOTIFICATIONS_DISABLED"):
            run(f)
    monkeypatch.setenv("PRECURE_NOTIFICATION_MODE", "dry-run")
    with pytest.raises(RuntimeError, match="Dedicated"):
        tick(f.db)


@pytest.mark.parametrize(
    "patch",
    [
        {"intentConfirmed": False},
        {"intentConfirmed": 1},
        {"channel": "VOICE"},
        {"appointmentId": "fake"},
        {"template": "MARKETING"},
        {"message": "custom text"},
        {"recipient": "untrusted"},
        {"optedIn": True},
        {"actorRole": "ADMIN"},
    ],
)
def test_notifications_invalid_payload(notify, patch):
    f = notify
    prepare(f)
    assert post(f, {**f.cmd, **patch}).status_code == 422
    assert (
        f.one(
            "SELECT count(*) FROM notification_intents WHERE appointment_id=%s", f.visit
        )
        == 0
    )


def test_notifications_duplicate_fields_and_key(notify):
    f = notify
    prepare(f)
    headers = [
        ("Cookie", "precure_session=" + f.s.desk.token),
        ("Idempotency-Key", str(uuid4())),
    ]
    for h in [headers[:1], headers + headers[1:]]:
        assert f.s.client.post(SEND, json=f.cmd, headers=h).status_code == 422
    assert (
        f.s.client.post(
            SEND,
            content='{"channel":"EMAIL","channel":"SMS"}',
            headers=[*headers, ("Content-Type", "application/json")],
        ).json()["code"]
        == "INVALID_JSON"
    )
    assert consent(f, allowed="true").status_code == 422


@pytest.mark.parametrize("owner,provider", [(False, True), (True, False)])
def test_notifications_unapproved_template(notify, owner, provider):
    f = notify
    assert consent(f).status_code == 200
    assert post(f).status_code == 409
    review(f, owner=owner, provider=provider)
    assert post(f).status_code == 409


@pytest.mark.parametrize("same_key", [True, False])
def test_notifications_concurrent_idempotency(notify, same_key):
    f = notify
    prepare(f)
    key = str(uuid4())
    with ThreadPoolExecutor(4) as pool:
        results = list(
            pool.map(lambda _: post(f, key=key if same_key else None), range(4))
        )
    assert sorted(r.status_code for r in results) == (
        [200] * 4 if same_key else [200, 409, 409, 409]
    )
    assert len({r.json()["intentId"] for r in results if r.status_code == 200}) == 1
    if same_key:
        assert post(f, {**f.cmd, "channel": "SMS"}, key=key).status_code == 409
    assert (
        f.one(
            "SELECT count(*) FROM notification_intents WHERE appointment_id=%s", f.visit
        )
        == 1
    )
    assert run(f) == "DRY_RUN_ACCEPTED"
    assert (
        f.one(
            "SELECT count(*) FROM notification_simulations n JOIN notification_intents i USING(event_id) WHERE i.appointment_id=%s",
            f.visit,
        )
        == 1
    )


@pytest.mark.parametrize(
    "change", ["cancel", "opt_out", "rejoin", "template", "reschedule"]
)
def test_notifications_suppress_stale_authority(notify, change):
    f = notify
    prepare(f)
    event = queue(f)
    if change == "cancel":
        f.db.execute(
            "UPDATE appointments SET status='CANCELLED' WHERE id=%s", (f.visit,)
        )
    if change == "reschedule":
        f.db.execute(
            "UPDATE appointments SET slot_start_at=slot_start_at+interval '1 day' WHERE id=%s",
            (f.visit,),
        )
    if change in ("opt_out", "rejoin"):
        assert consent(f, False).json()["status"] == "OPTED_OUT"
        if change == "rejoin":
            assert consent(f).status_code == 200
    if change == "template":
        f.db.execute(
            "UPDATE notification_templates SET owner_reviewed=false WHERE branch_id=%s",
            (f.s.a,),
        )
    sink = Recorder()
    assert run(f, sink) == "SUPPRESSED" and not sink.calls
    assert status(f, event) == ("SUPPRESSED", 1)


def due(f, event):
    f.db.execute(
        "UPDATE outbox_messages SET next_attempt_at=now()-interval '1 second' WHERE id=%s",
        (event,),
    )


def reason(f, event):
    return f.one("SELECT reason FROM worker_dead_letters WHERE event_id=%s", event)


def test_notifications_transient_retry_and_reconsent(notify):
    f = notify
    prepare(f)
    event = queue(f)
    sink = Recorder(TimeoutError("private"), Result.TRANSIENT)
    assert run(f, sink) == "PENDING"
    assert f.one("SELECT next_attempt_at>now() FROM outbox_messages WHERE id=%s", event)
    assert run(f, sink) is None
    due(f, event)
    assert run(f, sink) == "PENDING"
    assert sink.calls[0] == sink.calls[1]
    assert consent(f, False).status_code == 200
    due(f, event)
    assert run(f, sink) == "SUPPRESSED" and len(sink.calls) == 2


def test_notifications_bounded_retry_dead_letter(notify):
    f = notify
    prepare(f)
    event = queue(f)
    sink = Recorder(*[Result.TRANSIENT] * 5)
    for attempt in range(1, 6):
        due(f, event)
        state = "FAILED" if attempt == 5 else "PENDING"
        assert run(f, sink) == state and status(f, event) == (state, attempt)
    assert reason(f, event) == "RETRY_EXHAUSTED"
    assert run(f, sink) is None and len(sink.calls) == 5 and len(set(sink.calls)) == 1


@pytest.mark.parametrize(
    "outcome", [Result.PERMANENT, True, ValueError("private error")]
)
def test_notifications_rejection_not_success(notify, outcome):
    f = notify
    prepare(f)
    event = queue(f)
    assert run(f, Recorder(outcome)) == "FAILED"
    assert (
        status(f, event) == ("FAILED", 1) and reason(f, event) == "PERMANENT_REJECTION"
    )


def test_notifications_reject_tampered_queue_payload(notify):
    f = notify
    prepare(f)
    event = queue(f)
    f.db.execute(
        'UPDATE outbox_messages SET payload_json=payload_json || \'{"body":"invalid"}\'::jsonb WHERE id=%s',
        (event,),
    )
    sink = Recorder()
    assert run(f, sink) == "FAILED" and not sink.calls
    assert reason(f, event) == "INVALID_PAYLOAD"


def test_notifications_lease_fencing_and_concurrent_workers(notify):
    f = notify
    prepare(f)
    event = queue(f)
    with f.worker() as db:
        old = claim(db, notifications=True)
        assert old["id"] == event and not finish(db, old, accepted=True)
        assert run(f) is None
        f.db.execute(
            "UPDATE outbox_messages SET lease_until=now()-interval '1 second' WHERE id=%s",
            (event,),
        )
        with ThreadPoolExecutor(3) as pool:
            replies = list(pool.map(lambda _: run(f), range(3)))
        assert replies.count("DRY_RUN_ACCEPTED") == 1 and replies.count(None) == 2
        assert complete(db, old, "RETRY") == "STALE"
    assert status(f, event) == ("DRY_RUN_ACCEPTED", 2)


def test_notifications_process_exit_after_dry_run_before_ack(notify):
    import json
    import subprocess
    import sys

    f = notify
    prepare(f)
    event = queue(f)
    # Isolated child commits the simulated provider receipt then exits before worker ACK.
    child = """
import json,os,sys,psycopg
from app.services.brevo import DryRun,Result
from unittest.mock import patch
from app.workers.notifications import tick
class Interrupted(DryRun):
    def email(self,message):
        assert super().email(message) is Result.SIMULATED
        os._exit(77)
with psycopg.connect(**json.load(sys.stdin),autocommit=True) as db:
    db.execute('SET ROLE precure_worker')
    with patch('app.workers.notifications.DryRun',Interrupted):
        tick(db)
"""
    params = {**f.db.info.get_parameters(), "password": f.db.info.password}
    result = subprocess.run(
        [sys.executable, "-c", child],
        input=json.dumps(params),
        text=True,
        timeout=12,
        check=False,
    )
    assert result.returncode == 77
    assert status(f, event) == ("PROCESSING", 1)
    f.db.execute(
        "UPDATE outbox_messages SET lease_until=now()-interval '1 second' WHERE id=%s",
        (event,),
    )
    sink = Recorder()
    assert run(f, sink) is None and not sink.calls
    assert status(f, event) == ("DRY_RUN_ACCEPTED", 1)
    assert (
        f.one("SELECT count(*) FROM notification_simulations WHERE event_id=%s", event)
        == 1
    )


@pytest.mark.parametrize("template,minutes", [("REMINDER_60", 60), ("QUEUE_30", 30)])
def test_notifications_scheduled_owner_windows(notify, template, minutes):
    f = notify
    f.cmd["template"] = template
    prepare(f)
    f.db.execute(
        "UPDATE appointments SET slot_start_at=now()+interval '90 minutes' WHERE id=%s",
        (f.visit,),
    )
    if template == "QUEUE_30":
        assert post(f).status_code == 409
        f.db.execute(
            """INSERT INTO queue_entries(branch_id,appointment_id,practitioner_id,business_date,queue_sequence,token_number)
            SELECT branch_id,id,practitioner_id,(slot_start_at AT TIME ZONE 'Asia/Kolkata')::date,56789,'SYN' FROM appointments WHERE id=%s""",
            (f.visit,),
        )
    event = queue(f)
    assert (
        f.one(
            """SELECT extract(epoch FROM (i.slot_start-o.next_attempt_at)) FROM notification_intents i
                     JOIN outbox_messages o ON o.id=i.event_id WHERE i.event_id=%s""",
            event,
        )
        == 60 * minutes
    )
    assert run(f) is None and status(f, event) == ("PENDING", 0)
    assert post(f).status_code == 409
    # A forged early outbox due time cannot advance the business deadline.
    due(f, event)
    assert run(f) == "SUPPRESSED"
    if template == "QUEUE_30":
        f.db.execute("DELETE FROM queue_entries WHERE appointment_id=%s", (f.visit,))


def test_notifications_delay_threshold_requires_evidence(notify):
    f = notify
    f.cmd["template"] = "DELAY"
    review(f, threshold=15)
    assert consent(f).status_code == 200
    assert post(f).status_code == 409
    f.db.execute(
        "INSERT INTO notification_signals(appointment_id,slot_start,delay_minutes) SELECT id,slot_start_at,15 FROM appointments WHERE id=%s",
        (f.visit,),
    )
    assert post(f).status_code == 409
    f.db.execute(
        "UPDATE notification_signals SET delay_minutes=16 WHERE appointment_id=%s",
        (f.visit,),
    )
    queue(f)
    assert run(f) == "DRY_RUN_ACCEPTED"


def test_notifications_recall_needs_signer_and_distinct_consent(notify):
    f = notify
    f.cmd["template"] = "RECALL_30D"
    prepare(f)
    f.db.execute(
        "UPDATE appointments SET status='COMPLETED',slot_start_at=now()-interval '30 days' WHERE id=%s",
        (f.visit,),
    )
    assert post(f).status_code == 409
    doctor = f.s.identity(secrets.token_hex(8), "DOCTOR")
    f.db.execute(
        "INSERT INTO notification_signals(appointment_id,slot_start,recall_signer) SELECT id,slot_start_at,%s FROM appointments WHERE id=%s",
        (doctor.account, f.visit),
    )
    assert consent(f, purpose="RECALL").status_code == 200
    assert post(f).status_code == 409
    f.db.execute(
        "INSERT INTO clinical_assignments SELECT id,%s,'SIGN' FROM memberships WHERE account_id=%s",
        (f.s.practitioner, doctor.account),
    )
    assert consent(f, False, purpose="RECALL").status_code == 200
    assert post(f).status_code == 409
    assert consent(f, purpose="RECALL").status_code == 200
    queue(f)
    assert run(f) == "DRY_RUN_ACCEPTED"


def test_notifications_last_moment_opt_out_blocks_receipt(notify):
    f = notify
    prepare(f)
    event = queue(f)
    with f.worker() as db:
        job = claim(db, notifications=True)
        assert (
            db.execute(
                "SELECT public.notification_dispatch(%s,%s)", (event, job["lease"])
            ).fetchone()[0]["status"]
            == "READY"
        )
        assert consent(f, False).status_code == 200
        assert not db.execute(
            "SELECT public.simulate_notification(%s,%s,%s)",
            (event, job["lease"], job["event_key"]),
        ).fetchone()[0]
        assert complete(db, job, "SUPPRESSED") == "SUPPRESSED"
    assert (
        f.one("SELECT count(*) FROM notification_simulations WHERE event_id=%s", event)
        == 0
    )


def test_notifications_scope_and_approval_grants(notify):
    f = notify
    prepare(f)
    outsider = f.s.identity(secrets.token_hex(9), "STAFF", f.s.b)
    assert (
        post(
            f, {**f.cmd, "branchId": "vaishali-nagar-centre"}, actor=outsider
        ).status_code
        == 409
    )
    with f.db.transaction():
        f.db.execute("SET LOCAL ROLE precure_api")
        for query in [
            "SELECT * FROM notification_intents",
            "UPDATE notification_templates SET owner_reviewed=true",
            "UPDATE notification_preferences SET opted_in=true",
            "SELECT * FROM notification_signals",
        ]:
            with (
                pytest.raises(psycopg.errors.InsufficientPrivilege),
                f.db.transaction(),
            ):
                f.db.execute(query)
