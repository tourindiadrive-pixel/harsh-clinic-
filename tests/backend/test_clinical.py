"""Synthetic records only: real HTTP/PG, injected non-network adapters."""

import secrets
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from itertools import count
from types import SimpleNamespace
from uuid import uuid4

import psycopg
import pytest

from app.services.clinical_adapters import Grant, publish_local_event
from app.workers.outbox import claim, finish

DAYS = count(600)
SIGN = "/clinical/encounters"
ORDER = "/branches/vaishali-nagar-centre/diagnostic-orders"
CHOICE = "/clinical/lab-choice"
STAGES = ["ORDERED", "BARCODE_COLLECTED", "PROCESSING", "VERIFIED", "RELEASED"]


@pytest.fixture
def lab(service):
    s = service
    db = s.db

    def one(sql, *args):
        return db.execute(sql, args).fetchone()[0]

    def identity(role):
        return s.identity(secrets.token_hex(9), role, s.b)

    org = one("SELECT org_id FROM branches WHERE id=%s", s.b)

    def resource(kind):
        return one(
            """INSERT INTO practitioners(org_id,branch_id,display_label,category,credentials_verified,resource_code)
          VALUES (%s,%s,'Synthetic',%s,true,%s) RETURNING id""",
            org,
            s.b,
            kind,
            secrets.token_hex(8),
        )

    doctor = resource("DOCTOR")
    unit = resource("LAB_RESOURCE")

    def bind(role, resource_id, capability):
        user = identity(role)
        db.execute(
            "INSERT INTO clinical_assignments SELECT id,%s,%s FROM memberships WHERE account_id=%s",
            (resource_id, capability, user.account),
        )
        return user

    patient = identity("PATIENT")
    f = SimpleNamespace(
        s=s,
        one=one,
        patient=patient,
        doctor=doctor,
        unit=unit,
        other=identity("PATIENT"),
        signer=bind("DOCTOR", doctor, "SIGN"),
        collector=bind("STAFF", unit, "COLLECT"),
        verifier=bind("DOCTOR", unit, "VERIFY"),
        admin=identity("ADMIN"),
        unassigned=identity("DOCTOR"),
        scan=secrets.token_hex(9).upper(),
        digest=secrets.token_hex(32),
    )
    f.visit = str(
        one(
            """INSERT INTO appointments(org_id,branch_id,patient_id,practitioner_id,booking_code,slot_start_at,status,
           payment_mode,payment_reference,amount_paise,advance_paid_paise)
           VALUES (%s,%s,%s,%s,%s,now(),'IN_CONSULT','ONLINE',%s,10000,0) RETURNING id""",
            org,
            s.b,
            patient.patient,
            doctor,
            secrets.token_hex(9),
            secrets.token_hex(9),
        )
    )
    day = next(DAYS)
    f.slot = str(
        one(
            """INSERT INTO slots(branch_id,practitioner_id,start_at,end_at)
         VALUES (%s,%s,now()+%s*interval '1 day',now()+%s*interval '1 day'+interval '30 minutes') RETURNING id""",
            s.b,
            unit,
            day,
            day,
        )
    )
    f.panels = [secrets.token_hex(7), secrets.token_hex(7)]
    for code in f.panels:
        item = one(
            """INSERT INTO services(org_id,service_code,title,stream,price_paise,glucose_protocol)
             VALUES (%s,%s,'Synthetic','DIAGNOSTIC_LAB',2001,'NOT_APPLICABLE') RETURNING id""",
            org,
            code,
        )
        db.execute("INSERT INTO resource_services VALUES (%s,%s)", (unit, item))
        db.execute(
            """INSERT INTO branch_services(branch_id,service_id,published,price_confirmed,approved_price_paise,availability_confirmed)
            VALUES (%s,%s,true,true,2001,true)""",
            (s.b, item),
        )
    f.common = {"appointmentId": f.visit, "panelCodes": f.panels}
    f.note = {
        **f.common,
        "kind": "CONSULTATION",
        "content": "Synthetic note " + secrets.token_hex(10),
    }
    s.app.state.config = replace(s.config, clinical_enabled=True)
    try:
        yield f
    finally:
        s.app.state.config = s.config
        db.execute(
            "UPDATE branch_services SET published=false WHERE service_id IN (SELECT service_id FROM resource_services WHERE practitioner_id=%s)",
            (unit,),
        )


