"""Loopback integration slice, not a production ASGI deployment."""

import asyncio
import os
import re
from hashlib import sha256
from uuid import UUID, uuid4

from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg import IntegrityError
from psycopg.types.json import Jsonb
from pydantic import Field, ValidationError
from starlette.exceptions import HTTPException

from app.api.auth import router as auth_router
from app.api.business import router as business_router
from app.api.recovery import router as recovery_router
from app.api.security import RateLimit, validate_environment
from app.api.stream import stream
from app.api.workspace import router as workspace_router
from app.db.runtime import LocalConfig, Rejected, require, transaction
from app.services import (
    agents,
    clinical,
    clinical_adapters,
    notifications,
    payments,
    private_reports,
)
from app.services import billing as pos
from app.services import catalogue as storefront
from app.services.booking import Booking, Command, Hold, appointment, reserve
from app.services.cashfree import Sandbox, verify_signature
from app.services.identity import GoogleOIDC
from app.services.workflows import (
    Feedback,
    Inquiry,
    Transition,
    inquire,
    review,
    transition,
)

api = APIRouter(prefix="/api/v1")


def public_filters(request, slug=None, allow_service=False):
    if slug is not None:
        require(
            re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug) and len(slug) <= 64,
            422,
            "INVALID_BRANCH",
        )
    params = request.query_params.multi_items()
    if not params:
        return None
    require(
        allow_service
        and len(params) == 1
        and params[0][0] == "service_code"
        and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", params[0][1]),
        422,
        "INVALID_FILTER",
    )
    return params[0][1]


@api.get("/branches")
def branches(request: Request):
    public_filters(request)
    with transaction(request, False) as tx:
        return storefront.branches(tx)


@api.get("/branches/{slug}/catalogue")
def catalogue(slug: str, request: Request):
    public_filters(request, slug)
    with transaction(request, False) as tx:
        return storefront.catalogue(tx, slug)


@api.get("/branches/{slug}/availability")
def availability(slug: str, request: Request):
    code = public_filters(request, slug, allow_service=True)
    with transaction(request, False) as tx:
        return storefront.availability(tx, slug, code)


@api.post("/booking-holds")
def hold(request: Request, body: Hold):
    with transaction(request) as tx:
        return reserve(tx, request, body.branchId, body)


@api.post("/branches/{slug}/appointments")
def book(slug: str, request: Request, body: Booking):
    with transaction(request) as tx:
        return reserve(tx, request, slug, body)


@api.get("/appointments/{appointment_id}")
def detail(appointment_id: UUID, request: Request):
    with transaction(request) as tx:
        visit = appointment(tx, appointment_id)
        return {k: visit[k] for k in ("id", "slot_start_at", "status")}


@api.get("/appointments/{appointment_id}/billing")
def billing(appointment_id: UUID, request: Request):
    with transaction(request) as tx:
        visit = appointment(tx, appointment_id)
        require(
            tx.one(
                "select 1 where %s in (select public.visible_patient_ids())",
                (visit["patient_id"],),
            )
        )
        invoices = tx.db.execute(
            """SELECT total_paise FROM invoices WHERE consultation_appointment_id=%s
                              AND invoice_type='CONSULTATION_INVOICE'""",
            (appointment_id,),
        ).fetchall()
        refunds = tx.db.execute(
            """SELECT status,amount_paise FROM refunds WHERE appointment_id=%s""",
            (appointment_id,),
        ).fetchall()
        return {"consultationInvoices": invoices, "refunds": refunds}


@api.post("/appointments/{appointment_id}/check-in")
def check_in(appointment_id: UUID, request: Request, body: Transition):
    with transaction(request) as tx:
        return transition(tx, request, appointment_id, body, True)


@api.post("/staff/queue/{appointment_id}/transition")
def queue(appointment_id: UUID, request: Request, body: Transition):
    with transaction(request) as tx:
        return transition(tx, request, appointment_id, body)


@api.get("/branches/{slug}/queue/summary")
def summary(slug: str, request: Request):
    with transaction(request) as tx:
        branch = tx.branch(slug)
        require(
            tx.one(
                """SELECT 1 FROM memberships WHERE account_id=%s AND branch_id=%s
                        AND org_id=%s AND role IN ('STAFF','ADMIN')""",
                (tx.actor, branch, tx.org),
            )
        )
        return tx.db.execute(
            """SELECT state,count(*) AS count FROM queue_entries WHERE branch_id=%s
                            AND business_date=(now() AT TIME ZONE 'Asia/Kolkata')::date
                            GROUP BY state ORDER BY state""",
            (branch,),
        ).fetchall()


