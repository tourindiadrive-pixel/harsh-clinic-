import asyncio
import hashlib
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
from uuid import UUID

import httpx
import psycopg
import pytest
from test_clinical import download, released
from test_clinical import lab as lab  # noqa: PLC0414
from test_notifications import Recorder, prepare, queue, status
from test_notifications import notify as notify  # noqa: PLC0414
from test_sandbox_payments import gateway as gateway  # noqa: PLC0414
from test_sandbox_payments import start
from test_workflow_refunds import flow as flow  # noqa: PLC0414
from test_workflow_refunds import post, provider, totals
from test_workspace import A, B
from test_workspace import office as office  # noqa: PLC0414
from test_workspace import post as desk_post
from test_zconnected import browser

from app.api.main import create_app, local_app
from app.api.security import RateLimit
from app.services.brevo import Result
from app.services.private_reports import LocalObjects, Vault
from app.workers.notifications import tick
from app.workers.reconcile import run_due


def cookie(actor):
    return {"Cookie": "precure_session=" + actor.token}


def test_s14_queue_stream(office):
    f = office
    s = f.s
    path = A + "/queue/stream"
    assert s.client.get(path, headers=cookie(f.patient)).status_code == 403
    assert s.client.get(B + "/queue/stream", headers=cookie(f.desk)).status_code == 403
    with s.client.stream("GET", path, headers=cookie(f.desk)) as response:
        assert response.headers["content-type"].startswith("text/event-stream")
        events = (line for line in response.iter_lines() if line.startswith("event:"))
        assert next(events) == "event: resync"
        assert (
            desk_post(
                s, f.desk, A + "/queue/admit", {"appointmentId": f.id}
            ).status_code
            == 200
        )
        assert next(events) == "event: queue"
        s.db.execute("UPDATE practitioners SET active=false WHERE id=%s", (f.doctor,))
        assert next(events) == "event: queue"
    with s.client.stream("GET", path, headers=cookie(f.desk)) as response:
        assert "event: resync" in next(response.iter_text())
    deadline = time.monotonic() + 4
    while s.app.state.streams._value != 12 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert s.app.state.streams._value == 12
    s.app.state.config = replace(s.config, queue_stream=False)
    assert s.client.get(path, headers=cookie(f.desk)).status_code == 503


def test_s14_queue_browser(office):
    f = office
    browser(
        f.s,
        "stream",
        desk=f.desk.token,
        visit=f.id,
        practitioner="Desk " + str(f.desk.account)[:8],
    )


@contextmanager
def worker(s):
    with psycopg.connect(
        **s.db.info.get_parameters(), password=s.db.info.password, autocommit=True
    ) as db:
        db.execute("SET ROLE precure_worker")
        yield db


def test_s14_pending(gateway):
    g = gateway
    s = g.s
    assert start(g).status_code == 200
    with worker(s) as db:
        assert run_due(db, s.config)["CASHFREE_DISABLED"] == 1
        cfg = s.app.state.config
        assert "ORDER_PENDING" not in run_due(db, cfg)
        target = s.db.execute(
            "UPDATE payment_attempts SET created_at=now()-interval '6 minutes' WHERE provider_ref=%s RETURNING id",
            (g.ref,),
        ).fetchone()[0]
        for key, value, result in [
            ("fail", True, "UNAVAILABLE"),
            ("amount", 31, "MISMATCH"),
            ("status", "PAID", "MATCHED"),
        ]:
            s.db.execute("UPDATE sync_leases SET due=now() WHERE target=%s", (target,))
            setattr(g.remote, key, value)
            assert run_due(db, cfg)["ORDER_" + result] == 1
            assert s.db.execute(
                "SELECT count(*) FROM audit_events WHERE target_id=%s AND action=%s",
                (target, "SYNC_" + result),
            ).fetchone() == (1,)
            g.remote.fail = False
            g.remote.amount = 30
        assert "ORDER_MATCHED" not in run_due(db, cfg)
    assert s.db.execute(
        "SELECT status FROM payment_attempts WHERE id=%s", (target,)
    ).fetchone() == ("SUCCESS",)


def test_s14_refund(flow):
    f = flow
    f.seed()
    ref = post(f, f.cancel, {"amountPaise": 3000}).json()["refundReference"]
    assert provider(f, ref).json()["status"] == "PENDING"
    f.s.db.execute(
        "UPDATE refunds SET created_at=now()-interval '6 minutes' WHERE refund_reference=%s",
        (ref,),
    )
    f.remote.status = "SUCCESS"
    with worker(f.s) as db:
        assert run_due(db, f.s.app.state.config)["REFUND_MATCHED"] == 1
        assert "REFUND_MATCHED" not in run_due(db, f.s.app.state.config)
    assert totals(f) == (1, 3000)


