"""One bounded scheduler invocation. No dispatch of new payments or refunds."""

import re
from collections import Counter

from psycopg.errors import UniqueViolation
from psycopg.types.json import Jsonb

from app.api.security import validate_environment
from app.db.runtime import Rejected, require
from app.services.cashfree import REFERENCE
from app.services.refunds import REF, evidence
from app.workers.notifications import tick


def lookup(client, item):
    order, ref = item["ord"], item["ref"]
    require(re.fullmatch(REFERENCE, order))
    if ref is None:
        event = client.order(order, item["paise"])
        require(event.ref == order and event.paise == item["paise"])
        return {"state": event.state, "payment": event.payment}
    require(re.fullmatch(REF, ref))
    fields = evidence(client.request(f"/{order}/refunds/{ref}"))
    require(fields[:2] == (ref, order) and fields[4] == item["paise"])
    return {"state": fields[5], "payment": fields[2], "remote": fields[3]}


def finish_sync(db, item, merchant, proof):
    """Use a savepoint so a duplicate capture cannot stall the rest of the batch."""

    def finish(data):
        return db.execute(
            "SELECT public.sync_finish(%s,%s,%s,%s)",
            (item["id"], item["lease"], merchant, Jsonb(data)),
        ).fetchone()[0]

    with db.transaction():
        try:
            with db.transaction():
                return finish(proof)
        except UniqueViolation as exc:
            if exc.diag.constraint_name != "sandbox_captures_payment_id_key":
                raise
            # The first transaction's financial effects and lease update both
            # rolled back. Fence the same lease again for a sanitized audit.
            return finish({"failure": "MISMATCH"})


def run_due(db, config, *, limit=10):
    validate_environment(enabled=True)
    if (
        not config.enabled
        or type(limit) is not int
        or not 1 <= limit <= 100
        or db.info.transaction_status != 0
    ):
        raise RuntimeError("Invalid reconciliation context")
    with db.transaction():
        if not db.execute(
            "SELECT current_user='precure_worker' AND current_database()='precure_local'"
        ).fetchone()[0]:
            raise RuntimeError("Dedicated local worker required")
    counts = Counter()
    if config.notification_mode == "dry-run":
        for _ in range(limit):
            state = tick(db)
            if not state:
                break
            counts["NOTIFY_" + state] += 1
    else:
        counts["NOTIFICATIONS_DISABLED"] = 1
    client = config.cashfree
    if not client:
        counts["CASHFREE_DISABLED"] = 1
        return dict(counts)
    refunds = config.refunds_enabled and config.refund_sandbox
    if not refunds:
        counts["REFUNDS_DISABLED"] = 1
    for _ in range(limit):
        with db.transaction():
            item = db.execute(
                "SELECT public.sync_claim(%s,%s)", (client.merchant, refunds)
            ).fetchone()[0]
        if not item:
            break
        try:
            proof = lookup(client, item)
        except Rejected as exc:
            proof = {"failure": "UNAVAILABLE" if exc.status == 503 else "MISMATCH"}
        result = finish_sync(db, item, client.merchant, proof)
        counts[("REFUND_" if item["ref"] else "ORDER_") + result] += 1
    return dict(counts)
