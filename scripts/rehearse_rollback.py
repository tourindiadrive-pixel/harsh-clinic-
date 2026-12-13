"""Run via npm run test:rollback. Receives the disposable fixture engine only."""

from alembic.config import Config
from psycopg.types.json import Jsonb

from alembic import command
from scripts.migrate_legacy import fingerprint, lock, migrate


def verify(condition):
    if not condition:
        raise RuntimeError("Rollback rehearsal failed")


def rehearse(engine, batches, inspect):
    cfg = Config()
    cfg.set_main_option("script_location", "alembic")

    def snapshot(conn):
        db = conn.connection.driver_connection
        return fingerprint(db, lock(db))

    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        db = conn.connection.driver_connection
        lock(db)
        verify(not db.execute("SELECT 1 FROM legacy_stage").fetchone())
        command.downgrade(cfg, "s14_runtime")
        verify(
            not db.execute(
                "SELECT has_schema_privilege('precure_api','clinic_ops','USAGE')"
            ).fetchone()[0]
        )
        for batch, export in batches.items():
            db.execute(
                "INSERT INTO legacy_stage VALUES (%s,%s)", (batch, Jsonb(export))
            )
        original = snapshot(conn)
    forward = None
    for step in range(2):
        with engine.begin() as conn:
            cfg.attributes["connection"] = conn
            command.upgrade(cfg, "head")
            db = conn.connection.driver_connection
            verify(
                db.execute(
                    "SELECT has_schema_privilege('precure_api','clinic_ops','USAGE')"
                ).fetchone()[0]
            )
            verify(migrate(db) == 0)
            inspect(db)
            current = snapshot(conn)
            if step:
                verify(current == forward)
            else:
                forward = current
        if not step:
            with engine.begin() as conn:
                cfg.attributes["connection"] = conn
                command.downgrade(cfg, "s14_runtime")
                verify(original == snapshot(conn))