def test_s14_retry(notify):
    f = notify
    prepare(f)
    event = queue(f)
    with f.worker() as db:
        assert tick(db, adapter=Recorder(Result.TRANSIENT)) == "PENDING"
        f.db.execute(
            "UPDATE outbox_messages SET next_attempt_at=now() WHERE id=%s", (event,)
        )
        assert run_due(db, f.s.app.state.config)["NOTIFY_DRY_RUN_ACCEPTED"] == 1
        assert status(f, event) == ("DRY_RUN_ACCEPTED", 2)
        assert (
            f.one(
                "SELECT count(*) FROM audit_events e JOIN notification_intents i ON e.target_id=i.id WHERE i.event_id=%s AND e.action IN ('NOTIFY_PENDING','NOTIFY_DRY_RUN_ACCEPTED')",
                event,
            )
            == 2
        )


def test_s14_private(lab, tmp_path):
    f = lab
    s = f.s
    pdf = b"%PDF-1.7\nsynthetic\n%%EOF"
    f.digest = hashlib.sha256(pdf).hexdigest()
    released(f)
    vault = Vault(
        LocalObjects(tmp_path), secrets.token_bytes(32), secrets.token_bytes(32)
    )
    s.app.state.config = replace(
        s.app.state.config, report_store=vault, report_sandbox=True
    )
    revision = f.one(
        "SELECT release_revision FROM laboratory_samples WHERE id=%s", f.report
    )
    vault.put(UUID(f.report), revision, pdf)
    obj = next(tmp_path.iterdir())
    assert pdf not in obj.read_bytes()

    def grant(actor):
        return download(f, actor).json()["signed_url"].removeprefix("/api/v1")

    def get(path, actor):
        return s.client.get(path, headers=cookie(actor))

    browser(s, "private", patient=f.patient.token)
    path = grant(f.patient)
    for actor in [f.other, f.admin, f.verifier, f.unassigned]:
        assert download(f, actor).status_code == 404
        assert get(path, actor).status_code == 404
    assert get(path, f.signer).status_code == 404
    assert (
        get(path[:-1] + ("f" if path[-1] != "f" else "a"), f.patient).status_code == 404
    )
    with ThreadPoolExecutor(3) as pool:
        responses = list(pool.map(lambda _: get(path, f.patient), range(3)))
    assert sorted(r.status_code for r in responses) == [200, 404, 404]
    result = next(r for r in responses if r.status_code == 200)
    assert result.content == pdf and result.headers["cache-control"] == "no-store"
    stamp = f"{int(time.time()) - 1}.{secrets.token_hex(24)}"
    expired = (
        path.rsplit("/", 1)[0]
        + "/"
        + stamp
        + "."
        + vault.sign(UUID(f.report), revision, f.patient.account, stamp)
    )
    assert get(expired, f.patient).status_code == 404
    assert get(grant(f.signer), f.signer).content == pdf
    path = grant(f.signer)
    s.db.execute(
        "DELETE FROM clinical_assignments WHERE membership_id IN (SELECT id FROM memberships WHERE account_id=%s)",
        (f.signer.account,),
    )
    assert get(path, f.signer).status_code == 404
    obj.write_bytes(b"invalid")
    assert get(grant(f.patient), f.patient).status_code == 503


@pytest.mark.parametrize("factory", [create_app, local_app])
def test_s14_boot(factory, monkeypatch):
    monkeypatch.setenv("PRECURE_ENV", "production")
    with pytest.raises(RuntimeError, match="SECRETS"):
        factory()
    for key in [
        "DB_PASSWORD",
        "SESSION_SECRET",
        "REPORT_HMAC_KEY",
        "REPORT_ENCRYPTION_KEY",
    ]:
        monkeypatch.setenv("PRECURE_" + key, "weak")
    with pytest.raises(RuntimeError, match="SECRETS"):
        factory()
    monkeypatch.setenv("PRECURE_ENV", "staging")
    assert not factory().state.config.enabled


def test_s14_rate(service):
    limit = RateLimit()
    assert all(limit.allow("peer", "/auth/google/start", "POST") for _ in range(60))
    assert not limit.allow("peer", "/auth/google/start", "POST")
    res = service.client.get("/branches")
    assert "frame-ancestors 'none'" in res.headers["content-security-policy"]
    assert res.headers["cross-origin-resource-policy"] == "same-origin"


