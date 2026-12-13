"""Local clinic commands. All tenant/actor identities come from the current session."""

import hmac
import secrets
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Request, Response
from pydantic import Field, StrictInt, ValidationError

from app.api.auth import SESSION, audit, auth_key, set_cookie
from app.db.runtime import Rejected, digest, require, transaction
from app.services import billing, local_documents
from app.services.booking import Command, appointment
from app.services.cashfree import exact_json

router = APIRouter(prefix="/api/v1")
_PAIRING_KEY = secrets.token_bytes(32)


def once(tx, key):
    # Auth credentials are never cached or replayed, even for the same key.
    tx.db.execute(
        "INSERT INTO idempotency_keys(key,body_hash,response_status,response_body_json) VALUES(%s,%s,200,'{}')",
        (digest(key), digest("single-use")),
    )


def parse(request, model, enabled=True):
    require(enabled, 503, "FEATURE_DISABLED_FAIL_CLOSED")
    try:
        return model.model_validate(exact_json(request.state.raw))
    except ValidationError:
        raise Rejected(422, "INVALID_COMMAND") from None


class Branch(Command):
    branchId: str = Field(pattern="^[a-z0-9-]{1,64}$")


class Start(Branch):
    phone: str = Field(pattern="^000[0-9]{7}$")


class Verify(Command):
    challenge: UUID
    code: str = Field(pattern="^[0-9]{6}$")


class Register(Verify):
    name: str = Field(min_length=2, max_length=100)


@router.post("/auth/otp/start")
def start(request: Request):
    cmd = parse(request, Start, request.app.state.config.otp_sandbox)
    key = auth_key(request)
    challenge = uuid4()
    with transaction(request, False) as tx:
        once(tx, "otp:start:" + key)
        require(
            tx.one(
                "select clinic_ops.challenge(%s,%s,%s) ok",
                (tx.branch(cmd.branchId), cmd.phone, challenge),
            )["ok"],
            429,
            "RATE_LIMITED",
        )
    return {"challenge": challenge, "expiresIn": 300, "mode": "sandbox"}


@router.post("/auth/register")
@router.post("/auth/otp/verify")
def verify(request: Request, response: Response):
    register = request.url.path.endswith("/register")
    cmd = parse(
        request, Register if register else Verify, request.app.state.config.otp_sandbox
    )
    key = auth_key(request)
    token = secrets.token_urlsafe(32)
    with transaction(request, False) as tx:
        once(tx, f"otp:{cmd.challenge}:{key}")
        row = tx.one(
            "select * from clinic_ops.verify(%s,%s,%s,%s)",
            (
                cmd.challenge,
                secrets.compare_digest(cmd.code, "246810"),
                cmd.name if register else None,
                digest(token),
            ),
        )
        if row:
            tx.actor = row["actor"]
            audit(tx, request, "REGISTER" if register else "OTP_LOGIN", row["device"])
    # Raise after commit: failed guesses must consume attempts.
    require(row, 401, "CHALLENGE_UNAVAILABLE")
    set_cookie(response, SESSION, token, 90 * 86400)
    return {"status": "VERIFIED"}


class Profile(Command):
    name: str | None = Field(None, min_length=2, max_length=100)
    forget: bool = Field(False, strict=True)


@router.get("/auth/profile")
@router.post("/auth/profile")
def profile(request: Request):
    cmd = Profile()
    if request.method == "POST":
        key = auth_key(request)
        cmd = parse(request, Profile)
    with transaction(request, False) as tx:
        device = tx.authenticate(request)["device"]
        if request.method == "POST":
            tx.db.execute(
                "INSERT INTO idempotency_keys(key,body_hash,response_status,response_body_json) VALUES(%s,%s,200,'{}')",
                (digest(f"profile:{device}:{key}"), digest(cmd.model_dump_json())),
            )
        result = tx.one(
            "select clinic_ops.profile(%s,%s,%s) doc", (device, cmd.name, cmd.forget)
        )["doc"]
        require(result)
        audit(tx, request, "PROFILE_" + request.method, device)
        return result


def allowed(tx, site, roles, cash=False):
    require(
        tx.one(
            "SELECT public.workspace_member(%s,%s) AND (NOT %s OR public.pos_allowed(%s,%s,true)) ok",
            (site, roles.split(), cash, tx.org, site),
        )["ok"]
    )


def record(tx, site, action, target):
    tx.db.execute(
        "INSERT INTO audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id) VALUES(%s,%s,%s,%s,'LOCAL',%s)",
        (tx.org, site, tx.actor, action, target),
    )


