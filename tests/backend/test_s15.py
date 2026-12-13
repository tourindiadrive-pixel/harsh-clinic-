"""Local-only integration across genuine non-owner sessions and the migration head."""

import base64
import hashlib
import io
import secrets
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from uuid import UUID, uuid4

import pytest
import zxingcpp
from PIL import Image
from pypdf import PdfReader
from test_clinical import download, released
from test_clinical import lab as lab  # noqa: PLC0414
from test_pos import pos as pos  # noqa: PLC0414
from test_runtime import booking, headers, post
from test_workspace import A, B
from test_workspace import office as office  # noqa: PLC0414
from test_zconnected import browser

from app.db.runtime import Rejected
from app.services import local_documents
from app.services.private_reports import LocalObjects, Vault

SITE = {"branchId": "jhotwara-clinic"}


def get(s, path, user):
    return s.client.get(path, headers=headers(user))


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def auth(s, path, data, actor=None):
    return s.client.post(
        "/auth/" + path,
        json=data,
        headers={
            **headers(actor, str(uuid4())),
            "Origin": str(s.client.base_url).split("/api/")[0],
        },
    )


def test_s15_otp(office):
    s = office.s
    s.app.state.config = replace(s.config, otp_sandbox=True)

    def start(phone):
        return auth(s, "otp/start", dict(SITE, phone=phone))

    assert start("9876543210").status_code == 422
    phone = "0001000001"
    trial = ok(start(phone))["challenge"]
    assert start(phone).status_code == 429
    body = {"name": "Test User", "challenge": trial, "code": "246810"}
    for _ in range(5):
        assert auth(s, "register", dict(body, code="000000")).status_code == 401
    assert auth(s, "register", body).status_code == 401
    s.db.execute(
        "update otp_trials set started=now()-interval '1 minute' where id=%s", (trial,)
    )
    assert start(phone).status_code == 429
    phone = "0001000002"
    body["challenge"] = ok(start(phone))["challenge"]
    s.db.execute(
        "update otp_trials set expires=now() where id=%s", (body["challenge"],)
    )
    assert auth(s, "register", body).status_code == 401
    phone = "0001000003"
    body["challenge"] = ok(start(phone))["challenge"]
    user = auth(s, "register", body)
    assert ok(user)["status"] == "VERIFIED"
    assert (
        "HttpOnly" in user.headers["set-cookie"]
        and "Secure" in user.headers["set-cookie"]
    )
    assert auth(s, "register", body).status_code == 401
    s.db.execute(
        "update otp_trials set started=now()-interval '1 minute' where id=%s",
        (body["challenge"],),
    )
    login = auth(
        s, "otp/verify", {"challenge": ok(start(phone))["challenge"], "code": "246810"}
    )
    assert ok(login)["status"] == "VERIFIED"
    from types import SimpleNamespace

    person = SimpleNamespace(token=login.cookies["precure_session"])
    assert ok(get(s, "/auth/profile", person)) == {"name": "Test User", "sessions": 2}
    assert ok(auth(s, "profile", {"name": "New Name", "forget": True}, person)) == {
        "name": "New Name",
        "sessions": 1,
    }
    assert ok(get(s, "/auth/session", person))["memberships"] == [
        {"public_slug": "jhotwara-clinic", "role": "PATIENT"}
    ]
    assert (
        get(
            s, "/auth/session", SimpleNamespace(token=user.cookies["precure_session"])
        ).status_code
        == 401
    )


def pair(s, guardian, dependent, path=A):
    code = ok(post(s, path + "/family/invite", {}, guardian))["code"]
    cmd = {"code": code, "consent": "BOOK_CHECKIN_REPORTS_90_DAYS"}
    assert post(s, path + "/family/grant", cmd, guardian).status_code == 409
    link = ok(post(s, path + "/family/grant", cmd, dependent))
    assert post(s, path + "/family/grant", cmd, dependent).status_code == 409
    return link


