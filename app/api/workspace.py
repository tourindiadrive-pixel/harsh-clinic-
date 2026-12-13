"""Branch-scoped local projections and desk actions; no client supplied identities."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Request
from pydantic import Field, StrictInt

from app.db.runtime import require, transaction
from app.services.booking import Command
from app.services.workflows import Transition, transition

router = APIRouter(prefix="/api/v1/branches/{slug}")


@router.get("/workspace/{area}")
def workspace(
    request: Request,
    slug: str,
    area: Literal[
        "queue",
        "display",
        "bookings",
        "visits",
        "doctor",
        "windows",
        "reports",
        "lab",
        "clients",
        "reviews",
        "ratings",
        "team",
        "invoices",
        "pos",
    ],
):
    cfg = request.app.state.config
    sql = "SELECT public.workspace_rows(%s,%s) AS items"
    if area in ("pos", "invoices"):
        require(cfg.pos_enabled, 503, "FEATURE_DISABLED_FAIL_CLOSED")
        sql = "SELECT public.pos_rows(%s,%s) AS items"
    if area in ("doctor", "windows", "reports", "lab"):
        require(cfg.clinical_enabled, 503, "FEATURE_DISABLED_FAIL_CLOSED")
    if area in ("clients", "reviews", "ratings"):
        sql = "SELECT public.crm_rows(%s,%s) AS items"
    # Polling must not indefinitely refresh an idle device.
    with transaction(request, False) as tx:
        tx.authenticate(request, "inspect")
        site = tx.branch(slug)
        items = (
            tx.one("SELECT clinic_ops.unsponsored(%s) AS items", (site,))
            if area == "pos"
            else tx.one(sql, (site, area))
        )["items"]
        require(items is not None)
        if area not in ("queue", "display"):
            tx.db.execute(
                """INSERT INTO audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id)
             VALUES (%s,%s,%s,%s,'BRANCH',%s)""",
                (tx.org, site, tx.actor, "READ_" + area.upper(), site),
            )
        extras = {}
        if area in ("pos", "invoices"):
            extras = tx.one(
                """SELECT public.pos_allowed(%s,%s,true) cashier,public.pos_allowed(%s,%s,true) AND public.workspace_member(%s,ARRAY['ADMIN','SUPER_ADMIN']) corporate""",
                (tx.org, site, tx.org, site, site),
            )
        return {
            **extras,
            "branch": slug,
            "area": area,
            "items": items,
            "refunds": cfg.refunds_enabled,
            "clinical": cfg.clinical_enabled,
            "reminders": cfg.notification_mode == "dry-run",
        }


class Admission(Command):
    appointmentId: UUID


@router.post("/queue/admit")
def admit(request: Request, slug: str, body: Admission):
    with transaction(request) as tx:
        site = tx.branch(slug)
        require(
            tx.one(
                "SELECT public.workspace_member(%s,ARRAY['STAFF','ADMIN']) AS ok",
                (site,),
            )["ok"]
        )

        def execute():
            entry = tx.one(
                "SELECT public.admit_visit(%s,%s) AS id", (site, body.appointmentId)
            )["id"]
            require(entry, 409, "ADMISSION_UNAVAILABLE")
            tx.event("QUEUE_ADMITTED", entry)
            return {"status": "WAITING"}, entry

        return tx.mutate(request, "ADMIT", site, body.model_dump(mode="json"), execute)


class Call(Admission):
    practitionerId: UUID
    version: StrictInt = Field(ge=1)
    fromState: Literal["WAITING", "CHECKED_IN"]


@router.post("/queue/call-next")
def call_next(request: Request, slug: str, body: Call):
    with transaction(request) as tx:
        return transition(
            tx,
            request,
            body.appointmentId,
            Transition(
                fromState=body.fromState, toState="CALLED", version=body.version
            ),
            lane=(tx.branch(slug), body.practitionerId),
        )


class Moderation(Command):
    decision: Literal["APPROVED", "REJECTED"]
    reason: Literal["REVIEWED", "PRIVACY", "ABUSE"]


@router.post("/reviews/{review_id}/moderation")
def moderate(request: Request, slug: str, review_id: UUID, body: Moderation):
    require(
        (body.decision == "APPROVED") == (body.reason == "REVIEWED"),
        422,
        "INVALID_REASON",
    )
    with transaction(request) as tx:
        site = tx.branch(slug)
        require(
            tx.one(
                "SELECT public.workspace_member(%s,ARRAY['ADMIN','SUPER_ADMIN']) AS ok",
                (site,),
            )["ok"]
        )

        def execute():
            require(
                tx.one(
                    "SELECT public.moderate(%s,%s,%s) AS ok",
                    (site, review_id, body.decision),
                )["ok"],
                409,
                "NOT_PENDING",
            )
            return {"status": body.decision}, review_id

        return tx.mutate(
            request,
            "MODERATE_" + body.reason,
            site,
            {**body.model_dump(), "id": str(review_id)},
            execute,
        )
