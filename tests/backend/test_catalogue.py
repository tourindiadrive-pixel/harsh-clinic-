"""Unprivileged public HTTP reads against reviewed disposable PostgreSQL records."""

from uuid import uuid4

import pytest

A = "/branches/jhotwara-clinic"
B = "/branches/vaishali-nagar-centre"
CODE = "SRV-DIET-01"


def read(s, path):
    result = s.client.get(path)
    assert result.status_code == 200
    assert result.headers["cache-control"] == "no-store"
    return result.json()


def slots(s, code=CODE, branch=A):
    return read(s, branch + "/availability?service_code=" + code)


@pytest.fixture(scope="module")
def window(service):
    return service.slot(43)


def test_public_projection_and_branch_scope(service, window):
    s = service
    assert read(s, A + "/catalogue") == [
        {
            "service_code": CODE,
            "branch_id": "jhotwara-clinic",
            "title": "Reviewed consultation",
            "stream": "DIET_NUTRITION",
            "price_paise": 10000,
            "consultation": True,
            "glucose_protocol": "NOT_APPLICABLE",
            "is_outsourced": False,
            "is_package": False,
        }
    ]
    assert read(s, B + "/catalogue") == []
    assert slots(s, branch=B) == [] and slots(s, "HIDDEN") == []
    rows = slots(s)
    assert rows and all(
        r["branch_id"] == "jhotwara-clinic"
        and r["service_code"] == CODE
        and r["remaining_capacity"] > 0
        for r in rows
    )
    assert set(rows[0]) == {
        "branch_id",
        "slot_id",
        "resource_code",
        "service_code",
        "start_at",
        "end_at",
        "remaining_capacity",
        "version",
    }


@pytest.mark.parametrize(
    "path",
    [
        "/branches?include_inactive=true",
        "/branches/ALL/catalogue",
        "/branches/bad%20slug/availability",
        A + "/catalogue?published=false",
        A + "/availability?service_code=",
        A + "/availability?service_code=x&service_code=y",
        A + "/availability?service_code=one%20two",
        A + "/availability?service_code=" + "a" * 65,
    ],
)
def test_public_input_rejected(service, path):
    result = service.client.get(path)
    assert result.status_code == 422 and result.json()["code"] in (
        "INVALID_BRANCH",
        "INVALID_FILTER",
    )


@pytest.mark.parametrize(
    "column", ["published", "active", "price_confirmed", "availability_confirmed"]
)
def test_publication_enforced_on_reads_and_hold(service, window, column):
    s = service
    # Only the enumerated review columns are varied by the fixture owner.
    sql = f"UPDATE branch_services SET {column}=%s WHERE service_id=(SELECT id FROM services WHERE service_code=%s)"
    try:
        s.db.execute(sql, (False, CODE))
        assert read(s, A + "/catalogue") == [] and slots(s) == []
        response = s.client.post(
            "/booking-holds",
            json=window,
            headers={
                "Cookie": "precure_session=" + s.user.token,
                "Idempotency-Key": str(uuid4()),
            },
        )
        assert response.status_code == 409
    finally:
        s.db.execute(sql, (True, CODE))


@pytest.mark.parametrize(
    "column,bad,original",
    [
        ("active", False, True),
        ("availability_status", "PENDING_CONFIRMATION", "VERIFIED"),
        ("price_paise", 11000, 10000),
        ("price_paise", -1, 10000),
        ("price_paise", None, 10000),
    ],
)
def test_stale_price_and_unverified_or_inactive_service(
    service, window, column, bad, original
):
    sql = f"UPDATE services SET {column}=%s WHERE service_code=%s"
    try:
        service.db.execute(sql, (bad, CODE))
        assert read(service, A + "/catalogue") == [] and slots(service) == []
    finally:
        service.db.execute(sql, (original, CODE))


@pytest.mark.parametrize("column", ["public_details_verified", "active"])
def test_inactive_or_unreviewed_branch_hidden(service, column):
    sql = f"UPDATE branches SET {column}=%s WHERE id=%s"
    try:
        service.db.execute(sql, (False, service.b))
        assert [r["id"] for r in read(service, "/branches")] == ["jhotwara-clinic"]
        for endpoint in ("/catalogue", "/availability"):
            assert service.client.get(B + endpoint).status_code == 404
    finally:
        service.db.execute(sql, (True, service.b))


