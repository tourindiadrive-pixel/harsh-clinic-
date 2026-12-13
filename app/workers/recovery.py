"""One restart-safe decision per transaction. Never contacts a payment provider."""

import os


def tick(db):
    if os.getenv("PRECURE_LOCAL_REFUNDS") != "1":
        raise RuntimeError("Recovery disabled")
    if db.info.transaction_status != 0:
        raise RuntimeError("Worker requires an idle connection")
    with db.transaction():
        if not db.execute(
            "SELECT current_user='precure_worker' AND current_database()='precure_local'"
        ).fetchone()[0]:
            raise RuntimeError("Dedicated local worker required")
        return db.execute("SELECT public.recovery_tick()").fetchone()[0]
