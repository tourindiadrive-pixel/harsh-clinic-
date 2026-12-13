"""PostgreSQL lease lifecycle. No transport or implicit dispatch.

Call each operation on a dedicated worker connection, outside other transactions.
Pass event_key to a future approved idempotent consumer, never the lease ID.
"""

from uuid import uuid4

MAX_ATTEMPTS = 5


def claim(db, *, notifications=False):
    if db.info.transaction_status != 0:
        raise RuntimeError("Worker requires an idle connection")
    with db.transaction():
        row = db.execute(
            """SELECT id,event_key,event_type,payload_json,attempts FROM outbox_messages
          WHERE (event_type='LOCAL_NOTIFICATION')=%s AND (event_key IS NOT NULL OR event_type='LOCAL_NOTIFICATION')
            AND (state='PENDING' AND next_attempt_at<=now()
            OR state='PROCESSING' AND lease_until<=now())
          ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1""",
            (notifications,),
        ).fetchone()
        if not row:
            return None
        event_id, key, kind, payload, attempts = row
        if (
            notifications
            and db.execute(
                "SELECT 1 FROM notification_simulations WHERE event_id=%s AND event_key=%s",
                (event_id, key),
            ).fetchone()
        ):
            # Recovery after the dry-run sink committed but the worker stopped before ACK.
            db.execute(
                "UPDATE outbox_messages SET state='DRY_RUN_ACCEPTED',lease_id=NULL,lease_until=NULL WHERE id=%s",
                (event_id,),
            )
            return None
        if attempts >= MAX_ATTEMPTS:
            db.execute(
                "INSERT INTO worker_dead_letters(event_id,reason) VALUES (%s,'RETRY_EXHAUSTED')",
                (event_id,),
            )
            db.execute(
                "UPDATE outbox_messages SET state='FAILED',lease_until=NULL,lease_id=NULL WHERE id=%s",
                (event_id,),
            )
            return None
        lease = uuid4()
        db.execute(
            """UPDATE outbox_messages SET state='PROCESSING',attempts=attempts+1,
                   lease_id=%s,lease_until=now()+interval '30 seconds' WHERE id=%s""",
            (lease, event_id),
        )
        return {
            "id": event_id,
            "lease": lease,
            "event_key": key,
            "kind": kind,
            "payload": payload,
        }


def finish(db, job, *, accepted: bool):
    if db.info.transaction_status != 0 or type(accepted) is not bool:
        raise ValueError("Expected an idle connection and explicit acceptance decision")
    with db.transaction():
        # Acknowledgement is not evidence of downstream delivery or settlement.
        result = db.execute(
            """UPDATE outbox_messages SET state=%s,lease_id=NULL,lease_until=NULL,
            next_attempt_at=now()+interval '1 second' * power(2,attempts)
            WHERE event_type<>'LOCAL_NOTIFICATION' AND id=%s AND lease_id=%s AND state='PROCESSING' AND lease_until>clock_timestamp()""",
            ("ACCEPTED" if accepted else "PENDING", job["id"], job["lease"]),
        )
        return result.rowcount == 1
