"""Session endpoints. Browser carries only opaque host-only HttpOnly cookies."""

import re
import secrets

import httpx
from fastapi import APIRouter, Request, Response
from fastapi.responses import RedirectResponse
from psycopg.types.json import Jsonb

from app.db.runtime import Rejected, digest, read_cookie, require, transaction
from app.services.identity import IdentityRejected

router = APIRouter(prefix="/api/v1/auth")
SESSION = "precure_session"
FLOW = "__Host-precure-flow"


def set_cookie(response, name, value, seconds):
    response.set_cookie(
        name,
        value,
        max_age=seconds,
        secure=True,
        httponly=True,
        path="/",
        samesite="lax" if name == FLOW else "strict",
    )


def auth_key(request):
    require(len(request.headers.getlist("idempotency-key")) == 1, 422, "INVALID_KEY")
    key = request.headers.get("idempotency-key", "")
    require(re.fullmatch(r"[A-Za-z0-9_.:-]{8,128}", key), 422, "INVALID_KEY")
    require(
        request.headers.get("origin") == str(request.base_url).rstrip("/"),
        403,
        "ORIGIN_REQUIRED",
    )
    return digest(key)


def audit(tx, request, action, device):
    tx.db.execute(
        """INSERT INTO audit_events(org_id,actor_account_id,action,target_entity,target_id,metadata_json)
                     VALUES (%s,%s,%s,'SESSION',%s,%s)""",
        (
            tx.org,
            tx.actor,
            action,
            device,
            Jsonb({"request_id": request.state.request_id}),
        ),
    )


@router.get("/providers")
def providers(request: Request):
    return {
        "google": request.app.state.config.google is not None,
        "otp": request.app.state.config.otp_sandbox,
    }


@router.post("/google/start")
def start(request: Request, response: Response):
    google = request.app.state.config.google
    require(google, 503, "FEATURE_DISABLED_FAIL_CLOSED")
    key = auth_key(request)
    verifier = secrets.token_urlsafe(32)
    state = secrets.token_urlsafe(32)
    with transaction(request, False) as tx:
        tx.db.execute(
            "INSERT INTO oauth_flows(state_hash,request_hash) VALUES (%s,%s)",
            (digest(state + verifier), key),
        )
    set_cookie(response, FLOW, verifier, 300)
    return {"authorizationUrl": google.authorization_url(state, verifier)}


@router.get("/google/callback")
def callback(request: Request):
    google = request.app.state.config.google
    require(google, 503, "FEATURE_DISABLED_FAIL_CLOSED")
    require(
        all(len(request.query_params.getlist(name)) == 1 for name in ("state", "code")),
        401,
        "LOGIN_REJECTED",
    )
    state = request.query_params.get("state", "")
    verifier = read_cookie(request, FLOW)
    require(re.fullmatch(r"[A-Za-z0-9_-]{43}", state), 401, "LOGIN_REJECTED")
    # Claim the flow before exchanging the code. Failed exchanges need a fresh start.
    with transaction(request, False) as tx:
        claimed = tx.one(
            """UPDATE oauth_flows SET consumed_at=clock_timestamp() WHERE state_hash=%s
                       AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING request_hash""",
            (digest(state + verifier),),
        )
        require(claimed, 401, "LOGIN_REJECTED")
    code = request.query_params.get("code", "")
    require(
        0 < len(code) <= 2048 and "error" not in request.query_params,
        401,
        "LOGIN_REJECTED",
    )
    try:
        subject = google.subject(code, verifier)
    except IdentityRejected:
        raise Rejected(401, "LOGIN_REJECTED") from None
    except httpx.HTTPError:
        raise Rejected(503, "IDENTITY_UNAVAILABLE") from None
    token = secrets.token_urlsafe(32)
    with transaction(request, False) as tx:
        issued = tx.one(
            "SELECT * FROM public.issue_google_session(%s,%s,%s)",
            (tx.org, subject, digest(token)),
        )
        require(issued, 403, "IDENTITY_NOT_LINKED")
        tx.actor = issued["actor"]
        audit(tx, request, "SIGN_IN", issued["device"])
    response = RedirectResponse("/login", status_code=303)
    set_cookie(response, FLOW, "", 0)
    set_cookie(response, SESSION, token, 90 * 86400)
    return response


@router.get("/session")
def inspect(request: Request):
    with transaction(request, False) as tx:
        row = tx.authenticate(request, "inspect")
        memberships = tx.db.execute(
            """SELECT b.public_slug,m.role FROM memberships m JOIN branches b
              ON b.id=m.branch_id AND b.org_id=m.org_id WHERE m.account_id=%s AND m.org_id=%s AND b.active
              AND b.public_slug IS NOT NULL ORDER BY m.role,b.public_slug""",
            (tx.actor, tx.org),
        ).fetchall()
        require(memberships)
        return {
            "memberships": memberships,
            "expiresAt": row["expires_at"],
            "sessionRef": digest(str(row["device"]))[:24],
        }


def change(request, response, operation):
    key = auth_key(request)
    token = secrets.token_urlsafe(32) if operation == "refresh" else ""
    with transaction(request, False) as tx:
        row = tx.authenticate(request, operation, digest(token) if token else None)
        # Do not store or replay bearer tokens. Reuse of the same key rolls back.
        tx.db.execute(
            """INSERT INTO idempotency_keys(key,body_hash,response_status,response_body_json)
                       VALUES (%s,%s,200,'{}')""",
            (digest(f"session:{row['device']}:{key}"), digest(operation)),
        )
        audit(tx, request, operation.upper(), row["device"])
    seconds = max(0, int(row["remaining"])) if token else 0
    set_cookie(response, SESSION, token, seconds)
    return {"status": "ROTATED" if token else "REVOKED"}


@router.post("/session/refresh")
def refresh(request: Request, response: Response):
    return change(request, response, "refresh")


@router.post("/logout")
def logout(request: Request, response: Response):
    return change(request, response, "revoke")