@api.post("/payments/attempts")
def create_order(request: Request):
    return payments.process(request)


@api.post("/payments/{ref}/sync")
def sync_order(ref: str, request: Request):
    return payments.process(request, ref)


@api.get("/payments/{ref}/reconcile")
def reconcile(ref: str, request: Request):
    with transaction(request) as tx:
        return payments.snapshot(tx, ref, request.app.state.config.cashfree)


@api.post("/clinical/encounters")
def sign_encounter(request: Request):
    return clinical.sign(request)


@api.get("/clinical/appointments/{appointment_id}/lab-choice")
def review_lab_choice(appointment_id: UUID, request: Request):
    return clinical.read(request, appointment_id, choice=True)


@api.get("/lab/orders/{order_id}")
def lab_order_status(order_id: UUID, request: Request):
    return clinical.read(request, order_id)


@api.post("/clinical/lab-choice")
def lab_choice(request: Request):
    return clinical.referral(request)


@api.post("/branches/{slug}/diagnostic-orders")
def diagnostic_order(slug: str, request: Request):
    return clinical.referral(request, slug)


@api.post("/lab/orders/{order_id}/{stage}")
def advance_sample(order_id: str, stage: str, request: Request):
    return clinical.advance(request, order_id, stage)


@api.get("/reports/{report_id}/download")
def download(report_id: UUID, request: Request):
    if request.app.state.config.report_store is not None:
        return private_reports.issue(request, report_id)
    return clinical_adapters.download(request, report_id)


api.add_api_route(
    "/reports/{report_id}/private/{token}", private_reports.redeem, methods=["GET"]
)


@api.post("/patient/feedback")
def feedback(request: Request, body: Feedback):
    with transaction(request) as tx:
        return review(tx, request, body)


@api.post("/support/inquiries")
def support(request: Request, body: Inquiry):
    with transaction(request, False) as tx:
        return inquire(tx, request, body)


class MockEvent(Command):
    event_id: str = Field(pattern=r"^mock-[a-zA-Z0-9_-]{1,80}$")
    event_type: str = Field(pattern=r"^PAYMENT_(SUCCESS|FAILED)_WEBHOOK$")


@api.post("/payments/cashfree/webhook-inbox")
def inbox(request: Request):
    client = request.app.state.config.cashfree
    if client:
        return payments.receive(request, client)
    # Isolated S2 fixture only, never a fallback after provider verification.
    key = request.app.state.config.mock_inbox_key
    require(key and len(key) >= 32, 503, "CASHFREE_DISABLED")
    raw = request.state.raw
    verify_signature(request.headers, raw, key)
    try:
        event = MockEvent.model_validate_json(raw)
    except ValidationError:
        raise Rejected(422, "INVALID_EVENT") from None
    with transaction(request, False) as tx:
        event_hash = sha256(raw).hexdigest()
        tx.db.execute(
            """INSERT INTO webhook_inbox(provider,event_id,payload_json,body_hash)
                     VALUES ('MOCK_CASHFREE',%s,%s,%s) ON CONFLICT(event_id) DO NOTHING""",
            (event.event_id, Jsonb({"type": event.event_type}), event_hash),
        )
        stored = tx.one(
            "SELECT body_hash FROM webhook_inbox WHERE event_id=%s", (event.event_id,)
        )
        require(stored["body_hash"] == event_hash, 409, "EVENT_MISMATCH")
        return {"status": "RECEIVED"}


@api.post("/pos/settle")
def settle(request: Request):
    return pos.settle(request)


@api.get("/branches/{slug}/pos/reconciliation")
def pos_reconciliation(request: Request, slug: str):
    return pos.reconcile(request, slug)


@api.get("/invoices/{invoice_id}")
def invoice(request: Request, invoice_id: UUID):
    return pos.read(request, invoice_id)


@api.get("/invoices/{invoice_id}/ledger")
def ledger(request: Request, invoice_id: UUID):
    return pos.read(request, invoice_id, ledger=True)


@api.post("/notifications/preferences")
def notification_preferences(request: Request):
    return notifications.submit(request, preference=True)


@api.post("/notifications/send")
def queue_notification(request: Request):
    return notifications.submit(request)


@api.post("/agents/session")
def agent_session(request: Request):
    return agents.dispatch(request, "session")


@api.post("/agents/resolve")
def agent_target(request: Request):
    return agents.dispatch(request, "resolve")


@api.post("/agents/tools/{tool_name}")
def agent_tool(request: Request, tool_name: str):
    return agents.dispatch(request, tool_name, tool=True)