def post(f, path, body, user, key=None):
    return f.s.client.post(
        path,
        json={"intentConfirmed": True, **body},
        headers={
            "Cookie": "precure_session=" + user.token,
            "Idempotency-Key": key or str(uuid4()),
        },
    )


def signed(f):
    r = post(f, SIGN, f.note, f.signer)
    assert r.status_code == 200, r.text
    f.ref = {**f.common, "encounterId": r.json()["encounterId"]}
    f.approve = {**f.ref, "acceptInternal": True, "totalPaise": 4002}
    f.order = {**f.ref, "slotId": f.slot}


def accepted(f):
    signed(f)
    assert post(f, CHOICE, f.approve, f.patient).json()["status"] == "INTERNAL_ACCEPTED"


def ordered(f):
    accepted(f)
    r = post(f, ORDER, f.order, f.signer)
    assert r.status_code == 200, r.text
    f.id = r.json()["orderId"]


def advance(f, index, user=None, key=None, **patch):
    stage = STAGES[index]
    body = {"barcode": f.scan, "currentStage": STAGES[index - 1], "targetStage": stage}
    if index >= 3:
        body["reportSha256"] = f.digest
    return post(
        f,
        f"/lab/orders/{f.id}/{stage.lower()}",
        {**body, **patch},
        user or (f.collector if index < 3 else f.verifier),
        key,
    )


def released(f):
    ordered(f)
    for i in range(1, 5):
        r = advance(f, i)
        assert r.status_code == 200, r.text
        assert r.json()["stage"] == STAGES[i]
        f.report = r.json()["sampleId"]


def download(f, user):
    return f.s.client.get(
        "/reports/" + f.report + "/download",
        headers={"Cookie": "precure_session=" + user.token},
    )


def test_clinical_sign_permissions_and_amendment(lab):
    f = lab
    for user in [f.patient, f.other, f.collector, f.admin, f.unassigned, f.s.desk]:
        assert post(f, SIGN, f.note, user).status_code == 403
    for invalid in [
        {"intentConfirmed": False},
        {"actorRole": "DOCTOR"},
        {"content": ""},
        {"panelCodes": f.panels * 2},
        {"patientAcceptedInternalLab": True},
    ]:
        assert post(f, SIGN, {**f.note, **invalid}, f.signer).status_code == 422
    key = str(uuid4())
    first = post(f, SIGN, f.note, f.signer, key)
    assert first.json()["version"] == 1 and f.note["content"] not in first.text
    assert post(f, SIGN, f.note, f.signer, key).json() == first.json()
    assert (
        post(f, SIGN, {**f.note, "content": "changed"}, f.signer, key).status_code
        == 409
    )
    assert post(f, SIGN, f.note, f.signer).status_code == 409
    amendment = {
        **f.note,
        "previousEncounterId": first.json()["encounterId"],
        "content": "Correction",
    }
    assert post(f, SIGN, amendment, f.signer).status_code == 422
    amendment["amendmentReason"] = "Synthetic amendment"
    assert post(f, SIGN, amendment, f.signer).json()["version"] == 2
    assert post(f, SIGN, amendment, f.signer).status_code == 409
    with pytest.raises(psycopg.errors.CheckViolation):
        f.s.db.execute(
            "UPDATE clinical_encounters SET signed_content='edit' WHERE appointment_id=%s",
            (f.visit,),
        )
    assert (
        f.one(
            "SELECT count(*) FROM audit_events WHERE action='CLINICAL_CONSULTATION' AND actor_account_id=%s",
            f.signer.account,
        )
        == 2
    )
    f.s.db.execute(
        "UPDATE practitioners SET credentials_verified=false WHERE id=%s", (f.doctor,)
    )
    assert post(f, SIGN, f.note, f.signer, key).status_code == 403