@router.get("/branches/{slug}/family")
def family(request: Request, slug: str):
    # The family panel polls even when the patient isn't interacting with it.
    with transaction(request, False) as tx:
        tx.authenticate(request, "inspect")
        site = tx.branch(slug)
        allowed(tx, site, "PATIENT")
        record(tx, site, "FAMILY_READ", tx.actor)
        doc = tx.one(
            "select clinic_ops.care(%s,'list',null,null) links,clinic_ops.proxy_rows(%s) visits",
            (site, site),
        )
        if (
            not request.app.state.config.report_store
            or not request.app.state.config.clinical_enabled
        ):
            for row in doc["visits"]:
                row["reports"] = []
        return doc


class Grant(Command):
    code: str = Field(pattern="^[a-f0-9]{32}$")
    consent: Literal["BOOK_CHECKIN_REPORTS_90_DAYS"]


class Revoke(Command):
    id: UUID


@router.post("/branches/{slug}/family/{op}")
def care(request: Request, slug: str, op: Literal["invite", "grant", "revoke"]):
    cmd = parse(request, {"invite": Command, "grant": Grant, "revoke": Revoke}[op])
    with transaction(request) as tx:
        site = tx.branch(slug)
        allowed(tx, site, "PATIENT")

        def pairing(target):
            return hmac.digest(
                _PAIRING_KEY, f"{site}:{tx.actor}:{target}".encode(), "sha256"
            ).hex()[:32]

        invited = uuid4()
        code = pairing(invited) if op == "invite" else getattr(cmd, "code", "")

        def execute():
            if op == "invite":
                # Serialize replacement of pending invitations across tabs.
                tx.db.execute(
                    "SELECT pg_advisory_xact_lock(hashtextextended(%s,0))",
                    (f"care:{site}:{tx.actor}",),
                )
            target = tx.one(
                "select clinic_ops.care(%s,%s,%s,%s) id",
                (site, op, digest(code), getattr(cmd, "id", invited)),
            )["id"]
            require(target, 409, "LINK_UNAVAILABLE")
            return {"id": target}, target

        result = tx.mutate(
            request, "FAMILY_" + op.upper(), site, cmd.model_dump(mode="json"), execute
        )
        if op == "invite":
            return {**result, "code": pairing(result["id"])}
        return result


@router.get("/branches/{slug}/pass/{visit}")
def pass_for(request: Request, slug: str, visit: UUID):
    with transaction(request) as tx:
        site = tx.branch(slug)
        allowed(tx, site, "PATIENT")
        row = appointment(tx, visit)
        require(
            row["branch_id"] == site
            and row["status"] == "CONFIRMED"
            and tx.one(
                """select 1 from appointments a where a.id=%s and (a.slot_start_at at time zone 'Asia/Kolkata')::date=(now() at time zone 'Asia/Kolkata')::date and
        (public.is_proxy(a.branch_id,a.patient_id) or exists(select from patients p where p.id=a.patient_id and p.primary_account_id=%s))""",
                (visit, tx.actor),
            ),
            409,
            "PASS_UNAVAILABLE",
        )
        record(tx, site, "ISSUE_PASS", visit)
        return local_documents.issue(site, visit, tx.actor)


class Scan(Command):
    payload: str = Field(pattern="^[A-Za-z0-9_-]{134}$")


@router.post("/branches/{slug}/queue/scan")
def scan(request: Request, slug: str, body: Scan):
    with transaction(request) as tx:
        site = tx.branch(slug)
        allowed(tx, site, "STAFF ADMIN")
        visit, issuer = local_documents.verify(site, body.payload)

        def execute():
            token = tx.one(
                "select clinic_ops.scan(%s,%s,%s) token", (site, visit, issuer)
            )["token"]
            require(token, 409, "CHECK_IN_UNAVAILABLE")
            # A lane lock may have outlived the pass. Roll back admission too.
            local_documents.verify(site, body.payload)
            tx.event("QR_CHECK_IN", visit)
            return {"token": token, "status": "CHECKED_IN"}, visit

        return tx.mutate(request, "QR_CHECK_IN", site, body.model_dump(), execute)


class Open(Branch):
    amount: StrictInt = Field(ge=0, le=billing.MAX_PAISE)


class Close(Open):
    shift: UUID


class Credit(Branch):
    amount: StrictInt = Field(gt=0, le=billing.MAX_PAISE)
    reason: str = Field(min_length=5, max_length=140)


def post(tx, request, site, action, cmd, sql, args, target=None):
    def execute():
        doc = tx.one(sql, args)["doc"]
        require(doc, 409, "NOT_POSTED")
        return doc, target or doc["id"]

    return tx.mutate(request, action, site, cmd.model_dump(mode="json"), execute)


@router.get("/branches/{slug}/pos/register")
def drawer(request: Request, slug: str):
    billing.enabled(request)
    with transaction(request) as tx:
        site = tx.branch(slug)
        allowed(tx, site, "STAFF ADMIN SUPER_ADMIN", True)
        return tx.one("select clinic_ops.drawer(%s,'read',null,null) doc", (site,))[
            "doc"
        ]


