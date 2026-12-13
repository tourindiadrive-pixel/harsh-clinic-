"""Local refund decisions. A request or outbox receipt is never evidence of payout."""

import re
from hashlib import sha256
from typing import Literal
from uuid import UUID

from psycopg import Error
from psycopg.types.json import Jsonb
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    ValidationError,
)

from app.db.runtime import Rejected, require, transaction
from app.services.cashfree import REFERENCE, amount, exact_json, payment_id

REF = r"RF[a-f0-9]{32}"


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    intentConfirmed: StrictBool


class Cancel(Confirmation):
    amountPaise: StrictInt = Field(ge=0, le=9007199254740991)
    acceptZeroRefund: StrictBool = False


class Mark(Confirmation):
    appointmentId: UUID


class Move(Confirmation):
    targetSlotId: UUID


class Refund(Mark):
    action: Literal[
        "FULL_REFUND", "PARTIAL", "REMAINDER", "LATE_EXCEPTION", "LATE_CAPTURE"
    ]
    amountPaise: StrictInt = Field(gt=0, le=9007199254740991)
    reason: Literal["CLINIC_ERROR", "APPROVED_EXCEPTION", "FEE_ADJUSTMENT"] | None = (
        None
    )


class ProviderCommand(Mark):
    amountPaise: StrictInt = Field(gt=0, le=9007199254740991)


def enabled(request):
    require(
        request.app.state.config.refunds_enabled, 503, "FEATURE_DISABLED_FAIL_CLOSED"
    )


def confirmed(request, schema):
    enabled(request)
    require(len(request.headers.getlist("idempotency-key")) == 1, 422, "INVALID_KEY")
    try:
        body = schema.model_validate(exact_json(request.state.raw))
    except ValidationError:
        raise Rejected(422, "INVALID_RECOVERY_REQUEST") from None
    require(body.intentConfirmed, 422, "CONFIRMATION_REQUIRED")
    return body


def scope(tx, target, operation):
    branch = tx.one(
        "SELECT public.recovery_scope(%s,%s,%s) AS branch", (tx.org, target, operation)
    )["branch"]
    require(branch, 403, "FORBIDDEN")
    return branch


def decide(request, action, appointment_id=None):
    body = confirmed(
        request,
        {"CANCEL": Cancel, "UNAVAILABLE": Mark, "RESCHEDULE": Move, "REFUND": Refund}[
            action
        ],
    )
    try:
        target = UUID(appointment_id) if appointment_id else body.appointmentId
    except ValueError:
        raise Rejected(422, "INVALID_APPOINTMENT") from None
    operation = body.action if isinstance(body, Refund) else action
    if operation in ("LATE_EXCEPTION", "PARTIAL"):
        require(body.reason, 422, "REASON_REQUIRED")
    payload = {**body.model_dump(mode="json"), "appointmentId": str(target)}
    with transaction(request) as tx:
        branch = scope(tx, target, operation)

        def run():
            try:
                row = tx.one(
                    "SELECT public.request_recovery(%s,%s,%s,%s,%s,%s,%s) AS receipt",
                    (
                        tx.org,
                        target,
                        operation,
                        getattr(body, "amountPaise", 0),
                        getattr(body, "acceptZeroRefund", False),
                        getattr(body, "reason", None),
                        getattr(body, "targetSlotId", None),
                    ),
                )
            except Error as exc:
                if exc.sqlstate != "P6001":
                    raise
                raise Rejected(409, exc.diag.message_primary) from None
            return row["receipt"], target

        return tx.mutate(request, "RECOVERY_REQUEST_" + action, branch, payload, run)


def sandbox(request):
    enabled(request)
    config = request.app.state.config
    require(
        config.refund_sandbox and config.cashfree, 503, "FEATURE_DISABLED_FAIL_CLOSED"
    )
    return config.cashfree