def test_clinical_diet_scope(lab):
    f = lab
    f.s.db.execute(
        "UPDATE practitioners SET category='DIETITIAN' WHERE id=%s", (f.doctor,)
    )
    assert post(f, SIGN, f.note, f.signer).status_code == 403
    plan = {**f.note, "kind": "DIET_PLAN"}
    assert post(f, SIGN, plan, f.signer).status_code == 409
    plan["panelCodes"] = []
    assert post(f, SIGN, plan, f.signer).json()["status"] == "SIGNED_LOCAL"
    assert post(f, SIGN, {**plan, "prescription": True}, f.signer).status_code == 422


def test_clinical_choice_owner_and_revocation(lab):
    f = lab
    signed(f)
    assert post(f, ORDER, f.order, f.signer).status_code == 409
    for user in [f.other, f.signer, f.admin]:
        assert post(f, CHOICE, f.approve, user).status_code == 403
    assert (
        post(
            f, CHOICE, {**f.approve, "panelCodes": f.panels[:1]}, f.patient
        ).status_code
        == 409
    )
    assert post(f, CHOICE, f.approve, f.patient).status_code == 200
    external = {**f.ref, "acceptInternal": False, "totalPaise": 0}
    assert post(f, CHOICE, external, f.patient).json()["status"] == "EXTERNAL_ONLY"
    assert post(f, ORDER, f.order, f.signer).status_code == 409
    assert (
        f.one("SELECT count(*) FROM diagnostic_orders WHERE local_visit=%s", f.visit)
        == 0
    )


def test_clinical_consent_version_bound(lab):
    f = lab
    accepted(f)
    amendment = {
        **f.note,
        "previousEncounterId": f.ref["encounterId"],
        "amendmentReason": "Synthetic change",
    }
    next_id = post(f, SIGN, amendment, f.signer).json()["encounterId"]
    assert post(f, ORDER, f.order, f.signer).status_code == 409
    assert (
        post(f, ORDER, {**f.order, "encounterId": next_id}, f.signer).status_code == 409
    )


@pytest.mark.parametrize(
    "scenario", ["expired", "full", "unpublished", "quote", "other_branch", "inactive"]
)
def test_clinical_order_gates(lab, scenario):
    f = lab
    accepted(f)
    db = f.s.db
    if scenario == "expired":
        db.execute(
            "UPDATE clinical_choices SET recorded_at=now()-interval '25 hours' WHERE encounter_id=%s",
            (f.ref["encounterId"],),
        )
    if scenario == "full":
        db.execute("UPDATE slots SET booked_count=1 WHERE id=%s", (f.slot,))
    if scenario == "unpublished":
        db.execute(
            "UPDATE branch_services SET published=false WHERE service_id=(SELECT id FROM services WHERE service_code=%s)",
            (f.panels[0],),
        )
    if scenario == "quote":
        assert (
            post(f, CHOICE, {**f.approve, "totalPaise": 4001}, f.patient).status_code
            == 200
        )
    if scenario == "inactive":
        db.execute("UPDATE practitioners SET active=false WHERE id=%s", (f.unit,))
    path = (
        ORDER.replace("vaishali-nagar-centre", "jhotwara-clinic")
        if scenario == "other_branch"
        else ORDER
    )
    assert post(f, path, f.order, f.signer).status_code == (
        403 if scenario == "other_branch" else 409
    )
    assert (
        f.one("SELECT count(*) FROM diagnostic_orders WHERE local_visit=%s", f.visit)
        == 0
    )


def test_clinical_duplicate_order_and_sample(lab):
    f = lab
    accepted(f)
    for user in [f.patient, f.other, f.collector, f.admin, f.unassigned]:
        assert post(f, ORDER, f.order, user).status_code == 403
    key = str(uuid4())
    with ThreadPoolExecutor(4) as pool:
        replies = list(
            pool.map(lambda _: post(f, ORDER, f.order, f.signer, key), range(4))
        )
    assert [r.status_code for r in replies] == [200] * 4
    assert len({r.json()["orderId"] for r in replies}) == 1
    f.id = replies[0].json()["orderId"]
    assert post(f, ORDER, f.order, f.signer).status_code == 409
    assert f.one("SELECT booked_count FROM slots WHERE id=%s", f.slot) == 1
    assert (
        f.one(
            "SELECT count(*) FROM diagnostic_order_panels WHERE diagnostic_order_id=%s",
            f.id,
        )
        == 2
    )
    with ThreadPoolExecutor(3) as pool:
        statuses = list(pool.map(lambda _: advance(f, 1).status_code, range(3)))
    assert sorted(statuses) == [200, 409, 409]
    assert (
        f.one(
            "SELECT count(*) FROM laboratory_samples WHERE diagnostic_order_id=%s", f.id
        )
        == 1
    )