def test_s15_proxy(office):
    f = office
    s = f.s
    link = pair(s, s.user, f.patient)
    assert get(s, B + "/family", s.user).status_code == 403
    assert get(s, A + "/family", f.desk).status_code == 403
    assert ok(get(s, A + "/family", s.other)) == {"links": [], "visits": []}
    data = ok(get(s, A + "/family", s.user))
    assert data["links"][0]["patient"] == str(f.patient.patient) and data["visits"][0][
        "id"
    ] == str(f.id)
    with s.db.transaction():
        s.db.execute("set local role precure_api")
        for actor, expected in [(s.other, 0), (s.user, 1)]:
            s.db.execute(
                "select set_config('request.jwt.claim.account_id',%s,true)",
                (str(actor.account),),
            )
            assert s.db.execute(
                "select count(*) from appointments where id=%s", (f.id,)
            ).fetchone() == (expected,)
            assert s.db.execute(
                "select public.is_proxy(%s,%s)", (s.b, f.patient.patient)
            ).fetchone() == (False,)
            assert not s.db.execute(
                "select has_table_privilege(current_user,'care_links','select')"
            ).fetchone()[0]
    data = dict(s.slot(29), patientId=str(f.patient.patient))
    hold = ok(post(s, "/booking-holds", data, s.user))
    assert (
        ok(post(s, A + "/appointments", booking(data, hold["hold_id"]), s.user))[
            "status"
        ]
        == "PENDING_PAYMENT"
    )
    qr = ok(get(s, A + "/pass/" + str(f.id), s.user))
    cmd = {"payload": qr["payload"]}
    assert post(s, A + "/queue/scan", cmd, s.user).status_code == 403
    assert post(s, B + "/queue/scan", cmd, s.away).status_code == 409
    with ThreadPoolExecutor(3) as pool:
        results = list(
            pool.map(lambda _: post(s, A + "/queue/scan", cmd, f.desk), range(3))
        )
    assert sorted(r.status_code for r in results) == [200, 409, 409]
    assert ok(next(r for r in results if r.status_code == 200))["token"] == "T-1"
    assert ok(get(s, A + "/family", s.user))["visits"][-1]["state"] == "CHECKED_IN"
    other = f.visit()
    qr = ok(get(s, A + "/pass/" + str(other), s.user))
    assert post(s, A + "/family/revoke", link, s.other).status_code == 409
    ok(post(s, A + "/family/revoke", link, f.patient))
    assert (
        post(s, A + "/queue/scan", {"payload": qr["payload"]}, f.desk).status_code
        == 409
    )
    assert post(s, "/booking-holds", data, s.user).status_code == 403
    assert ok(get(s, A + "/family", s.user))["visits"] == []


def test_s15_signature(monkeypatch):
    site, visit, user = uuid4(), uuid4(), uuid4()
    token = local_documents.issue(site, visit, user)
    payload = token["payload"]
    assert (
        zxingcpp.read_barcode(
            Image.open(io.BytesIO(base64.b64decode(token["image"])))
        ).text
        == payload
    )
    assert local_documents.verify(site, payload) == (visit, user)
    with pytest.raises(Rejected):
        local_documents.verify(site, ("A" if payload[0] != "A" else "B") + payload[1:])
    monkeypatch.setattr(local_documents.time, "time", lambda: token["expires"])
    with pytest.raises(Rejected):
        local_documents.verify(site, payload)


def report(f, tmp_path):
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
    vault.put(
        UUID(f.report),
        f.one("select release_revision from laboratory_samples where id=%s", f.report),
        pdf,
    )
    return pdf


def test_s15_report(lab, tmp_path):
    f = lab
    s = f.s
    pdf = report(f, tmp_path)
    link = pair(s, f.other, f.patient, B)
    assert ok(get(s, B + "/family", f.other))["visits"][0]["reports"] == [f.report]

    def grant():
        return ok(download(f, f.other))["signed_url"].removeprefix("/api/v1")

    assert get(s, grant(), f.other).content == pdf
    pending = grant()
    ok(post(s, B + "/family/revoke", link, f.patient))
    assert get(s, pending, f.other).status_code == 404
    assert download(f, f.other).status_code == 404


def test_s15_drawer(pos):
    s = pos.s
    actor = pos.actor
    cmd = dict(SITE, amount=500)
    path = "/pos/registers/open"
    assert post(s, path, cmd, s.user).status_code == 403
    shift = ok(post(s, path, cmd, actor))["id"]
    assert post(s, path, cmd, actor).status_code == 409
    sale = pos.seed(upi=1000)
    invoice = ok(post(s, "/pos/settle", sale, actor))["invoiceId"]
    assert ok(get(s, A + "/pos/register", actor))["expected"] == 9501
    end = ok(
        post(s, "/pos/registers/close", dict(cmd, shift=shift, amount=9500), actor)
    )
    assert end["variance"] == -1
    assert post(s, "/pos/settle", pos.seed(), actor).status_code == 409
    path = "/invoices/" + invoice
    for kind in ["invoice", "receipt"]:
        url = path + "/" + kind + ".pdf"
        assert get(s, url, s.other).status_code == 404
        response = get(s, url, s.user)
        assert response.headers["content-type"] == "application/pdf"
        text = PdfReader(io.BytesIO(response.content)).pages[0].extract_text()
        assert (
            "INR 100.01" in text
            and kind.upper() in text
            and ("UPI" in text) == (kind == "receipt")
        )
    adjustment = dict(cmd, reason="Test correction")
    assert post(s, path + "/credit-note", adjustment, s.user).status_code == 403
    note = ok(post(s, path + "/credit-note", adjustment, actor))
    assert note["revenue_debit"] + note["tax_debit"] == 500
    with ThreadPoolExecutor(2) as pool:
        assert sorted(
            pool.map(
                lambda _: (
                    post(
                        s, path + "/credit-note", dict(adjustment, amount=9501), actor
                    ).status_code
                ),
                range(2),
            )
        ) == [200, 409]
    rows = ok(get(s, A + "/credits/" + invoice, actor))
    assert sum(r["tax_debit"] for r in rows) == sale["taxPaise"]
    assert sum(r["payable_credit"] for r in rows) == sale["totalPaise"]
    assert s.db.execute(
        "select count(*) from audit_events where target_id=%s and action like 'SHIFT_%%'",
        (shift,),
    ).fetchone() == (2,)