@router.post("/pos/registers/{op}")
def shift(request: Request, op: Literal["open", "close"]):
    billing.enabled(request)
    cmd = parse(request, Open if op == "open" else Close)
    with transaction(request) as tx:
        site = tx.branch(cmd.branchId)
        allowed(tx, site, "STAFF ADMIN SUPER_ADMIN", True)
        return post(
            tx,
            request,
            site,
            "SHIFT_" + op.upper(),
            cmd,
            "select clinic_ops.drawer(%s,%s,%s,%s) doc",
            (site, op, cmd.amount, getattr(cmd, "shift", None)),
        )


@router.post("/invoices/{invoice}/credit-note")
def credit(request: Request, invoice: str):
    billing.enabled(request)
    cmd = parse(request, Credit)
    try:
        target = UUID(invoice)
    except ValueError:
        raise Rejected(422, "INVALID_INVOICE") from None
    with transaction(request) as tx:
        site = tx.branch(cmd.branchId)
        allowed(tx, site, "STAFF ADMIN SUPER_ADMIN", True)
        return post(
            tx,
            request,
            site,
            "CREDIT_" + target.hex,
            cmd,
            "select clinic_ops.credit(%s,%s,%s,%s) doc",
            (site, target, cmd.amount, cmd.reason),
        )


@router.get("/branches/{slug}/credits/{invoice}")
def credits(request: Request, slug: str, invoice: UUID):
    billing.enabled(request)
    with transaction(request) as tx:
        site = tx.branch(slug)
        allowed(tx, site, "STAFF ADMIN SUPER_ADMIN", True)
        result = tx.one(
            "select clinic_ops.credit(%s,%s,null,null) doc", (site, invoice)
        )["doc"]
        require(result is not None, 404, "NOT_FOUND")
        record(tx, site, "CREDIT_READ", invoice)
        return result


@router.get("/invoices/{invoice}/{kind}.pdf")
def document(request: Request, invoice: UUID, kind: Literal["invoice", "receipt"]):
    data = local_documents.render(billing.read(request, invoice), kind)
    return Response(
        data,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{kind}.pdf"'},
    )


class Campaign(Branch):
    segment: Literal["VIP", "ALL"]
    channel: Literal["EMAIL", "SMS", "WHATSAPP"]


@router.post("/admin/campaigns/{op}")
def campaign(request: Request, op: Literal["preview", "approve"]):
    cmd = parse(
        request, Campaign, request.app.state.config.notification_mode == "dry-run"
    )
    with transaction(request) as tx:
        site = tx.branch(cmd.branchId)
        allowed(tx, site, "ADMIN SUPER_ADMIN")
        batch = uuid4()
        return post(
            tx,
            request,
            site,
            "CAMPAIGN_" + op.upper(),
            cmd,
            "select clinic_ops.audience(%s,%s,%s,%s) doc",
            (site, cmd.channel, cmd.segment, batch if op == "approve" else None),
            batch,
        )


class Employer(Branch):
    label: str = Field(min_length=2, max_length=80)
    discount: StrictInt = Field(ge=0, le=9900)
    ceiling: StrictInt = Field(gt=0, le=billing.MAX_PAISE)


class Link(Branch):
    company: UUID
    ref: str = Field(pattern="^C-[a-f0-9]{12}$")


class Issue(Branch):
    company: UUID
    visits: list[UUID] = Field(min_length=1, max_length=100)


COMPANY = "select clinic_ops.company(%s,%s,%s,%s,%s,%s,%s,%s::uuid[]) doc"


@router.get("/branches/{slug}/employers")
def employers(request: Request, slug: str):
    billing.enabled(request)
    with transaction(request) as tx:
        site = tx.branch(slug)
        allowed(tx, site, "ADMIN SUPER_ADMIN", True)
        record(tx, site, "EMPLOYER_READ", site)
        return tx.one(COMPANY, (site, "list", None, None, None, None, None, None))[
            "doc"
        ]


@router.post("/employers/{op}")
def employer(request: Request, op: Literal["create", "link", "invoice"]):
    billing.enabled(request)
    cmd = parse(request, {"create": Employer, "link": Link, "invoice": Issue}[op])
    with transaction(request) as tx:
        site = tx.branch(cmd.branchId)
        allowed(tx, site, "ADMIN SUPER_ADMIN", True)
        return post(
            tx,
            request,
            site,
            "COMPANY_" + op.upper(),
            cmd,
            COMPANY,
            (
                site,
                op,
                *(
                    getattr(cmd, k, None)
                    for k in (
                        "company",
                        "label",
                        "discount",
                        "ceiling",
                        "ref",
                        "visits",
                    )
                ),
            ),
        )
