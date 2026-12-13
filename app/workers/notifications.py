"""One explicit local notification tick. No daemon or live/sandbox HTTP client."""

import os
from uuid import UUID

from app.services.brevo import Brevo, DryRun, Result, TemplateRequest
from app.workers.outbox import MAX_ATTEMPTS, claim


def check_worker(db):
    if os.getenv("PRECURE_NOTIFICATION_MODE") != "dry-run":
        raise RuntimeError("NOTIFICATIONS_DISABLED")
    if db.info.transaction_status != 0:
        raise RuntimeError("Idle worker connection required")
    with db.transaction():
        if not db.execute(
            "SELECT current_database()='precure_local' AND current_user='precure_worker'"
        ).fetchone()[0]:
            raise RuntimeError("Dedicated local worker required")


def complete(db, job, outcome):
    """Lease-fenced terminal state or bounded retry. Reasons are fixed; never log provider text."""
    with db.transaction():
        row = db.execute(
            """SELECT attempts FROM outbox_messages WHERE id=%s AND lease_id=%s
            AND event_type='LOCAL_NOTIFICATION' AND state='PROCESSING' AND lease_until>clock_timestamp() FOR UPDATE""",
            (job["id"], job["lease"]),
        ).fetchone()
        if not row:
            return "STALE"
        state = outcome
        if outcome == "RETRY":
            state = "RETRY_EXHAUSTED" if row[0] >= MAX_ATTEMPTS else "PENDING"
        if state in ("INVALID_PAYLOAD", "PERMANENT_REJECTION", "RETRY_EXHAUSTED"):
            db.execute(
                "INSERT INTO worker_dead_letters(event_id,reason) VALUES (%s,%s)",
                (job["id"], state),
            )
            state = "FAILED"
        if state not in ("FAILED", "PENDING", "DRY_RUN_ACCEPTED", "SUPPRESSED"):
            raise ValueError("Unexpected notification outcome")
        db.execute(
            """UPDATE outbox_messages SET state=%s,lease_id=NULL,lease_until=NULL,
            next_attempt_at=clock_timestamp()+interval '1 second' * power(2,attempts) WHERE id=%s""",
            (state, job["id"]),
        )
        return state


def tick(db, *, adapter: Brevo | None = None):
    check_worker(db)
    job = claim(db, notifications=True)
    if not job:
        return None
    with db.transaction():
        item = db.execute(
            "SELECT public.notification_dispatch(%s,%s)", (job["id"], job["lease"])
        ).fetchone()[0]
    if item is None:
        return "STALE"
    if item["status"] != "READY":
        return complete(db, job, item["status"])
    sink = adapter if adapter is not None else DryRun(db, job["lease"])
    route = {"EMAIL": sink.email, "WHATSAPP": sink.whatsapp, "SMS": sink.sms}[
        item["channel"]
    ]
    message = TemplateRequest(
        job["id"], item["eventKey"], item["template"], UUID(item["revision"])
    )
    # Only a typed outcome can acknowledge the lease. Reuse event_key across
    # attempts, including timeouts where acceptance is uncertain.
    try:
        result = route(message)
    except (TimeoutError, ConnectionError):
        result = Result.TRANSIENT
    except Exception:  # noqa: BLE001 - quarantine unexpected adapter failures without provider details
        result = Result.PERMANENT
    if not isinstance(result, Result):
        result = Result.PERMANENT
    return complete(db, job, result.value)
