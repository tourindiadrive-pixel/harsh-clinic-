"""Injection-only test boundaries. No storage SDK, production URL or PATHLAB client."""

import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Protocol
from uuid import UUID

from app.db.runtime import Rejected, require, transaction


@dataclass(frozen=True)
class Grant:
    token: str = field(repr=False)
    expires_at: datetime
    revision: UUID


class PrivateSigner(Protocol):
    # The approved adapter must resolve the released version privately by ID.
    def sign(
        self, report: UUID, actor: UUID, expires_at: datetime, *, revision: UUID
    ) -> Grant: ...


class Pathlab(Protocol):
    def accept(self, order: UUID, stage: str, event_key: str) -> bool: ...


STAGES = ("ORDERED", "BARCODE_COLLECTED", "PROCESSING", "VERIFIED", "RELEASED")


def publish_local_event(
    db, job, *, baseline_reviewed=False, adapter: Pathlab | None = None
):
    """Optional outbox hook. Validate the actual lease, not caller-supplied order data."""
    if baseline_reviewed is not True or adapter is None:
        raise RuntimeError("PATHLAB_DISABLED")
    if db.info.transaction_status != 0:
        raise RuntimeError("Idle worker connection required")
    with db.transaction():
        row = db.execute(
            """SELECT event_type,event_key,payload_json FROM outbox_messages
           WHERE current_database()='precure_local' AND current_user='precure_worker'
           AND id=%s AND lease_id=%s AND state='PROCESSING' AND lease_until>clock_timestamp()""",
            (job["id"], job["lease"]),
        ).fetchone()
        if not row or row[0] not in {"LOCAL_LAB_" + stage for stage in STAGES}:
            raise RuntimeError("INVALID_LAB_EVENT")
        kind, key, data = row
        order = UUID(data["id"])
        if key != f"{kind}:{order}:1":
            raise RuntimeError("INVALID_LAB_EVENT")
        stage = kind.removeprefix("LOCAL_LAB_")
        # Claims can race, and a previous event may still be retrying. Never send
        # a later stage until every predecessor was acknowledged for this order.
        required = [
            f"LOCAL_LAB_{prior}:{order}:1" for prior in STAGES[: STAGES.index(stage)]
        ]
        if required:
            accepted = db.execute(
                """SELECT count(*) FROM outbox_messages WHERE event_key=ANY(%s)
                         AND state='ACCEPTED' AND payload_json->>'id'=%s""",
                (required, str(order)),
            ).fetchone()[0]
            if accepted != len(required):
                return False
    return adapter.accept(order, stage, key) is True


def authorized(tx, report):
    row = tx.one(
        """SELECT d.branch_id,d.patient_id,s.local_sample,s.release_revision FROM diagnostic_orders d JOIN laboratory_samples s
          ON s.diagnostic_order_id=d.id JOIN branches b ON b.id=d.branch_id
          WHERE s.id=%s AND b.org_id=%s AND b.active AND d.status='RELEASED' AND s.stage='RELEASED'""",
        (report, tx.org),
    )
    require(row, 404, "NOT_FOUND")
    tx.patient(row["patient_id"], row["branch_id"])
    return row


def download(request, report):
    cfg = request.app.state.config
    with transaction(request) as tx:
        row = authorized(tx, report)
        actor = tx.actor
        require(
            row["local_sample"]
            and row["release_revision"] is not None
            and cfg.clinical_enabled
            and cfg.report_sandbox
            and cfg.report_signer is not None,
            503,
            "PRIVATE_STORAGE_DISABLED",
        )
    # Never accept a destination or object key from the caller or signer. This harness
    # can only construct a non-resolving test URL, not a live bearer link.
    limit = datetime.now(UTC) + timedelta(seconds=120)
    try:
        grant = cfg.report_signer.sign(
            report, actor, limit, revision=row["release_revision"]
        )
    except Exception:  # noqa: BLE001 - provider details must not escape
        raise Rejected(503, "PRIVATE_STORAGE_UNAVAILABLE") from None
    with transaction(request) as tx:
        require(tx.actor == actor and authorized(tx, report) == row, 404, "NOT_FOUND")
        require(
            isinstance(grant, Grant)
            and grant.revision == row["release_revision"]
            and isinstance(grant.token, str)
            and re.fullmatch("[A-Za-z0-9_-]{32,256}", grant.token)
            and isinstance(grant.expires_at, datetime)
            and grant.expires_at.tzinfo
            and datetime.now(UTC) < grant.expires_at <= limit,
            503,
            "INVALID_PRIVATE_GRANT",
        )
        tx.db.execute(
            """INSERT INTO audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id)
             VALUES (%s,%s,%s,'LOCAL_REPORT_GRANT','SAMPLE',%s)""",
            (tx.org, row["branch_id"], actor, report),
        )
    return {
        "signed_url": "https://reports.invalid/" + grant.token,
        "expires_at": grant.expires_at,
    }