# Explicit integration boundaries, never generic 200 acknowledgements.
def disabled():
    raise Rejected(503, "FEATURE_DISABLED_FAIL_CLOSED")


for path in (
    "/mcp",
    "/crm/patients",
):
    api.add_api_route(
        path,
        disabled,
        methods=["GET" if path.endswith(("/stream", "/patients")) else "POST"],
    )


api.add_api_route("/branches/{slug}/queue/stream", stream, methods=["GET"])


def create_app(config: LocalConfig | None = None):
    validate_environment(enabled=bool(config and config.enabled))
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.state.rate_limit = RateLimit()
    app.state.streams = asyncio.Semaphore(12)
    app.state.config = config or LocalConfig(0, "")
    app.include_router(business_router)
    app.include_router(api)
    app.include_router(auth_router)
    app.include_router(recovery_router)
    app.include_router(workspace_router)

    def error(request, status, code):
        return JSONResponse(
            {
                "code": code,
                "message": "Request not confirmed.",
                "request_id": request.state.request_id,
            },
            status_code=status,
        )

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return error(request, 422, "VALIDATION_ERROR")

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        return error(request, exc.status_code, "HTTP_ERROR")

    @app.middleware("http")
    async def boundary(request, call_next):
        request.state.request_id = str(uuid4())
        try:
            require(request.app.state.config.enabled, 503, "BACKEND_DISABLED")
            require(
                request.app.state.rate_limit.allow(
                    request.client.host if request.client else "unknown",
                    request.url.path,
                    request.method,
                ),
                429,
                "RATE_LIMITED",
            )
            if request.method == "POST":
                require(
                    request.headers.get("origin", str(request.base_url).rstrip("/"))
                    == str(request.base_url).rstrip("/"),
                    403,
                    "CROSS_ORIGIN",
                )
                require(
                    request.headers.get("content-length") == "0"
                    or request.headers.get("content-type", "").split(";")[0]
                    == "application/json",
                    422,
                    "JSON_REQUIRED",
                )
                length = request.headers.get("content-length", "")
                require(
                    length.isdigit() and len(length) <= 5 and int(length) <= 16384,
                    413,
                    "TOO_LARGE",
                )
                request.state.raw = await request.body()
                require(len(request.state.raw) == int(length), 422, "INVALID_LENGTH")
            response = await call_next(request)
        except Rejected as exc:
            response = error(request, exc.status, exc.code)
        except IntegrityError:
            response = error(request, 409, "CONFLICT")
        except Exception as exc:  # noqa: BLE001 - final HTTP privacy boundary for unexpected failures
            # Never include the exception message, URL, payload or SQL parameters.
            import logging

            logging.getLogger("precure").error(
                "request_id=%s failure=%s", request.state.request_id, type(exc).__name__
            )
            response = error(request, 503, "SERVICE_UNAVAILABLE")
        if response.status_code == 429:
            response.headers["Retry-After"] = "5"
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        )
        response.headers["Permissions-Policy"] = (
            "camera=(), microphone=(), geolocation=()"
        )
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = (
            "no-store, no-transform"
            if response.headers.get("content-type", "").startswith("text/event-stream")
            else "no-store"
        )
        response.headers["X-Request-ID"] = request.state.request_id
        return response

    return app


def local_app():
    enabled = os.getenv("PRECURE_LOCAL_API") == "1"
    validate_environment(enabled=enabled)
    if not enabled:
        return create_app()
    # Loading a credential file alone must not opt this local process into egress.
    provider_tests = os.getenv("PRECURE_LOCAL_PROVIDER_TESTS") == "1"
    store = private_reports.configured()
    return create_app(
        LocalConfig(
            int(os.environ["PRECURE_LOCAL_PORT"]),
            os.environ["PRECURE_LOCAL_PASSWORD"],
            True,
            report_store=store,
            report_sandbox=store is not None,
            queue_stream=os.getenv("PRECURE_QUEUE_STREAM", "1") == "1",
            otp_sandbox=os.getenv("PRECURE_OTP_MODE") == "sandbox",
            google=GoogleOIDC.configured() if provider_tests else None,
            cashfree=Sandbox.configured() if provider_tests else None,
            clinical_enabled=os.getenv("PRECURE_LOCAL_CLINICAL") == "1",
            notification_mode=os.getenv("PRECURE_NOTIFICATION_MODE", "disabled"),
            pos_enabled=os.getenv("PRECURE_LOCAL_POS") == "1",
            refunds_enabled=os.getenv("PRECURE_LOCAL_REFUNDS") == "1",
            refund_sandbox=os.getenv("PRECURE_CASHFREE_REFUND_SANDBOX") == "1",
        )
    )