def audience(f):
    s = f.s
    f.visit(status="COMPLETED")
    s.db.execute(
        "insert into local_clients values(%s,%s,true)", (s.a, f.patient.patient)
    )
    s.db.execute(
        "insert into notification_preferences(membership_id,channel,purpose,opted_in) select id,'SMS','RECALL',true from memberships where account_id=%s",
        (f.patient.account,),
    )
    s.app.state.config = replace(s.app.state.config, notification_mode="dry-run")
    ok(
        post(
            s,
            "/notifications/preferences",
            dict(
                SITE,
                channel="SMS",
                purpose="MARKETING",
                optedIn=True,
                intentConfirmed=True,
            ),
            f.patient,
        )
    )


def test_s15_audience(office):
    f = office
    s = f.s
    audience(f)
    path = "/admin/campaigns/"
    cmd = dict(SITE, channel="SMS", segment="VIP")
    assert post(s, path + "approve", cmd, f.desk).status_code == 403
    assert ok(post(s, path + "preview", cmd, f.admin))["eligible"] >= 1
    assert ok(post(s, path + "approve", cmd, f.admin, "approve-1"))["queued"] >= 1
    ok(post(s, path + "approve", cmd, f.admin, "approve-1"))
    ok(
        post(
            s,
            "/notifications/preferences",
            dict(
                SITE,
                channel="SMS",
                purpose="MARKETING",
                optedIn=False,
                intentConfirmed=True,
            ),
            f.patient,
        )
    )
    ok(post(s, path + "approve", cmd, f.admin))
    assert s.db.execute(
        "select count(*) from campaign_outbox c join memberships m on m.id=c.recipient where m.account_id=%s",
        (f.patient.account,),
    ).fetchone() == (1,)


def admin(f):
    f.s.db.execute(
        "insert into pos_permissions select id,true from memberships where account_id=%s",
        (f.admin.account,),
    )


def test_s15_employer(office, pos):
    f = office
    s = f.s
    admin(f)
    sales = [pos.seed() for _ in range(3)]
    body = dict(SITE, label="Demo employer", discount=1000, ceiling=18002)
    assert post(s, "/employers/create", body, pos.actor).status_code == 403
    firm = ok(post(s, "/employers/create", body, f.admin))["id"]
    ref = s.db.execute(
        "select 'C-'||substr(md5(%s::text||%s::text),1,12)", (s.a, s.user.patient)
    ).fetchone()[0]
    cmd = dict(SITE, company=firm)
    assert (
        post(s, "/employers/link", dict(cmd, ref="C-000000000000"), f.admin).status_code
        == 409
    )
    ok(post(s, "/employers/link", dict(cmd, ref=ref), f.admin))
    visits = [x["sourceId"] for x in sales]
    bill = "/employers/invoice"
    assert post(s, bill, dict(cmd, visits=visits), f.admin).status_code == 409
    assert ok(post(s, bill, dict(cmd, visits=visits[:2]), f.admin))["total"] == 18002
    assert post(s, bill, dict(cmd, visits=visits[2:]), f.admin).status_code == 409
    assert post(s, "/pos/settle", sales[0], pos.actor).status_code == 409
    assert len(ok(get(s, A + "/employers", f.admin))[0]["bills"][0]["lines"]) == 2
    assert visits[0] not in get(s, A + "/workspace/pos", f.admin).text


def test_s15_browser_identity(office):
    office.s.app.state.config = replace(office.s.config, otp_sandbox=True)
    browser(office.s, "identity15")


def test_s15_browser_family(office):
    f = office
    s = f.s
    s.slot(4 + 32)
    browser(
        s,
        "family15",
        guardian=s.other.token,
        patient=f.patient.token,
        staff=f.desk.token,
        patientId=str(f.patient.patient),
    )
    assert s.db.execute(
        "select count(*) from appointments where patient_id=%s and status='PENDING_PAYMENT'",
        (f.patient.patient,),
    ).fetchone() == (1,)