def test_clinical_stages_guarded_and_independent(lab):
    f = lab
    ordered(f)
    for user in [f.other, f.patient, f.admin, f.s.desk, f.signer, f.verifier]:
        assert advance(f, 1, user).status_code == 403
    assert advance(f, 2).status_code == 409
    assert advance(f, 1, barcode="").status_code == 422
    key = str(uuid4())
    r = advance(f, 1, key=key)
    assert r.status_code == 200 and f.scan not in r.text
    assert advance(f, 1, key=key).json() == r.json()
    assert advance(f, 3).status_code == 409
    assert advance(f, 2, barcode="OTHER-000001").status_code == 409
    assert advance(f, 2, currentStage="ORDERED").status_code == 409
    assert advance(f, 2).status_code == 200
    assert advance(f, 3, f.collector).status_code == 403
    assert advance(f, 3, reportSha256=None).status_code == 422
    assert advance(f, 3).status_code == 200
    assert advance(f, 4, reportSha256="b" * 64).status_code == 409
    assert advance(f, 4).status_code == 200
    assert advance(f, 4).status_code == 409
    assert f.s.db.execute(
        "SELECT status,amount_paise,paid_paise FROM diagnostic_orders WHERE id=%s",
        (f.id,),
    ).fetchone() == ("RELEASED", 4002, 0)
    assert (
        f.one(
            "SELECT verified_by_account_id FROM laboratory_samples WHERE diagnostic_order_id=%s",
            f.id,
        )
        == f.verifier.account
    )
    assert (
        f.one("SELECT count(*) FROM outbox_messages WHERE payload_json->>'id'=%s", f.id)
        == 5
    )


class StorageStub:
    def sign(self, report, actor, expires_at, *, revision):
        self.calls.append((report, actor))
        return Grant(secrets.token_urlsafe(32), expires_at, revision)


def storage(f):
    signer = StorageStub()
    signer.calls = []
    f.s.app.state.config = replace(
        f.s.app.state.config, report_sandbox=True, report_signer=signer
    )
    return signer


def test_clinical_private_release_and_storage_gates(lab):
    f = lab
    ordered(f)
    s = f.s
    f.report = advance(f, 1).json()["sampleId"]
    signer = storage(f)
    assert download(f, f.patient).status_code == 404
    assert advance(f, 2).status_code == 200
    assert advance(f, 3).status_code == 200
    assert download(f, f.patient).status_code == 404
    assert advance(f, 4).status_code == 200
    for actor in [f.other, f.collector, f.admin, f.verifier, f.signer]:
        assert download(f, actor).status_code == 404
    assert s.client.get("/reports/" + f.report + "/download").status_code == 401
    s.app.state.config = replace(s.app.state.config, report_sandbox=False)
    assert download(f, f.patient).status_code == 503
    assert not signer.calls
    s.app.state.config = replace(s.app.state.config, report_sandbox=True)
    r = download(f, f.patient)
    assert (
        r.status_code == 200
        and r.headers["cache-control"] == "no-store"
        and r.headers["referrer-policy"] == "no-referrer"
    )
    assert len(signer.calls) == 1 and r.json()["signed_url"].startswith(
        "https://reports.invalid/"
    )
    assert (
        0
        < (
            datetime.fromisoformat(r.json()["expires_at"]) - datetime.now(UTC)
        ).total_seconds()
        <= 120
    )
    assert all(
        v not in r.text for v in [f.scan, f.digest, f.report, f.id, f.note["content"]]
    )
    assert (
        f.one(
            "SELECT count(*) FROM audit_events WHERE target_id=%s AND action='LOCAL_REPORT_GRANT'",
            f.report,
        )
        == 1
    )
    with s.db.transaction():
        s.db.execute("SET LOCAL ROLE precure_api")
        for query in [
            "SELECT private_pdf_object_key FROM laboratory_samples",
            "SELECT signed_content FROM clinical_encounters",
            "SELECT * FROM clinical_choices",
            "UPDATE diagnostic_orders SET status='RELEASED'",
        ]:
            with (
                pytest.raises(psycopg.errors.InsufficientPrivilege),
                s.db.transaction(),
            ):
                s.db.execute(query)


