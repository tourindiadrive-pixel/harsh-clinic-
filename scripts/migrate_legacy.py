"""Reviewed local interchange v1 only. Never guess an account link or import a public URL."""

import hashlib
from typing import Literal
from uuid import UUID, uuid5

from psycopg import sql
from psycopg.types.json import Jsonb
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictInt


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    legacy_id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    created_at: AwareDatetime


class Patient(Record):
    name: str = Field(min_length=1, max_length=128)
    phone: str = Field(min_length=1, max_length=32)
    account: UUID | None = None


class Order(Record):
    patient: str
    branch: str
    lab_resource: UUID
    number: str
    collected_at: AwareDatetime
    amount: StrictInt = Field(gt=0, le=9007199254740991)
    paid: StrictInt = Field(ge=0)
    payment_ref: str


class Report(Record):
    order: str
    barcode: str
    private_key: str = Field(pattern=r"^archive/[a-zA-Z0-9_-]{1,100}\.pdf$")
    sha256: str = Field(pattern="^[a-f0-9]{64}$")


class Invoice(Record):
    order: str
    number: str
    total: StrictInt = Field(gt=0)
    tax_snapshot: dict


class Export(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    system: Literal["PATHLAB", "CLINIC"]
    patients: list[Patient] = Field(min_length=1)
    orders: list[Order]
    reports: list[Report]
    invoices: list[Invoice]


TABLES = {
    "patient": "patients",
    "order": "diagnostic_orders",
    "report": "laboratory_samples",
    "invoice": "invoices",
}


def lock(db):
    if (
        db.info.host != "127.0.0.1"
        or db.info.dbname != "precure_local"
        or db.autocommit
    ):
        raise RuntimeError("Isolated transaction required")
    db.execute("SET LOCAL search_path=pg_catalog,public,pg_temp")
    db.execute("SET LOCAL TIME ZONE 'UTC'")
    db.execute("SET LOCAL lock_timeout='5s'")
    db.execute("SELECT pg_advisory_xact_lock(140014)")
    names = [
        row[0]
        for row in db.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename"
        )
    ]
    for table in names:
        db.execute(
            sql.SQL("LOCK TABLE {} IN SHARE ROW EXCLUSIVE MODE").format(
                sql.Identifier(table)
            )
        )
    return names


def fingerprint(db, names):
    # An offline rehearsal: fail closed even on unrelated writes rather than
    # allow a cascading FK to discard post-import data on downgrade.
    checksum = hashlib.sha256()
    for table in names:
        if table in ("alembic_version", "legacy_guard"):
            continue
        # S14 may already have stamped its guard before S15 expansion. Only
        # empty extension tables are neutral. Any later row changes the digest.
        if (
            table
            in {
                "otp_trials",
                "care_links",
                "cash_shifts",
                "credit_postings",
                "marketing_choices",
                "campaign_outbox",
                "employers",
                "sponsorships",
                "company_bills",
                "company_lines",
            }
            and not db.execute(
                sql.SQL("SELECT 1 FROM {} LIMIT 1").format(sql.Identifier(table))
            ).fetchone()
        ):
            continue
        checksum.update(table.encode())
        for row in db.execute(
            sql.SQL(
                "SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) FROM {} t ORDER BY 1"
            ).format(sql.Identifier(table))
        ):
            checksum.update(row[0])
    return checksum.hexdigest()


