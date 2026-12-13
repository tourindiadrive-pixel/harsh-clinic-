import os
import secrets
import socket
import threading
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import httpx
import psycopg
import pytest
import uvicorn
from alembic.config import Config
from psycopg import sql
from sqlalchemy import create_engine

from alembic import command
from app.api.main import create_app
from app.db.runtime import LocalConfig, digest


@pytest.fixture(scope="session")
def db():
    opts = {
        "host": "127.0.0.1",
        "user": "postgres",
        "port": int(os.environ["TEST_PG_PORT"]),
        "password": os.environ["TEST_PG_PASSWORD"],
    }
    with psycopg.connect(**opts, dbname="postgres", autocommit=True) as admin:
        admin.execute(
            "CREATE DATABASE precure_local TEMPLATE template0 ENCODING 'UTF8'"
        )
    opts["dbname"] = "precure_local"
    password = secrets.token_urlsafe(32)
    with psycopg.connect(**opts, autocommit=True) as owner:
        owner.execute("CREATE ROLE precure_worker NOLOGIN")
        owner.execute(
            sql.SQL("CREATE ROLE precure_api LOGIN PASSWORD {}").format(
                sql.Literal(password)
            )
        )
        for name in ["migration", "auth_rls", "relations"]:
            owner.execute(Path(f"docs/database_{name}_v1.1.sql").read_text())
        engine = create_engine(
            "postgresql+psycopg://", creator=lambda: psycopg.connect(**opts)
        )
        cfg = Config()
        cfg.set_main_option("script_location", "alembic")
        with engine.begin() as conn:
            cfg.attributes["connection"] = conn
            command.upgrade(cfg, "head")
            command.upgrade(cfg, "head")
        engine.dispose()
        yield owner, LocalConfig(opts["port"], password, True, secrets.token_bytes(32))


@pytest.fixture(scope="session")
def service(db):
    owner, config = db

    def insert(query, *params):
        return owner.execute(
            "INSERT INTO " + query + " RETURNING id", params
        ).fetchone()[0]

    org = insert(
        "organizations(org_key,legal_display_name) VALUES ('org-precure-healthcare','Synthetic')"
    )

    def branch(slug):
        return insert(
            "branches(org_id,branch_code,public_slug,name,locality,full_address,public_details_verified) VALUES (%s,%s,%s,'Synthetic',%s,'Test',true)",
            org,
            slug,
            slug,
            "Branch A" if slug == "jhotwara-clinic" else "Branch B",
        )

    a, b = branch("jhotwara-clinic"), branch("vaishali-nagar-centre")

    def identity(name, role="PATIENT", site=a):
        account = insert(
            "accounts(org_id,phone,full_name,verified_contact) VALUES (%s,%s,%s,true)",
            org,
            name,
            name,
        )
        token = secrets.token_urlsafe(32)
        insert("sessions(account_id,token_hash) VALUES (%s,%s)", account, digest(token))
        insert(
            "memberships(org_id,account_id,branch_id,role,scope_type) VALUES (%s,%s,%s,%s,'BRANCH')",
            org,
            account,
            site,
            role,
        )
        patient = insert(
            "patients(org_id,permanent_patient_code,primary_account_id,full_name,phone) VALUES (%s,%s,%s,'Test','Synthetic')",
            org,
            name,
            account,
        )
        return SimpleNamespace(token=token, patient=patient, account=account)

    user = identity("self")
    other = identity("other")
    old = identity("old")
    owner.execute(
        "UPDATE sessions SET last_seen_at=now()-interval '31 days' WHERE account_id=%s",
        (old.account,),
    )
    practitioner = insert(
        """practitioners(org_id,branch_id,display_label,category,credentials_verified,resource_code)
                          VALUES (%s,%s,'Synthetic','DIETITIAN',true,'fixture-resource-42')""",
        org,
        a,
    )
    for code, published in [("SRV-DIET-01", True), ("HIDDEN", False)]:
        item = insert(
            "services(org_id,service_code,title,stream,price_paise,glucose_protocol) VALUES (%s,%s,'Reviewed consultation','DIET_NUTRITION',10000,'NOT_APPLICABLE')",
            org,
            code,
        )
        owner.execute(
            "INSERT INTO branch_services(branch_id,service_id,published,price_confirmed,approved_price_paise,availability_confirmed) VALUES (%s,%s,%s,true,10000,true)",
            (a, item, published),
        )
        owner.execute(
            "INSERT INTO resource_services VALUES (%s,%s)", (practitioner, item)
        )

    def slot(day):
        start = (datetime.now(UTC) + timedelta(days=day)).replace(
            hour=4, minute=0, second=0, microsecond=0
        )
        insert(
            "slots(branch_id,practitioner_id,start_at,end_at) VALUES (%s,%s,%s,%s)",
            a,
            practitioner,
            start,
            start + timedelta(minutes=30),
        )
        return {
            "branchId": "jhotwara-clinic",
            "patientId": "fam-self",
            "serviceId": "SRV-DIET-01",
            "practitionerId": "fixture-resource-42",
            "slotStartIso": start.isoformat(),
        }

    def visit(status):
        return insert(
            """appointments(org_id,branch_id,patient_id,practitioner_id,booking_code,slot_start_at,status,
                      payment_mode,payment_reference,amount_paise,advance_paid_paise)
                      VALUES (%s,%s,%s,%s,%s,now(),%s,'ONLINE',%s,10000,3000)""",
            org,
            a,
            user.patient,
            practitioner,
            status,
            status,
            status,
        )

    done = visit("COMPLETED")
    waiting = visit("CONFIRMED")
    insert(
        "queue_entries(branch_id,appointment_id,practitioner_id,business_date,queue_sequence,token_number) VALUES (%s,%s,%s,(now() AT TIME ZONE 'Asia/Kolkata')::date,1,'T-01')",
        a,
        waiting,
        practitioner,
    )
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    url = f"http://127.0.0.1:{sock.getsockname()[1]}/api/v1"
    app = create_app(config)
    server = uvicorn.Server(
        uvicorn.Config(app, access_log=False, log_level="error", proxy_headers=False)
    )
    thread = threading.Thread(
        target=server.run, kwargs={"sockets": [sock]}, daemon=True
    )
    thread.start()
    try:
        deadline = time.monotonic() + 10
        while not server.started:
            assert thread.is_alive() and time.monotonic() < deadline
            time.sleep(0.01)
        # Retire idle HTTP connections well before Uvicorn’s five-second cutoff.
        # Never replay a lost response, especially for settlement tests.
        with httpx.Client(
            base_url=url,
            trust_env=False,
            timeout=12,
            limits=httpx.Limits(keepalive_expiry=1),
        ) as client:
            yield SimpleNamespace(
                db=owner,
                config=config,
                client=client,
                app=app,
                user=user,
                other=other,
                old=old,
                desk=identity("desk", "STAFF"),
                away=identity("away", "STAFF", b),
                a=a,
                b=b,
                practitioner=practitioner,
                slot=slot,
                done=str(done),
                waiting=str(waiting),
                identity=identity,
            )
    finally:
        server.should_exit = True
        thread.join(10)
        sock.close()


@pytest.fixture(autouse=True)
def isolate_peer_budget(request):
    # All synthetic users share one loopback peer and a session-wide ASGI app.
    # Keep production capacities, but start each independent case with fresh state.
    if "service" in request.fixturenames:
        from app.api.security import RateLimit

        request.getfixturevalue("service").app.state.rate_limit = RateLimit()