def test_clinical_family_consent_rechecked_after_signing(lab):
    f = lab
    released(f)
    signer = storage(f)
    grant = f.one(
        """INSERT INTO family_grants(primary_patient_id,dependent_patient_id,relationship,consent_recorded)
                    VALUES (%s,%s,'Synthetic',true) RETURNING id""",
        f.other.patient,
        f.patient.patient,
    )
    assert download(f, f.other).status_code == 200

    def revoke(report, actor, expires_at, *, revision):
        f.s.db.execute(
            "UPDATE family_grants SET consent_recorded=false WHERE id=%s", (grant,)
        )
        return Grant("x" * 36, expires_at, revision)

    signer.sign = revoke
    r = download(f, f.other)
    assert r.status_code == 404 and "signed_url" not in r.text
    assert download(f, f.other).status_code == 404
    assert (
        f.one(
            "SELECT count(*) FROM audit_events WHERE target_id=%s AND action='LOCAL_REPORT_GRANT'",
            f.report,
        )
        == 1
    )


@pytest.mark.parametrize("scenario", ["expired", "long", "url", "failure"])
def test_clinical_reject_invalid_grant(lab, scenario):
    f = lab
    released(f)

    def bad(report, actor, expires_at, *, revision):
        if scenario == "failure":
            raise RuntimeError("private-metadata")
        if scenario == "expired":
            return Grant("x" * 40, datetime.now(UTC) - timedelta(seconds=10), revision)
        if scenario == "long":
            return Grant("x" * 40, expires_at + timedelta(seconds=1), revision)
        return Grant("https://public.invalid/private-metadata", expires_at, revision)

    storage(f).sign = bad
    r = download(f, f.patient)
    assert (
        r.status_code == 503
        and "private-metadata" not in r.text
        and "signed_url" not in r.text
    )


def test_clinical_pathlab_requires_baseline_and_current_lease(lab):
    f = lab
    ordered(f)
    calls = []

    class Adapter:
        def accept(self, *args):
            calls.append(args)
            return True

    adapter = Adapter()
    db = f.s.db
    key = f"LOCAL_LAB_ORDERED:{f.id}:1"
    db.execute(
        "UPDATE outbox_messages SET next_attempt_at=now()-interval '10 days' WHERE event_key=%s",
        (key,),
    )
    with psycopg.connect(
        **db.info.get_parameters(), password=db.info.password, autocommit=True
    ) as worker:
        worker.execute("SET ROLE precure_worker")
        job = claim(worker)
        assert job["event_key"] == key
        with pytest.raises(RuntimeError, match="PATHLAB_DISABLED"):
            publish_local_event(worker, job, adapter=adapter)
        with pytest.raises(RuntimeError, match="PATHLAB_DISABLED"):
            publish_local_event(worker, job, baseline_reviewed=True)
        assert not calls
        assert publish_local_event(worker, job, baseline_reviewed=True, adapter=adapter)
        assert finish(worker, job, accepted=True)
        with pytest.raises(RuntimeError, match="INVALID_LAB_EVENT"):
            publish_local_event(worker, job, baseline_reviewed=True, adapter=adapter)
    assert (
        len(calls) == 1
        and str(calls[0][0]) == f.id
        and calls[0][1:] == ("ORDERED", key)
    )


def test_clinical_lab_revocation_and_anonymous_denial(lab):
    f = lab
    s = f.s
    assert (
        s.client.post(
            SIGN,
            json={**f.note, "intentConfirmed": True},
            headers={"Idempotency-Key": str(uuid4())},
        ).status_code
        == 401
    )
    ordered(f)
    key = str(uuid4())
    assert advance(f, 1, key=key).status_code == 200
    s.db.execute(
        "DELETE FROM clinical_assignments WHERE resource_id=%s AND capability='COLLECT'",
        (f.unit,),
    )
    assert advance(f, 1, key=key).status_code == 403
    assert advance(f, 2).status_code == 403
    assert (
        f.one("SELECT status FROM diagnostic_orders WHERE id=%s", f.id)
        == "SAMPLE_COLLECTED"
    )


