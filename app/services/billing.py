"""Local POS contracts. Never accept client prices, payment status or tax rates."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import Field, StrictBool, StrictInt, ValidationError

from app.db.runtime import Rejected, require, transaction
from app.services.booking import Command
from app.services.cashfree import exact_json

MAX_PAISE = 9007199254740991


class Settlement(Command):
    branchId: str = Field(pattern="^[a-z0-9-]{1,64}$")
    sourceType: Literal["CONSULTATION", "DIAGNOSTIC"]
    sourceId: UUID
    totalPaise: StrictInt = Field(gt=0, le=MAX_PAISE)
    taxPaise: StrictInt = Field(ge=0, le=MAX_PAISE)
    cashPaise: StrictInt = Field(ge=0, le=MAX_PAISE)
    upiReceiptId: UUID | None = None
    intentConfirmed: StrictBool


def enabled(request):
    require(request.app.state.config.pos_enabled, 503, "FEATURE_DISABLED_FAIL_CLOSED")


def document(tx, invoice_id, ledger=False):
    result = tx.one(
        "SELECT public.pos_document(%s,%s,%s) AS receipt", (tx.org, invoice_id, ledger)
    )["receipt"]
    require(result, 404, "INVOICE_UNAVAILABLE")
    return result


def settle(request):
    enabled(request)
    require(len(request.headers.getlist("idempotency-key")) == 1, 422, "INVALID_KEY")
    try:
        cmd = Settlement.model_validate(exact_json(request.state.raw))
    except ValidationError:
        raise Rejected(422, "INVALID_SETTLEMENT") from None
    require(cmd.intentConfirmed, 422, "CONFIRMATION_REQUIRED")
    with transaction(request) as tx:
        site = tx.branch(cmd.branchId)
        require(
            tx.one(
                "SELECT public.pos_allowed(%s,%s,%s) AS allowed",
                (tx.org, site, cmd.cashPaise > 0),
            )["allowed"]
        )

        def issue():
            invoice = tx.one(
                "SELECT public.pos_issue(%s,%s,%s,%s,%s,%s,%s,%s) AS id",
                (
                    tx.org,
                    site,
                    cmd.sourceType,
                    cmd.sourceId,
                    cmd.totalPaise,
                    cmd.taxPaise,
                    cmd.cashPaise,
                    cmd.upiReceiptId,
                ),
            )["id"]
            require(invoice, 409, "SETTLEMENT_NOT_VERIFIED")
            tx.event("LOCAL_INVOICE_ISSUED", invoice)
            return document(tx, invoice), invoice

        return tx.mutate(
            request, "POS_SETTLE", site, cmd.model_dump(mode="json"), issue
        )


def read(request, invoice_id, ledger=False):
    enabled(request)
    with transaction(request) as tx:
        result = document(tx, invoice_id, ledger)
        tx.db.execute(
            """INSERT INTO audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id)
                         VALUES (%s,%s,%s,%s,'INVOICE',%s)""",
            (
                tx.org,
                result["branchId"],
                tx.actor,
                "LEDGER_READ" if ledger else "INVOICE_READ",
                invoice_id,
            ),
        )
        return result


def reconcile(request, slug):
    enabled(request)
    query = request.query_params
    require(
        set(query) == {"businessDate"} and len(query.getlist("businessDate")) == 1,
        422,
        "INVALID_BUSINESS_DATE",
    )
    try:
        day = date.fromisoformat(query["businessDate"])
    except ValueError:
        raise Rejected(422, "INVALID_BUSINESS_DATE") from None
    require(day.isoformat() == query["businessDate"], 422, "INVALID_BUSINESS_DATE")
    with transaction(request) as tx:
        site = tx.branch(slug)
        totals = tx.one(
            "SELECT public.pos_day(%s,%s,%s) AS totals", (tx.org, site, day)
        )["totals"]
        require(totals is not None)
        # Do not serialize a valid SQL aggregate as a lossy browser number.
        require(
            all(
                abs(v) <= MAX_PAISE
                for row in totals
                for k, v in row.items()
                if k != "kind"
            ),
            409,
            "AGGREGATE_OUT_OF_RANGE",
        )
        tx.db.execute(
            """INSERT INTO audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id,metadata_json)
           VALUES (%s,%s,%s,'POS_RECONCILIATION_READ','BRANCH',%s,jsonb_build_object('businessDate',%s::date))""",
            (tx.org, site, tx.actor, site, day),
        )
        return {
            "environment": "local",
            "businessDate": day,
            "currency": "INR",
            "unit": "paise",
            "streams": totals,
        }