def load(db, batch, data):
    org = db.execute(
        "SELECT id FROM organizations WHERE org_key='org-precure-healthcare'"
    ).fetchone()[0]
    mapped = {}

    def map_id(kind, record):
        key = (kind, record.legacy_id)
        if key in mapped:
            raise ValueError("Duplicate legacy identity")
        uid = uuid5(org, f"{data.system}:{kind}:{record.legacy_id}")
        db.execute(
            "INSERT INTO legacy_identity_mappings(id,legacy_system,legacy_entity_type,legacy_id,modern_uuid) VALUES(%s,%s,%s,%s,%s)",
            (uuid5(batch, str(uid)), data.system, kind, record.legacy_id, uid),
        )
        mapped[key] = uid
        return uid

    for p in data.patients:
        if (
            p.account
            and not db.execute(
                """SELECT id FROM accounts a WHERE id=%s AND org_id=%s AND active AND verified_contact
                AND EXISTS (SELECT FROM memberships WHERE account_id=a.id AND org_id=a.org_id AND role='PATIENT' AND scope_type='BRANCH')
                AND NOT EXISTS (SELECT FROM patients WHERE primary_account_id=a.id)""",
                (p.account, org),
            ).fetchone()
        ):
            raise ValueError("Unapproved account mapping")
        key = map_id("patient", p)
        db.execute(
            "INSERT INTO patients(id,org_id,permanent_patient_code,primary_account_id,full_name,phone,created_at,updated_at) VALUES(%s,%s,%s,%s,%s,%s,%s,%s)",
            (
                key,
                org,
                "LEG-" + key.hex,
                p.account,
                p.name,
                p.phone,
                p.created_at,
                p.created_at,
            ),
        )
    sites = {}
    for o in data.orders:
        site = db.execute(
            """SELECT b.id FROM branches b JOIN practitioners p ON p.branch_id=b.id AND p.org_id=b.org_id
             WHERE b.public_slug=%s AND b.org_id=%s AND p.id=%s AND p.category='LAB_RESOURCE'""",
            (o.branch, org, o.lab_resource),
        ).fetchone()
        if not site or o.paid > o.amount:
            raise ValueError("Invalid site or balance")
        sites[o.legacy_id] = (site[0], o.amount)
        db.execute(
            """INSERT INTO diagnostic_orders(id,branch_id,patient_id,lab_resource_id,order_number,collection_window_at,status,payment_mode,payment_reference,amount_paise,paid_paise,created_at,updated_at)
          VALUES(%s,%s,%s,%s,%s,%s,'RELEASED','LEGACY_ARCHIVE',%s,%s,%s,%s,%s)""",
            (
                map_id("order", o),
                site[0],
                mapped["patient", o.patient],
                o.lab_resource,
                o.number,
                o.collected_at,
                o.payment_ref,
                o.amount,
                o.paid,
                o.created_at,
                o.created_at,
            ),
        )
    if sorted(r.order for r in data.reports) != sorted(sites):
        raise ValueError("Expected one archived report per released order")
    for r in data.reports:
        db.execute(
            """INSERT INTO laboratory_samples(id,diagnostic_order_id,barcode,stage,private_pdf_object_key,local_digest,created_at,updated_at)
          VALUES(%s,%s,%s,'RELEASED',%s,%s,%s,%s)""",
            (
                map_id("report", r),
                mapped["order", r.order],
                r.barcode,
                r.private_key,
                r.sha256,
                r.created_at,
                r.created_at,
            ),
        )
    if len({i.order for i in data.invoices}) != len(data.invoices):
        raise ValueError("Duplicate invoice source")
    for i in data.invoices:
        site, amount = sites[i.order]
        if amount != i.total:
            raise ValueError("Invoice mismatch")
        key = mapped["order", i.order]
        db.execute(
            """INSERT INTO invoices(id,branch_id,invoice_number,invoice_type,entity_id,diagnostic_order_id,total_paise,tax_snapshot_json,created_at)
          VALUES(%s,%s,%s,'DIAGNOSTIC_INVOICE',%s,%s,%s,%s,%s)""",
            (
                map_id("invoice", i),
                site,
                i.number,
                key,
                key,
                i.total,
                Jsonb(i.tax_snapshot),
                i.created_at,
            ),
        )
    return [(kind, str(uid)) for (kind, _), uid in mapped.items()]


def migrate(db):
    names = lock(db)
    before = fingerprint(db, names)
    guard = db.execute("SELECT after_hash FROM legacy_guard").fetchone()
    if guard:
        if before != guard[0]:
            raise RuntimeError("Source or target changed")
        return 0
    targets = []
    for batch, raw in db.execute(
        "SELECT batch,payload FROM legacy_stage ORDER BY batch"
    ):
        targets.extend(load(db, batch, Export.model_validate(raw)))
    if targets:
        db.execute(
            "INSERT INTO legacy_guard VALUES(true,%s,%s,%s)",
            (before, fingerprint(db, names), Jsonb(targets)),
        )
    return len(targets)


def rollback(db):
    names = lock(db)
    guard = db.execute(
        "SELECT before_hash,after_hash,targets FROM legacy_guard"
    ).fetchone()
    if not guard:
        return
    if fingerprint(db, names) != guard[1]:
        raise RuntimeError("Post-import changes; rollback refused")
    for kind, key in reversed(guard[2]):
        db.execute(
            sql.SQL("DELETE FROM {} WHERE id=%s").format(sql.Identifier(TABLES[kind])),
            (key,),
        )
        db.execute("DELETE FROM legacy_identity_mappings WHERE modern_uuid=%s", (key,))
    if fingerprint(db, names) != guard[0]:
        raise RuntimeError("Rollback verification failed")