def test_clinical_atomic_order_rollback(lab):
    f = lab
    accepted(f)
    db = f.s.db
    key = str(uuid4())
    db.execute("REVOKE INSERT ON outbox_messages FROM precure_api")
    try:
        assert post(f, ORDER, f.order, f.signer, key).status_code == 503
        assert (
            f.one(
                "SELECT count(*) FROM diagnostic_orders WHERE local_visit=%s", f.visit
            )
            == 0
        )
        assert f.one("SELECT booked_count FROM slots WHERE id=%s", f.slot) == 0
    finally:
        db.execute("GRANT INSERT ON outbox_messages TO precure_api")
    assert post(f, ORDER, f.order, f.signer, key).status_code == 200


def read_clinical(f, actor, *, choice=False):
    path = (
        f"/clinical/appointments/{f.visit}/lab-choice"
        if choice
        else f"/lab/orders/{f.id}"
    )
    return f.s.client.get(path, headers={"Cookie": "precure_session=" + actor.token})


def test_clinical_patient_choice_review(lab):
    f = lab
    signed(f)
    for actor in (f.other, f.collector, f.admin, f.signer, f.verifier):
        assert read_clinical(f, actor, choice=True).status_code == 404
    response = read_clinical(f, f.patient, choice=True)
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        **f.ref,
        "panelCodes": sorted(f.panels),
        "totalPaise": 4002,
        "status": "PENDING_CHOICE",
        "version": 1,
    }
    assert post(f, CHOICE, f.approve, f.patient).status_code == 200
    assert (
        read_clinical(f, f.patient, choice=True).json()["status"] == "INTERNAL_ACCEPTED"
    )
    f.s.db.execute(
        "UPDATE clinical_choices SET recorded_at=now()-interval '24 hours' WHERE encounter_id=%s",
        (f.ref["encounterId"],),
    )
    assert read_clinical(f, f.patient, choice=True).json()["status"] == "RECONFIRM"
    assert (
        post(
            f, CHOICE, {**f.ref, "acceptInternal": False, "totalPaise": 0}, f.patient
        ).status_code
        == 200
    )
    assert read_clinical(f, f.patient, choice=True).json()["status"] == "EXTERNAL_ONLY"
    assert (
        f.one(
            "SELECT count(*) FROM audit_events WHERE target_id=%s AND action='LAB_CHOICE_READ'",
            f.visit,
        )
        == 4
    )


def test_clinical_choice_review_latest_complete_quote_only(lab):
    f = lab
    accepted(f)
    change = {
        **f.note,
        "previousEncounterId": f.ref["encounterId"],
        "amendmentReason": "Revised",
    }
    updated = post(f, SIGN, change, f.signer).json()
    review = read_clinical(f, f.patient, choice=True).json()
    assert review["version"] == 2 and review["encounterId"] == updated["encounterId"]
    assert review["status"] == "PENDING_CHOICE"
    f.s.db.execute(
        "UPDATE branch_services SET published=false WHERE service_id=(SELECT id FROM services WHERE service_code=%s)",
        (f.panels[0],),
    )
    assert read_clinical(f, f.patient, choice=True).status_code == 404


def test_clinical_order_status_scope_and_redaction(lab):
    f = lab
    ordered(f)
    assert read_clinical(f, f.patient, choice=True).status_code == 404
    for actor in (f.other, f.s.desk, f.admin, f.unassigned):
        assert read_clinical(f, actor).status_code == 404
    for actor in (f.patient, f.signer, f.collector, f.verifier):
        assert read_clinical(f, actor).json() == {
            "orderId": f.id,
            "stage": "ORDERED",
            "reportId": None,
        }
    for index in range(1, 5):
        r = advance(f, index)
        assert r.status_code == 200
        status = read_clinical(f, f.patient)
        assert status.json() == {
            "orderId": f.id,
            "stage": STAGES[index],
            "reportId": r.json()["sampleId"] if index == 4 else None,
        }
    assert read_clinical(f, f.verifier).json()["reportId"] is None
    f.s.db.execute(
        "DELETE FROM clinical_assignments WHERE resource_id=%s AND capability='COLLECT'",
        (f.unit,),
    )
    assert read_clinical(f, f.collector).status_code == 404
    f.s.db.execute(
        "UPDATE diagnostic_orders SET status='PROCESSING' WHERE id=%s", (f.id,)
    )
    assert read_clinical(f, f.patient).status_code == 404