def evidence(data):
    require(isinstance(data, dict), 422, "INVALID_REFUND")
    ref = data.get("refund_id")
    order = data.get("order_id")
    state = data.get("refund_status")
    require(
        isinstance(ref, str)
        and re.fullmatch(REF, ref)
        and isinstance(order, str)
        and re.fullmatch(REFERENCE, order)
        and data.get("refund_currency") == "INR"
        and state in ("SUCCESS", "PENDING", "ONHOLD", "FAILED", "CANCELLED"),
        422,
        "INVALID_REFUND",
    )
    return (
        ref,
        order,
        payment_id(data.get("cf_payment_id")),
        payment_id(data.get("cf_refund_id")),
        amount(data.get("refund_amount")),
        state,
    )


def apply(tx, client, fields):
    result = tx.one(
        "SELECT public.apply_sandbox_refund(%s,%s,%s,%s,%s,%s,%s,%s) AS state",
        (tx.org, client.merchant, *fields),
    )["state"]
    require(result, 409, "REFUND_MISMATCH")
    return result


def receive(request, body):
    # Called only after the shared raw-body HMAC and timestamp check.
    client = sandbox(request)
    data = body.get("data")
    require(isinstance(data, dict), 422, "INVALID_REFUND")
    fields = evidence(data.get("refund"))
    key = (
        "rf:"
        + sha256(f"{client.merchant}:{fields[3]}:{fields[-1]}".encode()).hexdigest()
    )
    digest = sha256(request.state.raw).hexdigest()
    with transaction(request, False) as tx:
        inserted = tx.one(
            """INSERT INTO webhook_inbox(provider,event_id,payload_json,body_hash,processed)
           VALUES ('CASHFREE_SANDBOX',%s,%s,%s,true) ON CONFLICT(event_id) DO NOTHING RETURNING event_id""",
            (key, Jsonb({"refundStatus": fields[-1]}), digest),
        )
        if inserted:
            apply(tx, client, fields)
        else:
            previous = tx.one(
                "SELECT body_hash FROM webhook_inbox WHERE event_id=%s", (key,)
            )
            require(previous and previous["body_hash"] == digest, 409, "EVENT_MISMATCH")
    return {"status": "RECEIVED"}


def provider_action(request, ref, dispatch):
    client = sandbox(request)
    command = confirmed(request, ProviderCommand)
    require(re.fullmatch(REF, ref), 422, "INVALID_REFUND")
    target = command.appointmentId
    paise = command.amountPaise
    with transaction(request) as tx:
        branch = scope(tx, target, "PROVIDER")
        prepared = tx.one(
            "SELECT public.prepare_sandbox_refund(%s,%s,%s,%s,%s,%s) AS item",
            (tx.org, target, client.merchant, ref, paise, dispatch),
        )["item"]
        require(prepared, 409, "REFUND_NOT_READY")
        tx.mutate(
            request,
            "REFUND_APPROVE" if dispatch else "REFUND_SYNC",
            branch,
            {"ref": ref, **command.model_dump(mode="json")},
            lambda: ({"ref": ref}, target),
        )
        order = prepared["order"]
        require(re.fullmatch(REFERENCE, order), 409, "INVALID_ORDER")
    # A timeout leaves SUBMITTING. Subsequent requests only look up this reference,
    # even with a new browser key. A missing provider record needs manual review.
    path = f"/{order}/refunds"
    if prepared["submit"]:
        raw = (
            '{"refund_id":"'
            + ref
            + '","refund_amount":'
            + f"{paise // 100}.{paise % 100:02d}"
            + "}"
        )
        data = client.request(path, body=raw, key=prepared["id"])
    else:
        data = client.request(path + "/" + ref)
    fields = evidence(data)
    require(fields[:2] == (ref, order) and fields[4] == paise, 409, "REFUND_MISMATCH")
    with transaction(request, False) as tx:
        result = apply(tx, client, fields)
    return {"environment": "sandbox", "refundReference": ref, "status": result}
