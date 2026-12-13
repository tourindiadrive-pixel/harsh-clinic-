"""Reversible offline import for the local v1 interchange, never a live cutover."""

from alembic import op
from scripts.migrate_legacy import migrate, rollback

revision = "s14_legacy"
down_revision = "s14_runtime"


def upgrade():
    op.execute("""CREATE TABLE legacy_guard(singleton boolean PRIMARY KEY CHECK(singleton), before_hash text NOT NULL, after_hash text NOT NULL,targets jsonb NOT NULL);
    ALTER TABLE legacy_guard ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON legacy_guard FROM PUBLIC;""")
    migrate(op.get_bind().connection.driver_connection)


def downgrade():
    rollback(op.get_bind().connection.driver_connection)
    op.execute("DROP TABLE legacy_guard")
