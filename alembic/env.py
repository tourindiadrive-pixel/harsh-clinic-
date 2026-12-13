"""Use the caller's migration connection. Never read the API role or a default DSN."""

from alembic import context

context.configure(connection=context.config.attributes["connection"])
with context.begin_transaction():
    context.run_migrations()
