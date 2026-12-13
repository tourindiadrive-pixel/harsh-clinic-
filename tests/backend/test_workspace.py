"""S13 connected workspace tests, disposable records only."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from types import SimpleNamespace
from uuid import uuid4

import pytest

A = "/branches/jhotwara-clinic"
B = "/branches/vaishali-nagar-centre"


def get(s, actor, area, branch=A):
    return s.client.get(
        branch + "/workspace/" + area,
        headers={"cookie": "precure_session=" + actor.token} if actor else {},
    )


def post(s, actor, path, body, key=None):
    return s.client.post(
        path,
        json=body,
        headers={
            "cookie": "precure_session=" + actor.token,
            "idempotency-key": key or str(uuid4()),
        },
    )


@pytest.fixture
def office(service):
    s = service

    def user(role="PATIENT"):
        return s.identity(uuid4().hex[:16], role)

    f = SimpleNamespace(s=s, patient=user(), desk=user("STAFF"), admin=user("ADMIN"))
    f.doctor = s.db.execute(
        """INSERT INTO practitioners(org_id,branch_id,display_label,category,credentials_verified,resource_code)
     SELECT org_id,id,%s,'DOCTOR',true,%s FROM branches WHERE id=%s RETURNING id""",
        ("Desk " + str(f.desk.account)[:8], uuid4().hex, s.a),
    ).fetchone()[0]

    def visit(patient=f.patient, status="CONFIRMED"):
        code = uuid4().hex[:15]
        return str(
            s.db.execute(
                """INSERT INTO appointments(org_id,branch_id,patient_id,practitioner_id,booking_code,slot_start_at,status,
        payment_mode,payment_reference,amount_paise,advance_paid_paise)
        SELECT org_id,id,%s,%s,%s,now(),%s,'ONLINE',%s,10000,3000 FROM branches WHERE id=%s RETURNING id""",
                (patient.patient, f.doctor, code, status, code, s.a),
            ).fetchone()[0]
        )

    f.visit = visit
    f.id = visit()
    try:
        yield f
    finally:
        s.app.state.config = s.config


@pytest.mark.parametrize(
    "area",
    ["visits", "bookings", "queue", "team", "display", "clients", "ratings", "reviews"],
)
def test_workspace_scope(office, area):
    f = office
    s = f.s
    actor = f.patient if area == "visits" else f.admin
    assert get(s, None, area).status_code == 401
    assert get(s, actor, area, B).status_code == 403
    assert get(s, f.desk if area == "visits" else f.patient, area).status_code == 403
    assert get(s, actor, area).status_code == 200


def test_workspace_patient_isolation_and_gates(office):
    f = office
    s = f.s
    assert [x["id"] for x in get(s, f.patient, "visits").json()["items"]] == [f.id]
    assert f.id not in get(s, s.other, "visits").text
    for area in ["pos", "invoices", "doctor", "lab", "windows", "reports"]:
        assert get(s, f.admin, area).status_code == 503
    s.app.state.config = replace(s.config, pos_enabled=True, clinical_enabled=True)
    assert get(s, f.desk, "pos").status_code == 403
    assert get(s, f.admin, "doctor").status_code == 403
    assert get(s, f.patient, "lab").status_code == 403
    assert get(s, f.patient, "reports").json()["items"] == []


def test_workspace_call_next_race(office):
    f = office
    s = f.s
    second = f.visit(s.other)
    for a in [f.id, second]:
        assert (
            post(s, f.desk, A + "/queue/admit", {"appointmentId": a}).status_code == 200
        )
        assert (
            post(s, f.desk, A + "/queue/admit", {"appointmentId": a}).status_code == 409
        )
    assert (
        post(
            s,
            f.desk,
            f"/appointments/{second}/check-in",
            {"fromState": "WAITING", "toState": "CHECKED_IN", "version": 1},
        ).status_code
        == 200
    )
    assert get(s, f.patient, "visits").json()["items"][0]["ahead"] == 1
    assert second not in get(s, f.desk, "display").text
    data = {
        "appointmentId": second,
        "practitionerId": str(f.doctor),
        "version": 2,
        "fromState": "CHECKED_IN",
    }

    def call(**patch):
        return post(s, f.desk, A + "/queue/call-next", {**data, **patch}).status_code

    assert call(appointmentId=f.id, fromState="WAITING", version=1) == 409
    assert call(version=1) == 409
    assert call(practitionerId=str(s.practitioner)) == 403
    s.db.execute("UPDATE practitioners SET active=false WHERE id=%s", (f.doctor,))
    assert call() == 409
    s.db.execute("UPDATE practitioners SET active=true WHERE id=%s", (f.doctor,))
    with ThreadPoolExecutor(4) as pool:
        assert sorted(pool.map(lambda _: call(), range(4))) == [200, 409, 409, 409]
    assert call(appointmentId=f.id, fromState="WAITING", version=1) == 409
    for index, (before, after) in enumerate(
        [("CALLED", "IN_CONSULT"), ("IN_CONSULT", "COMPLETED")], 3
    ):
        assert (
            post(
                s,
                f.desk,
                f"/staff/queue/{second}/transition",
                {"fromState": before, "toState": after, "version": index},
            ).status_code
            == 200
        )
    assert s.db.execute(
        "SELECT status FROM appointments WHERE id=%s", (second,)
    ).fetchone() == ("COMPLETED",)
    assert call(appointmentId=f.id, fromState="WAITING", version=1) == 200


def test_workspace_moderation_and_vip(office):
    f = office
    s = f.s
    completed = f.visit(status="COMPLETED")
    data = {
        "appointmentId": completed,
        "rating": 1,
        "comment": "Synthetic critical feedback",
        "consentPublicReview": True,
    }
    assert post(s, f.patient, "/patient/feedback", data).status_code == 200
    assert (
        post(
            s,
            f.patient,
            "/patient/feedback",
            {
                **data,
                "appointmentId": f.visit(status="COMPLETED"),
                "comment": "private comment",
                "consentPublicReview": False,
            },
        ).status_code
        == 200
    )
    reviews = get(s, f.admin, "reviews").json()["items"]
    assert "private comment" not in str(reviews)
    target = next(x["id"] for x in reviews if x["comment"] == data["comment"])
    path = A + "/reviews/" + target + "/moderation"
    approve = {"decision": "APPROVED", "reason": "REVIEWED"}
    assert post(s, f.desk, path, approve).status_code == 403
    assert post(s, f.admin, path, approve).status_code == 200
    assert post(s, f.admin, path, approve).status_code == 409
    assert get(s, f.admin, "ratings").json()["items"][0]["count"] >= 1
    s.db.execute(
        "INSERT INTO local_clients(branch_id,patient,vip) VALUES (%s,%s,true)",
        (s.a, f.patient.patient),
    )
    clients = get(s, f.admin, "clients")
    assert (
        str(f.patient.patient) not in clients.text
        and data["comment"] not in clients.text
    )
    assert any(x["vip"] and x["visits"] == 2 for x in clients.json()["items"])


def test_workspace_session_change_denies_stale_tabs(office):
    f = office
    s = f.s
    ref = s.client.get(
        "/auth/session", headers={"Cookie": "precure_session=" + f.patient.token}
    ).json()["sessionRef"]
    assert (
        s.client.get(
            A + "/workspace/visits",
            headers={
                "Cookie": "precure_session=" + s.other.token,
                "X-Workspace-Session": ref,
            },
        ).status_code
        == 401
    )
    assert (
        s.client.post(
            A + "/queue/admit",
            json={"appointmentId": f.id},
            headers={
                "Cookie": "precure_session=" + f.desk.token,
                "X-Workspace-Session": ref,
                "Idempotency-Key": str(uuid4()),
            },
        ).status_code
        == 401
    )
    assert not s.db.execute(
        "SELECT 1 FROM queue_entries WHERE appointment_id=%s", (f.id,)
    ).fetchone()


def test_workspace_table_access_inventory(office):
    db = office.s.db
    # Classify every public table readable by either runtime role. Fail on new unreviewed grants.
    tables = db.execute("""SELECT relname,relrowsecurity,has_any_column_privilege('precure_api',oid,'SELECT'),
        has_any_column_privilege('precure_worker',oid,'SELECT') FROM pg_class WHERE relkind IN ('r','p') AND relnamespace='public'::regnamespace""").fetchall()
    assert {name for name, _, _, worker in tables if worker} == {
        "outbox_messages",
        "notification_simulations",
    }
    assert {name for name, rls, api, _ in tables if api and not rls} == {
        "organizations",
        "branches",
        "services",
        "branch_services",
        "practitioners",
        "resource_services",
        "slots",
        "inquiry_quota",
        "webhook_inbox",
        "oauth_flows",
    }
    with db.transaction():
        db.execute("SET LOCAL ROLE precure_api")
        for q in [
            "SELECT id FROM accounts",
            "SELECT id FROM memberships",
            "SELECT id FROM patients",
            "SELECT id FROM appointments",
            "SELECT id FROM queue_entries",
            "SELECT key FROM idempotency_keys",
            "SELECT id FROM diagnostic_orders",
        ]:
            assert db.execute(q).fetchone() is None
        db.execute(
            "SELECT set_config('request.jwt.claim.account_id',%s,true)",
            (str(office.patient.account),),
        )
        assert db.execute("SELECT id FROM accounts").fetchall() == [
            (office.patient.account,)
        ]
        assert db.execute("SELECT account_id FROM memberships").fetchall() == [
            (office.patient.account,)
        ]
        assert db.execute("SELECT id FROM appointments").fetchall()[0][
            0
        ].hex == office.id.replace("-", "")
