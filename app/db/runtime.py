"""Local-only database boundary. No fallback owner connection or demo identity."""

import json
import re
from contextlib import contextmanager
from dataclasses import dataclass, field
from hashlib import sha256
from typing import TYPE_CHECKING
from uuid import UUID

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.services.identity import GoogleOIDC

if TYPE_CHECKING:
    from app.services.cashfree import Sandbox
    from app.services.clinical_adapters import PrivateSigner


class Rejected(Exception):
    def __init__(self, status, code):
        self.status, self.code = status, code


def require(allowed, status=403, code="FORBIDDEN"):
    if not allowed:
        raise Rejected(status, code)


def digest(text):
    return sha256(text.encode()).hexdigest()


def read_cookie(request, name):
    # Reject ambiguous duplicates instead of allowing parser-specific selection.
    values = [
        part.strip().partition("=")[2]
        for raw in request.headers.getlist("cookie")
        for part in raw.split(";")
        if part.strip().partition("=")[0].strip() == name
    ]
    require(
        len(values) == 1 and re.fullmatch(r"[A-Za-z0-9_-]{43}", values[0]),
        401,
        "UNAUTHORIZED",
    )
    return values[0]


@dataclass(frozen=True)
class LocalConfig:
    port: int
    password: str = field(repr=False)
    enabled: bool = False
    mock_inbox_key: bytes | None = field(default=None, repr=False)
    google: GoogleOIDC | None = field(default=None, repr=False)
    cashfree: "Sandbox | None" = field(default=None, repr=False)
    refunds_enabled: bool = False
    refund_sandbox: bool = False
    pos_enabled: bool = False
    agent_mode: str = "disabled"
    agent_host_key: bytes | None = field(default=None, repr=False)
    agent_confirmation_key: bytes | None = field(default=None, repr=False)
    agent_tools: tuple[str, ...] = ()
    notification_mode: str = "disabled"
    clinical_enabled: bool = False
    otp_sandbox: bool = False
    queue_stream: bool = True
    report_store: object | None = field(default=None, repr=False)
    report_sandbox: bool = False
    report_signer: "PrivateSigner | None" = field(default=None, repr=False)


@dataclass
class Transaction:
    db: psycopg.Connection
    org: UUID
    actor: UUID | None = None
    agent_correlation: str | None = None

    def one(self, statement, params=()):
        return self.db.execute(statement, params).fetchone()

    def authenticate(self, request, operation="activity", replacement=None):
        token = read_cookie(request, "precure_session")
        row = self.one(
            "SELECT * FROM public.session_action(%s,%s,%s,%s)",
            (digest(token), self.org, operation, replacement),
        )
        require(row, 401, "UNAUTHORIZED")
        # A stale tab must not read or act on a different signed-in session.
        refs = request.headers.getlist("x-workspace-session")
        require(
            not refs or refs == [digest(str(row["device"]))[:24]],
            401,
            "SESSION_CHANGED",
        )
        self.actor = row["actor"]
        self.db.execute(
            "SELECT set_config('request.jwt.claim.account_id',%s,true)",
            (str(self.actor),),
        )
        return row

    def branch(self, slug):
        b = self.one(
            "SELECT id FROM branches WHERE active AND org_id=%s AND public_slug=%s",
            (self.org, slug),
        )
        require(b, 404, "BRANCH_UNAVAILABLE")
        return b["id"]

    def patient_branches(self):
        return [
            row["public_slug"]
            for row in self.db.execute(
                """SELECT DISTINCT b.public_slug
            FROM memberships m JOIN branches b ON b.id=m.branch_id AND b.org_id=m.org_id
            WHERE m.account_id=%s AND m.org_id=%s AND b.active AND m.scope_type='BRANCH'
            AND m.role='PATIENT' AND b.public_slug IS NOT NULL ORDER BY b.public_slug""",
                (self.actor, self.org),
            )
        ]

    def patient(self, selector, branch):
        require(
            self.one(
                """SELECT 1 FROM memberships WHERE account_id=%s AND org_id=%s
                         AND branch_id=%s AND role='PATIENT'""",
                (self.actor, self.org, branch),
            )
        )
        if selector == "fam-self":
            rows = self.db.execute(
                "SELECT id FROM patients WHERE primary_account_id=%s AND org_id=%s",
                (self.actor, self.org),
            ).fetchall()
            require(len(rows) == 1)
            return rows[0]["id"]
        require(
            self.one(
                "SELECT 1 WHERE public.is_proxy(%s,%s) OR EXISTS(SELECT id FROM patients WHERE id=%s AND org_id=%s)",
                (branch, selector, selector, self.org),
            )
        )
        return selector

    def mutate(self, request, action, branch, payload, execute):
        # The caller checks current authorization BEFORE even a cached replay.
        require(
            len(request.headers.getlist("idempotency-key")) == 1, 422, "INVALID_KEY"
        )
        key = request.headers.get("idempotency-key", "")
        require(re.fullmatch(r"[A-Za-z0-9_.:-]{8,128}", key), 422, "INVALID_KEY")
        scope = digest(f"{self.org}:{self.actor}:{action}:{branch}:{key}")
        body_hash = digest(json.dumps(payload, sort_keys=True, separators=(",", ":")))
        self.db.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (scope,)
        )
        self.db.execute("SELECT set_config('request.retry_scope',%s,true)", (scope,))
        cached = self.one(
            "SELECT body_hash,response_body_json FROM idempotency_keys WHERE key=%s",
            (scope,),
        )
        if cached:
            require(cached["body_hash"] == body_hash, 409, "IDEMPOTENCY_BODY_MISMATCH")
            return cached["response_body_json"]
        result, target = execute()
        self.db.execute(
            """INSERT INTO idempotency_keys(key,body_hash,response_status,response_body_json)
                           VALUES (%s,%s,200,%s)""",
            (scope, body_hash, Jsonb(result)),
        )
        self.db.execute(
            """INSERT INTO audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id,metadata_json)
                           VALUES (%s,%s,%s,%s,%s,%s,%s)""",
            (
                self.org,
                branch,
                self.actor,
                action,
                action,
                target,
                Jsonb(
                    {
                        "request_id": request.state.request_id,
                        **(
                            {"agent_correlation": self.agent_correlation}
                            if self.agent_correlation
                            else {}
                        ),
                    }
                ),
            ),
        )
        return result

    def event(self, kind, target, version=1):
        self.db.execute(
            """INSERT INTO outbox_messages(event_key,event_type,payload_json)
                           VALUES (%s,%s,%s)""",
            (
                f"{kind}:{target}:{version}",
                kind,
                Jsonb({"id": str(target), "version": version}),
            ),
        )


@contextmanager
def transaction(request, authenticated=True):
    cfg = request.app.state.config
    require(cfg.enabled, 503, "BACKEND_DISABLED")
    with psycopg.connect(
        host="127.0.0.1",
        port=cfg.port,
        dbname="precure_local",
        user="precure_api",
        password=cfg.password,
        connect_timeout=3,
        row_factory=dict_row,
        options="-c statement_timeout=8000 -c lock_timeout=5000",
    ) as db:
        row = db.execute("""SELECT o.id FROM organizations o JOIN pg_roles r ON r.rolname=current_user
                          WHERE o.org_key='org-precure-healthcare' AND NOT r.rolsuper AND NOT r.rolbypassrls
                          AND row_security_active('patients') AND row_security_active('appointments')""").fetchone()
        require(row, 503, "DATABASE_NOT_READY")
        tx = Transaction(db, row["id"])
        if authenticated:
            tx.authenticate(request)
        yield tx
