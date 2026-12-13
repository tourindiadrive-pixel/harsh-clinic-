"""Branch-local invalidations. Never send row data, identifiers or claims over SSE."""

import anyio
import psycopg
from fastapi import Request
from starlette.concurrency import run_in_threadpool
from starlette.responses import StreamingResponse

from app.db.runtime import Rejected, require, transaction


def scope(request, slug):
    with transaction(request, False) as tx:
        tx.authenticate(request, "inspect")
        site = tx.branch(slug)
        require(
            tx.one(
                "SELECT public.workspace_member(%s,ARRAY['STAFF','ADMIN']) AS ok",
                (site,),
            )["ok"]
        )
        return site, tx.actor


async def stream(slug: str, request: Request):
    cfg = request.app.state.config
    require(cfg.queue_stream, 503, "FEATURE_DISABLED_FAIL_CLOSED")
    identity = await run_in_threadpool(scope, request, slug)
    limiter = request.app.state.streams
    require(not limiter.locked(), 429, "STREAM_LIMIT")

    async def events():
        async with limiter:
            db = None
            try:
                db = await psycopg.AsyncConnection.connect(
                    host="127.0.0.1",
                    port=cfg.port,
                    user="precure_api",
                    dbname="precure_local",
                    password=cfg.password,
                    connect_timeout=3,
                    autocommit=True,
                )
                # Only a server-resolved UUID, not the request slug. LISTEN before
                # resync closes the gap between snapshot and subscription.
                await db.execute("LISTEN desk_" + identity[0].hex)
                yield "retry: 2000\nevent: resync\ndata: {}\n\n"
                while True:
                    changed = False
                    async for _ in db.notifies(timeout=12, stop_after=1):
                        changed = True
                    if await run_in_threadpool(scope, request, slug) != identity:
                        break
                    yield "event: queue\ndata: {}\n\n" if changed else ": keepalive\n\n"
            except (psycopg.Error, Rejected):
                return
            finally:
                if db:
                    with anyio.CancelScope(shield=True):
                        await db.close()

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store, no-transform"},
    )