def test_default_deny_review_invalidation_and_lab_separation(service, window):
    s = service
    # Link to a real slot-bearing test resource: a lab must never leak into consultation availability.
    service_id = s.db.execute(
        """INSERT INTO services(org_id,service_code,title,stream,is_package)
        SELECT org_id,'LAB-PANEL','Panel','DIAGNOSTIC_LAB',true FROM branches WHERE id=%s RETURNING id""",
        (s.a,),
    ).fetchone()[0]
    s.db.execute(
        "INSERT INTO resource_services VALUES (%s,%s)", (s.practitioner, service_id)
    )
    s.db.execute(
        "INSERT INTO branch_services(branch_id,service_id,published) VALUES (%s,%s,true)",
        (s.a, service_id),
    )

    def panel():
        return [
            r for r in read(s, A + "/catalogue") if r["service_code"] == "LAB-PANEL"
        ]

    def approve():
        s.db.execute(
            "UPDATE branch_services SET availability_confirmed=true,price_confirmed=true,published=true WHERE service_id=%s",
            (service_id,),
        )

    try:
        assert not panel()
        approve()
        assert not panel()  # unresolved glucose review
        s.db.execute(
            "UPDATE services SET glucose_protocol='FASTING' WHERE id=%s", (service_id,)
        )
        assert not panel()
        approve()
        (row,) = panel()
        assert (
            row["price_paise"] is None and row["is_package"] and not row["consultation"]
        )
        assert row["glucose_protocol"] == "FASTING"
        s.db.execute("UPDATE services SET price_paise=100 WHERE id=%s", (service_id,))
        assert not panel()
        s.db.execute(
            "UPDATE branch_services SET approved_price_paise=100 WHERE service_id=%s",
            (service_id,),
        )
        assert panel() and not slots(s, "LAB-PANEL")
        s.db.execute("UPDATE services SET title='Changed' WHERE id=%s", (service_id,))
        assert not panel()
    finally:
        s.db.execute("UPDATE services SET active=false WHERE id=%s", (service_id,))


def test_cross_tenant_mapping_never_public(service, window):
    s = service
    other = s.db.execute(
        "INSERT INTO organizations(org_key,legal_display_name) VALUES ('other','Other') RETURNING id"
    ).fetchone()[0]
    item = s.db.execute(
        """INSERT INTO services(org_id,service_code,title,stream,price_paise,glucose_protocol)
       VALUES (%s,'OTHER','Other','CLINICAL_CONSULT',100,'NOT_APPLICABLE') RETURNING id""",
        (other,),
    ).fetchone()[0]
    s.db.execute(
        """INSERT INTO branch_services(branch_id,service_id,published,price_confirmed,availability_confirmed,approved_price_paise)
       VALUES (%s,%s,true,true,true,100)""",
        (s.a, item),
    )
    s.db.execute("INSERT INTO resource_services VALUES (%s,%s)", (s.practitioner, item))
    assert all(r["service_code"] != "OTHER" for r in read(s, A + "/catalogue"))
    assert slots(s, "OTHER") == []


def test_availability_rechecks_credentials_and_full_windows(service, window):
    s = service
    try:
        s.db.execute(
            "UPDATE practitioners SET credentials_verified=false WHERE id=%s",
            (s.practitioner,),
        )
        assert not slots(s)
    finally:
        s.db.execute(
            "UPDATE practitioners SET credentials_verified=true WHERE id=%s",
            (s.practitioner,),
        )
    chosen = s.db.execute(
        "UPDATE slots SET booked_count=capacity_limit WHERE start_at=%s AND practitioner_id=%s RETURNING id",
        (window["slotStartIso"], s.practitioner),
    ).fetchone()[0]
    try:
        assert all(r["slot_id"] != str(chosen) for r in slots(s))
    finally:
        s.db.execute("UPDATE slots SET booked_count=0 WHERE id=%s", (chosen,))
    assert any(r["slot_id"] == str(chosen) for r in slots(s))


def test_branch_edit_withdraws_public_details(service):
    s = service
    try:
        s.db.execute("UPDATE branches SET locality='Changed' WHERE id=%s", (s.b,))
        assert s.client.get(B + "/catalogue").status_code == 404
        assert [r["locality"] for r in read(s, "/branches")] == ["Branch A"]
    finally:
        s.db.execute("UPDATE branches SET locality='Branch B' WHERE id=%s", (s.b,))
        s.db.execute(
            "UPDATE branches SET public_details_verified=true WHERE id=%s", (s.b,)
        )


def test_mapping_cannot_carry_review_to_another_branch(service):
    s = service
    item = s.db.execute(
        """INSERT INTO services(org_id,service_code,title,stream,glucose_protocol)
        SELECT org_id,'MOVE','Review','DIAGNOSTIC_LAB','NOT_APPLICABLE' FROM branches WHERE id=%s RETURNING id""",
        (s.a,),
    ).fetchone()[0]
    s.db.execute(
        """INSERT INTO branch_services(branch_id,service_id,published,price_confirmed,availability_confirmed)
       VALUES (%s,%s,true,true,true)""",
        (s.a, item),
    )
    try:
        assert any(r["service_code"] == "MOVE" for r in read(s, A + "/catalogue"))
        s.db.execute(
            "UPDATE branch_services SET branch_id=%s WHERE service_id=%s", (s.b, item)
        )
        assert not any(
            r["service_code"] == "MOVE"
            for r in read(s, A + "/catalogue") + read(s, B + "/catalogue")
        )
    finally:
        s.db.execute("UPDATE services SET active=false WHERE id=%s", (item,))