def test_s14_rate_http(service):
    async def exercise():
        transport = httpx.ASGITransport(app=create_app(service.config))
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as client:
            path = "/api/v1/branches/jhotwara-clinic/queue/stream"
            for _ in range(24):
                assert (await client.get(path)).status_code == 401
            r = await client.get(path)
            assert r.status_code == 429 and r.headers["retry-after"] == "5"

    asyncio.run(exercise())


def test_s14_no_production_fallback(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    for key in (
        "DB_PASSWORD",
        "SESSION_SECRET",
        "REPORT_HMAC_KEY",
        "REPORT_ENCRYPTION_KEY",
    ):
        monkeypatch.setenv("PRECURE_" + key, secrets.token_urlsafe(48))
    with pytest.raises(RuntimeError, match="APPROVED_DEPLOYMENT"):
        local_app()


def test_s14_bucket_contract():
    from io import BytesIO
    from uuid import uuid4

    from app.services.private_reports import PrivateBucket

    class Fake:
        def put_object(self, **params):
            assert params["IfNoneMatch"] == "*" and params["Bucket"] == "synthetic"
            self.key = params["Key"]
            self.data = params["Body"]

        def get_object(self, **params):
            assert params["Key"] == self.key
            self.stream = BytesIO(self.data)
            return {"Body": self.stream}

    obj = Fake()
    store = Vault(
        PrivateBucket(obj, "synthetic"),
        secrets.token_bytes(32),
        secrets.token_bytes(32),
    )
    report, revision = uuid4(), uuid4()
    pdf = b"%PDF-1.7\nsynthetic\n%%EOF"
    store.put(report, revision, pdf)
    assert (
        pdf not in obj.data
        and store.read(report, revision) == pdf
        and obj.stream.closed
    )


def test_s14_report_config(monkeypatch, tmp_path):
    from app.services.private_reports import configured

    assert configured() is None
    monkeypatch.setenv("PRECURE_REPORT_STORE", "local-encrypted")
    monkeypatch.setenv("PRECURE_LOCAL_CLINICAL", "1")
    monkeypatch.setenv("PRECURE_REPORT_DIRECTORY", str(tmp_path))
    with pytest.raises(RuntimeError, match="KEYS_REQUIRED"):
        configured()
    for name in ("PRECURE_REPORT_ENCRYPTION_KEY", "PRECURE_REPORT_HMAC_KEY"):
        monkeypatch.setenv(name, secrets.token_hex(32))
    assert isinstance(configured(), Vault)
    monkeypatch.setenv("PRECURE_REPORT_STORE", "s3")
    with pytest.raises(RuntimeError, match="DISABLED"):
        configured()


def test_s17_local_only(service, monkeypatch):
    monkeypatch.setenv("PRECURE_LOCAL_API", "1")
    monkeypatch.setenv("PRECURE_ENV", "staging")
    for start_local in (
        local_app,
        lambda: create_app(service.config),
        lambda: run_due(None, service.config),
    ):
        with pytest.raises(RuntimeError, match="STAGING"):
            start_local()
    monkeypatch.setenv("PRECURE_ENV", "test")
    monkeypatch.setenv("PRECURE_LOCAL_PORT", str(service.config.port))
    monkeypatch.setenv("PRECURE_LOCAL_PASSWORD", service.config.password)
    monkeypatch.delenv("PRECURE_LOCAL_PROVIDER_TESTS", raising=False)
    from app.api.main import GoogleOIDC, Sandbox

    for cls in (Sandbox, GoogleOIDC):
        monkeypatch.setattr(
            cls, "configured", lambda: pytest.fail("adapter loaded without opt-in")
        )
    config = local_app().state.config
    assert config.enabled and config.google is None and config.cashfree is None


def test_s17_duplicate_capture_worker(gateway):
    from test_sandbox_payments import book, journal, sync

    g = gateway
    assert start(g).status_code == 200
    g.remote.status = "PAID"
    assert sync(g).json()["status"] == "SUCCESS"
    g.remote.status = "ACTIVE"
    g.ref = book(g.s)
    assert start(g).status_code == 200
    g.remote.status = "PAID"
    g.s.db.execute(
        "UPDATE payment_attempts SET created_at=now()-interval '6 minutes' WHERE provider_ref=%s",
        (g.ref,),
    )
    with worker(g.s) as db:
        assert run_due(db, g.s.app.state.config)["ORDER_MISMATCH"] == 1
        assert db.execute("select 1").fetchone() == (1,)
    assert journal(g) == ("ACTIVE", "PENDING_PAYMENT", 0, "ACTIVE", 0, 0, 0)
