"""Local, role-checked contracts. Never put notes, panel lists or scans into receipts."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictBool, StrictInt, ValidationError, field_validator

from app.db.runtime import Rejected, require, transaction
from app.services.booking import Command
from app.services.cashfree import exact_json

Code = Annotated[str, Field(pattern="^[A-Za-z0-9_-]{1,64}$")]
Stage = Literal["ORDERED", "BARCODE_COLLECTED", "PROCESSING", "VERIFIED", "RELEASED"]


class Confirmed(Command):
    intentConfirmed: StrictBool


class Visit(Confirmed):
    appointmentId: UUID
    panelCodes: list[Code] = Field(max_length=12)

    @field_validator("panelCodes")
    @classmethod
    def distinct(cls, codes):
        if len(set(codes)) != len(codes):
            raise ValueError("Duplicate panel")
        return sorted(codes)


class Sign(Visit):
    kind: Literal["CONSULTATION", "DIET_PLAN"]
    content: str = Field(min_length=1, max_length=4000, pattern=r"^[^\x00]+$")
    previousEncounterId: UUID | None = None
    amendmentReason: str | None = Field(
        default=None, min_length=1, max_length=256, pattern=r"^[^\x00]+$"
    )


class Choice(Visit):
    encounterId: UUID
    acceptInternal: StrictBool
    totalPaise: StrictInt = Field(ge=0, le=9007199254740991)


class Order(Visit):
    encounterId: UUID
    slotId: UUID


class Advance(Confirmed):
    currentStage: Stage
    targetStage: Stage
    barcode: str = Field(pattern="^[A-Z0-9-]{8,64}$")
    reportSha256: str | None = Field(default=None, pattern="^[a-f0-9]{64}$")


def parse(request, schema):
    require(
        request.app.state.config.clinical_enabled, 503, "FEATURE_DISABLED_FAIL_CLOSED"
    )
    require(len(request.headers.getlist("idempotency-key")) == 1, 422, "INVALID_KEY")
    try:
        cmd = schema.model_validate(exact_json(request.state.raw))
    except ValidationError:
        raise Rejected(422, "INVALID_CLINICAL_REQUEST") from None
    require(cmd.intentConfirmed, 422, "CONFIRMATION_REQUIRED")
    return cmd


def submit(request, cmd, operation, target, query, args, result_key, slug=None):
    with transaction(request) as tx:
        site = tx.one(
            "SELECT public.clinical_scope(%s,%s,%s) AS site",
            (tx.org, target, operation),
        )["site"]
        require(site and (slug is None or tx.branch(slug) == site), 403, "FORBIDDEN")

        def execute():
            result = tx.one(query, (tx.org, target, *args))["receipt"]
            require(result, 409, "CLINICAL_STATE_CONFLICT")
            record = UUID(result[result_key])
            if operation == "ORDER" or isinstance(cmd, Advance):
                tx.event("LOCAL_LAB_" + result["stage"], UUID(result["orderId"]))
            return result, record

        # Only the canonical hash and the minimal receipt are persisted by mutate.
        payload = {"target": str(target), **cmd.model_dump(mode="json")}
        action = "CLINICAL_" + operation
        return tx.mutate(request, action, site, payload, execute)


def sign(request):
    cmd = parse(request, Sign)
    require(
        bool(cmd.previousEncounterId) == bool(cmd.amendmentReason),
        422,
        "AMENDMENT_REASON_REQUIRED",
    )
    return submit(
        request,
        cmd,
        cmd.kind,
        cmd.appointmentId,
        "SELECT public.sign_encounter(%s,%s,%s,%s,%s,%s,%s) AS receipt",
        (
            cmd.kind,
            cmd.content,
            cmd.panelCodes,
            cmd.previousEncounterId,
            cmd.amendmentReason,
        ),
        "encounterId",
    )


def referral(request, slug=None):
    cmd = parse(request, Choice if slug is None else Order)
    decision = quote = slot = None
    if isinstance(cmd, Choice):
        decision, quote = cmd.acceptInternal, cmd.totalPaise
        require(decision == (quote > 0), 422, "INVALID_CONSENT_QUOTE")
    else:
        slot = cmd.slotId
    return submit(
        request,
        cmd,
        "CHOICE" if slug is None else "ORDER",
        cmd.appointmentId,
        "SELECT public.local_referral(%s,%s,%s,%s,%s,%s,%s) AS receipt",
        (cmd.encounterId, cmd.panelCodes, decision, quote, slot),
        "encounterId" if slug is None else "orderId",
        slug,
    )


def advance(request, order_id, stage):
    cmd = parse(request, Advance)
    try:
        target = UUID(order_id)
    except ValueError:
        raise Rejected(422, "INVALID_ORDER") from None
    require(
        stage == cmd.targetStage.lower() and cmd.targetStage != "ORDERED",
        422,
        "INVALID_STAGE",
    )
    require(
        (cmd.targetStage in ("VERIFIED", "RELEASED")) == bool(cmd.reportSha256),
        422,
        "INVALID_REPORT_BINDING",
    )
    return submit(
        request,
        cmd,
        cmd.targetStage,
        target,
        "SELECT public.advance_sample(%s,%s,%s,%s,%s,%s) AS receipt",
        (cmd.currentStage, cmd.targetStage, cmd.barcode, cmd.reportSha256),
        "sampleId",
    )


def read(request, target, *, choice=False):
    require(
        request.app.state.config.clinical_enabled, 503, "FEATURE_DISABLED_FAIL_CLOSED"
    )
    query, entity = (
        ("SELECT public.local_choice_view(%s,%s) AS result", "APPOINTMENT")
        if choice
        else ("SELECT public.local_order_view(%s,%s) AS result", "DIAGNOSTIC_ORDER")
    )
    with transaction(request) as tx:
        result = tx.one(query, (tx.org, target))["result"]
        require(result, 404, "NOT_FOUND")
        tx.db.execute(
            """INSERT INTO audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id)
                         VALUES (%s,%s,%s,%s,%s,%s)""",
            (
                tx.org,
                result.pop("site"),
                tx.actor,
                "LAB_CHOICE_READ" if choice else "LAB_ORDER_READ",
                entity,
                target,
            ),
        )
        return result
