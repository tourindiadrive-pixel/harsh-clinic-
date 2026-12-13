import secrets
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    field_validator,
)

from app.db.runtime import require
from app.services.catalogue import WINDOW


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Selection(Command):
    patientId: UUID | Literal["fam-self"]
    serviceId: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    practitionerId: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    slotStartIso: AwareDatetime

    @field_validator("slotStartIso", mode="before")
    @classmethod
    def iso_required(cls, value):
        if not isinstance(value, str) or "T" not in value:
            raise ValueError("Expected ISO timestamp")
        return value


class Hold(Selection):
    branchId: str


class Booking(Selection):
    holdId: UUID
    durationMinutes: StrictInt = Field(ge=30, le=30)
    paymentMode: Literal["CASHFREE_ONLINE_30", "CASHFREE_ONLINE_100"]
    rebookingAfter30DaysConsent: StrictBool


def reserve(tx, request, branch_slug, command):
    branch = tx.branch(branch_slug)
    patient = tx.patient(command.patientId, branch)
    payload = command.model_dump(mode="json")
    is_hold = isinstance(command, Hold)

    def execute():
        params = (
            branch,
            tx.org,
            command.serviceId,
            command.practitionerId,
            command.slotStartIso,
        )
        query = (
            WINDOW + " AND s.service_code=%s AND p.resource_code=%s AND w.start_at=%s"
        )
        # READ COMMITTED: take the slot lock first, then count holds in a fresh snapshot.
        require(tx.one(query + " FOR UPDATE OF w", params), 409, "SLOT_UNAVAILABLE")
        slot = tx.one(query, params)
        require(slot, 409, "SLOT_UNAVAILABLE")
        if is_hold:
            require(
                not tx.one(
                    """SELECT 1 FROM appointments WHERE patient_id=%s AND practitioner_id=%s
                    AND slot_start_at=%s AND status NOT IN ('CANCELLED','NO_SHOW','PENDING_PAYMENT')""",
                    (patient, slot["practitioner_id"], slot["start_at"]),
                ),
                409,
                "EXISTING_APPOINTMENT",
            )
            require(slot["remaining_capacity"] > 0, 409, "CONFLICT_CAPACITY_EXHAUSTED")
            require(
                not tx.one(
                    "SELECT 1 WHERE public.has_active_hold(%s,%s)",
                    (slot["slot_id"], patient),
                ),
                409,
                "EXISTING_HOLD",
            )
            row = tx.one(
                """INSERT INTO slot_holds(slot_id,patient_id,service_id,actor_id,price_paise,hold_expires_at)
                        VALUES (%s,%s,%s,%s,%s,least(%s,clock_timestamp()+interval '5 minutes'))
                        RETURNING id,hold_expires_at""",
                (
                    slot["slot_id"],
                    patient,
                    slot["service_id"],
                    tx.actor,
                    slot["price_paise"],
                    slot["start_at"],
                ),
            )
            tx.db.execute(
                "UPDATE slots SET version=version+1 WHERE id=%s", (slot["slot_id"],)
            )
            return {
                "hold_id": str(row["id"]),
                "expires_at": row["hold_expires_at"].isoformat(),
                "price_snapshot": {
                    "price_paise": slot["price_paise"],
                    "currency": "INR",
                    "tax_approved": False,
                },
            }, row["id"]

        held = tx.one(
            """SELECT id,hold_expires_at FROM slot_holds WHERE id=%s AND patient_id=%s AND slot_id=%s
                     AND service_id=%s AND price_paise=%s AND status='ACTIVE' AND hold_expires_at>clock_timestamp()""",
            (
                command.holdId,
                patient,
                slot["slot_id"],
                slot["service_id"],
                slot["price_paise"],
            ),
        )
        require(held and slot["remaining_capacity"] >= 0, 409, "HOLD_UNAVAILABLE")
        require(
            not tx.one(
                """SELECT 1 FROM appointments WHERE patient_id=%s AND status='COMPLETED'
                          HAVING max(slot_start_at)<=now()-interval '30 days'""",
                (patient,),
            ),
            409,
            "CLINICIAN_REVIEW_REQUIRED",
        )
        now = tx.one("SELECT clock_timestamp() AS t")["t"].astimezone(
            ZoneInfo("Asia/Kolkata")
        )
        ref = f"PG{now:%y%m%d}_{secrets.token_hex(6).upper()}"
        appointment = uuid4()
        tx.db.execute(
            """INSERT INTO appointments(id,org_id,branch_id,patient_id,practitioner_id,booking_code,
                      slot_start_at,status,payment_mode,payment_reference,amount_paise,advance_paid_paise,
                      hold_id,rebooking_consent) VALUES (%s,%s,%s,%s,%s,%s,%s,'PENDING_PAYMENT',%s,%s,%s,0,%s,%s)""",
            (
                appointment,
                tx.org,
                branch,
                patient,
                slot["practitioner_id"],
                str(appointment),
                slot["start_at"],
                command.paymentMode,
                ref,
                slot["price_paise"],
                command.holdId,
                command.rebookingAfter30DaysConsent,
            ),
        )
        # No charging, payment success, queue assignment or permanent capacity debit.
        tx.event("BOOKING_REQUESTED", appointment)
        return {
            "appointmentId": str(appointment),
            "paymentReference": ref,
            "status": "PENDING_PAYMENT",
            "expires_at": held["hold_expires_at"].isoformat(),
        }, appointment

    return tx.mutate(
        request, "HOLD" if is_hold else "BOOKING", branch, payload, execute
    )


def appointment(tx, appointment_id):
    row = tx.one(
        """SELECT a.id,a.branch_id,a.patient_id,a.slot_start_at,
                 CASE WHEN a.status='PENDING_PAYMENT' AND (h.hold_expires_at IS NULL OR
                    h.hold_expires_at<=clock_timestamp() OR h.status<>'ACTIVE') THEN 'EXPIRED' ELSE a.status END status
                 FROM appointments a JOIN branches b ON a.branch_id=b.id AND b.active AND b.org_id=a.org_id
                 LEFT JOIN slot_holds h ON h.id=a.hold_id WHERE a.id=%s AND a.org_id=%s""",
        (appointment_id, tx.org),
    )
    require(row, 404, "NOT_FOUND")
    tx.patient(row["patient_id"], row["branch_id"])
    return row


def held_selection(tx, hold_id, patient):
    """Resolve the caller's hold from the shared catalogue, never a submitted quote."""
    held = tx.one(
        """SELECT w.branch_id,w.id AS slot_id,h.service_id,h.price_paise
        FROM slot_holds h JOIN slots w ON w.id=h.slot_id JOIN branches b ON b.id=w.branch_id
        WHERE h.id=%s AND h.actor_id=%s AND h.patient_id=%s AND b.org_id=%s AND b.active
        AND h.status='ACTIVE' AND h.hold_expires_at>clock_timestamp()""",
        (hold_id, tx.actor, patient, tx.org),
    )
    require(held)
    tx.patient(patient, held["branch_id"])
    slot = tx.one(
        WINDOW + " AND w.id=%s AND s.id=%s AND s.price_paise=%s",
        (
            held["branch_id"],
            tx.org,
            held["slot_id"],
            held["service_id"],
            held["price_paise"],
        ),
    )
    require(slot and slot["remaining_capacity"] >= 0, 409, "HOLD_UNAVAILABLE")
    return slot
