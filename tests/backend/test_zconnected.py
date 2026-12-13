"""UI verification against the disposable Uvicorn, migration chain and non-owner role."""

import json
import os
import subprocess
from uuid import uuid4

from test_clinical import lab as lab  # noqa: PLC0414 - pytest fixture re-export
from test_notifications import notify as notify  # noqa: PLC0414
from test_notifications import review, run
from test_pos import pos as pos  # noqa: PLC0414 - pytest fixture re-export
from test_workflow_refunds import flow as flow  # noqa: PLC0414 - pytest fixture re-export
from test_workspace import B, get, post
from test_workspace import office as office  # noqa: PLC0414 - pytest fixture re-export


def browser(s, scenario, **data):
    subprocess.run(
        ["node", "tests/backend/browser.mjs", "workspace"],
        input=json.dumps({"scenario": scenario, **data}),
        text=True,
        check=True,
        timeout=80,
        env={
            "PATH": os.environ["PATH"],
            "HOME": os.environ["HOME"],
            "PRECURE_LOCAL_API": "1",
            "PRECURE_LOCAL_HTTP_PORT": str(s.client.base_url.port),
            "VITE_FASTAPI_BASE_URL": "/local-api",
        },
    )


def test_connected_pos_ledger_and_failure(office, pos):
    f = office
    s = f.s
    data = pos.seed(upi=1500)
    s.db.execute(
        "INSERT INTO pos_permissions SELECT id,true FROM memberships WHERE account_id=%s",
        (f.admin.account,),
    )
    rows = get(s, f.admin, "pos").json()["items"]
    assert any(
        r["id"] == data["sourceId"] and r["tax"] == data["taxPaise"] for r in rows
    )
    browser(s, "pos", admin=f.admin.token, source=data["sourceId"])
    assert s.db.execute(
        "SELECT count(*) FROM invoices WHERE entity_id=%s", (data["sourceId"],)
    ).fetchone() == (1,)


def test_connected_clinical_handoff(lab):
    f = lab
    s = f.s
    assert get(s, f.unassigned, "doctor", B).json()["items"] == []
    assert f.visit in get(s, f.signer, "doctor", B).text
    assert f.slot in get(s, f.signer, "windows", B).text
    browser(
        s,
        "lab",
        doctor=f.signer.token,
        patient=f.patient.token,
        collector=f.collector.token,
        verifier=f.verifier.token,
        visit=f.visit,
        panels=f.panels,
        slot=f.slot,
        barcode=f.scan,
        digest=f.digest,
    )
    assert get(s, f.other, "reports", B).json()["items"] == []
    assert get(s, f.patient, "reports", B).json()["items"][0]["stage"] == "RELEASED"


def test_connected_queue_crm_and_offline(office):
    f = office
    s = f.s
    s.db.execute(
        "INSERT INTO local_clients(branch_id,patient,vip) VALUES (%s,%s,true)",
        (s.a, f.patient.patient),
    )
    assert get(s, f.admin, "team").status_code == 200
    browser(
        s,
        "desk",
        admin=f.admin.token,
        desk=f.desk.token,
        practitioner="Desk " + str(f.desk.account)[:8],
        visit=f.id,
        patient=f.patient.token,
    )
    assert s.db.execute(
        "SELECT moderation_status FROM patient_reviews WHERE appointment_id=%s", (f.id,)
    ).fetchone() == ("APPROVED",)


def test_connected_patient_recovery(flow):
    f = flow
    s = f.s
    f.seed()
    assert any(v["id"] == f.id for v in get(s, s.user, "visits").json()["items"])
    browser(s, "recovery", patient=s.user.token, visit=f.id)
    assert s.db.execute(
        "SELECT count(*) FROM refunds WHERE appointment_id=%s", (f.id,)
    ).fetchone() == (1,)
    assert not f.remote.calls


def test_connected_explicit_desk_permission(flow):
    f = flow
    s = f.s
    f.seed()
    staff = s.identity(uuid4().hex[:15], "STAFF")
    data = {"intentConfirmed": True, "amountPaise": 3000}
    assert post(s, staff, f.cancel, data).status_code == 403
    s.db.execute(
        "INSERT INTO desk_permissions SELECT id,true FROM memberships WHERE account_id=%s",
        (staff.account,),
    )
    assert (
        post(
            s, staff, f.move, {"targetSlotId": str(f.slot()), "intentConfirmed": True}
        ).status_code
        == 403
    )
    key = str(uuid4())
    assert post(s, staff, f.cancel, data, key).status_code == 200
    s.db.execute(
        "UPDATE desk_permissions SET cancel_visit=false WHERE membership_id IN (SELECT id FROM memberships WHERE account_id=%s)",
        (staff.account,),
    )
    assert post(s, staff, f.cancel, data, key).status_code == 403


def test_connected_disabled_gates(office):
    f = office
    browser(f.s, "disabled", admin=f.admin.token)


def test_connected_reminder(notify):
    f = notify
    f.cmd["template"] = "REMINDER_60"
    review(f)
    browser(
        f.s,
        "reminder",
        patient=f.patient.token,
        desk=f.s.desk.token,
        visit=str(f.visit),
    )
    assert run(f) == "DRY_RUN_ACCEPTED"
    assert run(f) is None
    assert (
        f.one(
            "SELECT count(*) FROM notification_intents WHERE appointment_id=%s", f.visit
        )
        == 1
    )


def shift_visit(f, seconds):
    f.s.db.execute(
        """WITH moved AS (UPDATE slots SET start_at=now()+%s*interval '1 second',
       end_at=now()+%s*interval '1 second'+interval '30 minutes' WHERE id=%s RETURNING start_at)
       UPDATE appointments SET slot_start_at=moved.start_at FROM moved WHERE id=%s""",
        (seconds, seconds, f.old, f.id),
    )


def test_connected_cutoff_quote_changes(flow):
    f = flow
    f.seed()
    shift_visit(f, 18060)

    def current():
        return next(
            v for v in get(f.s, f.s.user, "visits").json()["items"] if v["id"] == f.id
        )

    assert not current()["late"]
    shift_visit(f, 17999)
    data = {"intentConfirmed": True, "amountPaise": 3000}
    assert post(f.s, f.s.user, f.cancel, data).status_code == 409
    assert current()["late"] and not current()["refunds"]
    data.update(amountPaise=0, acceptZeroRefund=True)
    assert (
        post(f.s, f.s.user, f.cancel, data).json()["status"] == "ZERO_AUTOMATIC_REFUND"
    )
    assert current()["status"] == "CANCELLED" and not current()["refunds"]


def test_connected_reschedule(flow):
    f = flow
    f.seed()
    shift_visit(f, 19000)
    new = f.slot()
    f.s.db.execute(
        "UPDATE slots SET start_at=now()+interval '7 hours',end_at=now()+interval '450 minutes' WHERE id=%s",
        (new,),
    )
    browser(
        f.s,
        "move",
        desk=f.s.desk.token,
        patient=f.s.user.token,
        visit=f.id,
        slot=str(new),
    )
    assert f.s.db.execute(
        "SELECT decision,replacement_slot FROM recovery_choices WHERE appointment_id=%s",
        (f.id,),
    ).fetchone() == ("RESCHEDULE", new)
    assert not f.remote.calls
