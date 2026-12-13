"""Patient communication preferences and single-visit dry-run intents only."""

from typing import Literal
from uuid import UUID

from pydantic import Field, StrictBool, ValidationError

from app.db.runtime import Rejected, require, transaction
from app.services.booking import Command
from app.services.cashfree import exact_json


class Notification(Command):
    branchId: str = Field(pattern="^[a-z0-9-]{1,64}$")
    channel: Literal["EMAIL", "WHATSAPP", "SMS"]
    intentConfirmed: StrictBool


class Preference(Notification):
    purpose: Literal["APPOINTMENT", "RECALL", "MARKETING"]
    optedIn: StrictBool


class Send(Notification):
    appointmentId: UUID
    template: Literal["CONFIRMATION", "REMINDER_60", "QUEUE_30", "DELAY", "RECALL_30D"]


def submit(request, *, preference=False):
    require(
        request.app.state.config.notification_mode == "dry-run",
        503,
        "FEATURE_DISABLED_FAIL_CLOSED",
    )
    require(len(request.headers.getlist("idempotency-key")) == 1, 422, "INVALID_KEY")
    try:
        cmd = (Preference if preference else Send).model_validate(
            exact_json(request.state.raw)
        )
    except ValidationError:
        raise Rejected(422, "INVALID_NOTIFICATION") from None
    require(cmd.intentConfirmed, 422, "CONFIRMATION_REQUIRED")
    with transaction(request) as tx:
        site = tx.branch(cmd.branchId)
        require(
            tx.one(
                "SELECT public.notification_scope(%s,%s,%s) AS member",
                (tx.org, site, preference),
            )["member"]
        )

        def execute():
            if isinstance(cmd, Preference):
                if cmd.purpose == "MARKETING":
                    member = tx.one(
                        "SELECT clinic_ops.marketing_choice(%s,%s,%s,%s) AS id",
                        (tx.org, site, cmd.channel, cmd.optedIn),
                    )["id"]
                else:
                    member = tx.one(
                        "SELECT public.notification_choice(%s,%s,%s,%s,%s) AS id",
                        (tx.org, site, cmd.channel, cmd.purpose, cmd.optedIn),
                    )["id"]
                require(member)
                return {
                    "mode": "dry-run",
                    "status": "OPTED_IN" if cmd.optedIn else "OPTED_OUT",
                }, member
            intent = tx.one(
                "SELECT public.queue_notification(%s,%s,%s,%s,%s) AS id",
                (tx.org, site, cmd.appointmentId, cmd.channel, cmd.template),
            )["id"]
            require(intent, 409, "NOTIFICATION_INELIGIBLE")
            return {
                "mode": "dry-run",
                "status": "QUEUED",
                "intentId": str(intent),
            }, intent

        return tx.mutate(
            request,
            "NOTIFY_PREFERENCE" if preference else "NOTIFY_QUEUE",
            site,
            cmd.model_dump(mode="json"),
            execute,
        )