def test_s15_browser_report(lab, tmp_path):
    report(lab, tmp_path)
    pair(lab.s, lab.other, lab.patient, B)
    browser(lab.s, "report15", guardian=lab.other.token)


def test_s15_browser_business(office, pos):
    f = office
    s = f.s
    admin(f)
    audience(f)
    paid = pos.seed()
    sale = pos.seed()
    s.db.execute(
        "update slot_holds set patient_id=%s where id=(select hold_id from appointments where id=%s)",
        (f.patient.patient, sale["sourceId"]),
    )
    s.db.execute(
        "update appointments set patient_id=%s where id=%s",
        (f.patient.patient, sale["sourceId"]),
    )
    ref = s.db.execute(
        "select 'C-'||substr(md5(%s::text||%s::text),1,12)", (s.a, f.patient.patient)
    ).fetchone()[0]
    browser(s, "business15", admin=f.admin.token, ref=ref, source=paid["sourceId"])


def test_s15_grant_expiry(office):
    f = office
    s = f.s
    link = pair(s, s.other, f.patient)
    path = A + "/pass/" + str(f.id)
    assert get(s, path, s.other).status_code == 200
    assert get(s, "/appointments/" + str(f.id) + "/billing", s.other).status_code == 403
    s.db.execute("update care_links set until_at=now() where id=%s", (link["id"],))
    assert get(s, path, s.other).status_code == 404
    assert ok(get(s, A + "/family", s.other))["links"] == []


def test_s15_actor_access(office, pos):
    f = office
    s = f.s
    admin(f)
    s.app.state.config = replace(s.app.state.config, notification_mode="dry-run")
    for actor in [f.admin, f.desk, f.patient]:
        assert get(s, B + "/employers", actor).status_code == 403
        assert get(s, B + "/pos/register", actor).status_code == 403
        assert (
            post(
                s,
                "/admin/campaigns/preview",
                {
                    "branchId": "vaishali-nagar-centre",
                    "channel": "SMS",
                    "segment": "ALL",
                },
                actor,
            ).status_code
            == 403
        )
    with s.db.transaction():
        s.db.execute("SET LOCAL ROLE precure_api")
        assert s.db.execute(
            "select count(*) from pg_tables where schemaname='public' and tablename=ANY(%s) and rowsecurity and not has_table_privilege(current_user,tablename,'SELECT,UPDATE,INSERT,DELETE')",
            (
                [
                    "cash_shifts",
                    "otp_trials",
                    "credit_postings",
                    "care_links",
                    "marketing_choices",
                    "campaign_outbox",
                    "employers",
                    "sponsorships",
                    "company_lines",
                    "company_bills",
                ],
            ),
        ).fetchone() == (10,)
        assert s.db.execute(
            "select clinic_ops.drawer(%s,'read',null,null),clinic_ops.audience(%s,'SMS','ALL',null)",
            (s.a, s.a),
        ).fetchone() == (None, None)


def test_s15_route_inventory():
    import re
    from pathlib import Path

    from app.api.main import create_app

    documented = re.findall(
        r"^\| `((?:GET|POST) /api/v1/[^`]+)` \|",
        Path("docs/LOCAL_API.md").read_text().split("## S15 · API consumer audit")[1],
        re.MULTILINE,
    )
    actual = [
        f"{method.upper()} {path}"
        for path, methods in create_app().openapi()["paths"].items()
        for method in methods
    ]
    assert sorted(actual) == sorted(documented)


def test_s17_family_inspect_and_invites(office):
    s = office.s
    actor = office.patient
    sql = "select last_seen_at from sessions where account_id=%s order by id"
    before = s.db.execute(sql, (actor.account,)).fetchall()
    ok(get(s, A + "/family", actor))
    assert before and before == s.db.execute(sql, (actor.account,)).fetchall()
    with ThreadPoolExecutor(3) as pool:
        invites = list(
            pool.map(lambda _: ok(post(s, A + "/family/invite", {}, actor)), range(3))
        )
    assert len({i["code"] for i in invites}) == 3
    assert s.db.execute(
        "select count(*) from care_links where guardian=%s and dependent is null and not revoked",
        (actor.account,),
    ).fetchone() == (1,)


def test_s17_scan_expired_while_waiting(office, monkeypatch):
    f = office
    qr = ok(get(f.s, A + "/pass/" + str(f.id), f.patient))
    from types import SimpleNamespace

    times = iter([qr["expires"] - 1, qr["expires"]])
    with monkeypatch.context() as m:
        m.setattr(local_documents, "time", SimpleNamespace(time=lambda: next(times)))
        result = post(f.s, A + "/queue/scan", {"payload": qr["payload"]}, f.desk)
        assert result.status_code == 409 and "INVALID_PASS" in result.text
    ok(post(f.s, A + "/queue/scan", {"payload": qr["payload"]}, f.desk))
