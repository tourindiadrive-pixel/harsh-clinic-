"""Use only the normalized local contract; no legacy credentials or external input."""

from uuid import uuid4

import psycopg
import pytest
from sqlalchemy import create_engine

from scripts.migrate_legacy import rollback
from scripts.rehearse_rollback import rehearse


def test_legacy_roundtrip(service):
    s = service
    resource = s.db.execute(
        """INSERT INTO practitioners(org_id,branch_id,display_label,category,resource_code)
    SELECT org_id,id,'Archive','LAB_RESOURCE','ARCHIVE-UNIT' FROM branches WHERE id=%s RETURNING id""",
        (s.b,),
    ).fetchone()[0]
    actor = s.db.execute(
        """INSERT INTO accounts(org_id,phone,full_name,verified_contact)
         SELECT org_id,'archive-user','Archive',true FROM branches WHERE id=%s RETURNING id""",
        (s.b,),
    ).fetchone()[0]
    s.db.execute(
        """INSERT INTO memberships(org_id,account_id,branch_id,role,scope_type)
        SELECT org_id,%s,id,'PATIENT','BRANCH' FROM branches WHERE id=%s""",
        (actor, s.b),
    )
    at = "2020-01-01T12:00:00Z"
    common = {"created_at": at}
    export = {
        "system": "PATHLAB",
        "patients": [
            dict(
                common,
                legacy_id="p1",
                account=str(actor),
                name="Archive",
                phone="Synthetic",
            )
        ],
        "orders": [
            dict(
                common,
                legacy_id="o1",
                patient="p1",
                branch="vaishali-nagar-centre",
                lab_resource=str(resource),
                number="ARCH-001",
                collected_at=at,
                amount=7000,
                paid=7000,
                payment_ref="LEGACY-TEST",
            )
        ],
        "reports": [
            dict(
                common,
                legacy_id="r1",
                order="o1",
                barcode="ARCH-TEST",
                private_key="archive/fixture.pdf",
                sha256="a" * 64,
            )
        ],
        "invoices": [
            dict(
                common,
                legacy_id="i1",
                order="o1",
                number="LEGACY-INV",
                total=7000,
                tax_snapshot={"tax": 0},
            )
        ],
    }

    clinic = {
        "system": "CLINIC",
        "patients": [dict(common, legacy_id="p1", name="Unlinked", phone="Synthetic")],
        "orders": [],
        "invoices": [],
        "reports": [],
    }

    def inspect(db):
        assert db.execute(
            "SELECT count(DISTINCT modern_uuid) FROM legacy_identity_mappings WHERE legacy_entity_type='patient' AND legacy_id='p1'"
        ).fetchone() == (2,)
        assert db.execute(
            "SELECT count(*) FROM patients WHERE primary_account_id=%s", (actor,)
        ).fetchone() == (1,)
        assert db.execute(
            "SELECT count(*) FROM legacy_identity_mappings WHERE legacy_system='PATHLAB'"
        ).fetchone() == (4,)
        result = db.execute("""SELECT d.id,p.primary_account_id,i.total_paise,r.local_digest,r.release_revision FROM diagnostic_orders d JOIN patients p ON p.id=d.patient_id
         JOIN laboratory_samples r ON r.diagnostic_order_id=d.id JOIN invoices i ON i.diagnostic_order_id=d.id WHERE d.order_number='ARCH-001'""").fetchone()
        assert result[1:] == (actor, 7000, "a" * 64, None)
        assert db.execute(
            "SELECT count(*) FROM pg_constraint WHERE contype='f' AND NOT convalidated"
        ).fetchone() == (0,)
        db.execute("SET LOCAL ROLE precure_api")
        for user, expected in [(s.other.account, 0), (actor, 1)]:
            db.execute(
                "SELECT set_config('request.jwt.claim.account_id',%s,true)",
                (str(user),),
            )
            assert db.execute(
                "SELECT count(id) FROM diagnostic_orders WHERE id=%s", (result[0],)
            ).fetchone() == (expected,)
        db.execute("RESET ROLE")

    engine = create_engine(
        "postgresql+psycopg://",
        creator=lambda: psycopg.connect(
            **s.db.info.get_parameters(), password=s.db.info.password
        ),
    )
    try:
        rehearse(engine, {uuid4(): export, uuid4(): clinic}, inspect)
        with (
            pytest.raises(RuntimeError, match="rollback refused"),
            engine.begin() as conn,
        ):
            db = conn.connection.driver_connection
            db.execute(
                "UPDATE patients SET full_name='Changed' WHERE primary_account_id=%s",
                (actor,),
            )
            rollback(db)
    finally:
        engine.dispose()