def test_clinical_read_flag_and_session_required(lab):
    f = lab
    ordered(f)
    assert f.s.client.get(f"/lab/orders/{f.id}").status_code == 401
    f.s.app.state.config = f.s.config
    assert read_clinical(f, f.patient).status_code == 503
    assert read_clinical(f, f.patient, choice=True).status_code == 503


def test_clinical_release_requires_prior_verifier_still_assigned(lab):
    f = lab
    ordered(f)
    for i in range(1, 4):
        assert advance(f, i).status_code == 200
    db = f.s.db
    db.execute(
        "DELETE FROM clinical_assignments WHERE resource_id=%s AND capability='VERIFY'",
        (f.unit,),
    )
    db.execute(
        "INSERT INTO clinical_assignments SELECT id,%s,'VERIFY' FROM memberships WHERE account_id=%s",
        (f.unit, f.admin.account),
    )
    assert advance(f, 4, user=f.admin).status_code == 409
    assert read_clinical(f, f.patient).json()["stage"] == "VERIFIED"
    assert (
        f.one(
            "SELECT count(*) FROM outbox_messages WHERE event_key=%s",
            (f"LOCAL_LAB_RELEASED:{f.id}:1"),
        )
        == 0
    )


@pytest.mark.parametrize("change", ["digest", "object", "wrong_revision"])
def test_clinical_report_binding_rechecked(lab, change):
    f = lab
    released(f)
    signer = storage(f)

    def changed(report, actor, expires_at, *, revision):
        assert revision is not None
        if change == "digest":
            f.s.db.execute(
                "UPDATE laboratory_samples SET local_digest=%s WHERE id=%s",
                (secrets.token_hex(32), report),
            )
        elif change == "object":
            f.s.db.execute(
                "UPDATE laboratory_samples SET private_pdf_object_key=%s WHERE id=%s",
                (str(uuid4()), report),
            )
        else:
            revision = uuid4()
        return Grant(secrets.token_urlsafe(32), expires_at, revision)

    signer.sign = changed
    r = download(f, f.patient)
    assert r.status_code == (503 if change == "wrong_revision" else 404)
    assert "signed_url" not in r.text
    assert (
        f.one(
            "SELECT count(*) FROM audit_events WHERE target_id=%s AND action='LOCAL_REPORT_GRANT'",
            f.report,
        )
        == 0
    )
    if change != "wrong_revision":
        assert read_clinical(f, f.patient).json()["reportId"] is None
        assert download(f, f.patient).status_code == 503


def test_clinical_pathlab_cannot_overtake_prior_order_events(lab):
    f = lab
    ordered(f)
    for i in [1, 2]:
        assert advance(f, i).status_code == 200
    db = f.s.db
    seen = []

    class Adapter:
        def accept(self, order, stage, key):
            seen.append(stage)
            return True

    adapter = Adapter()
    with psycopg.connect(
        **db.info.get_parameters(), password=db.info.password, autocommit=True
    ) as worker:
        worker.execute("SET ROLE precure_worker")

        def dispatch(stage):
            key = f"LOCAL_LAB_{stage}:{f.id}:1"
            db.execute(
                "UPDATE outbox_messages SET next_attempt_at=now()-interval '10 days' WHERE event_key=%s",
                (key,),
            )
            job = claim(worker)
            assert job["event_key"] == key
            ok = publish_local_event(
                worker, job, baseline_reviewed=True, adapter=adapter
            )
            assert finish(worker, job, accepted=ok)
            return ok

        assert not dispatch("PROCESSING") and not seen
        assert dispatch("ORDERED")
        assert not dispatch("PROCESSING")
        assert dispatch("BARCODE_COLLECTED") and dispatch("PROCESSING")
    assert seen == STAGES[:3]
