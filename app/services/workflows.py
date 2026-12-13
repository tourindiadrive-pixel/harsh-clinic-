import re
from typing import Literal
from uuid import UUID, uuid4

from pydantic import Field, StrictBool, StrictInt, field_validator

from app.db.runtime import digest, require
from app.services.booking import Command, appointment


class Inquiry(Command):
    fullName: str = Field(min_length=2, max_length=128)
    phone: str = Field(max_length=24)
    branchId: str
    topic: Literal["APPOINTMENT", "DIAGNOSTIC_TEST", "GENERAL"]
    message: str = Field(min_length=8, max_length=1000)
    consentToContact: StrictBool

    @field_validator("phone")
    @classmethod
    def normalize(cls, value):
        digits = re.sub("[ -]", "", value).removeprefix("+91")
        if not re.fullmatch("[6-9][0-9]{9}", digits):
            raise ValueError("invalid mobile")
        return digits


def inquire(tx, request, body):
    branch = tx.branch(body.branchId)
    require(body.consentToContact, 422, "CONSENT_REQUIRED")

    def execute():
        bucket = tx.one("SELECT floor(extract(epoch from now())/600) AS window")[
            "window"
        ]
        quota = tx.one(
            """INSERT INTO inquiry_quota VALUES (%s,1) ON CONFLICT(bucket_id) DO UPDATE
                          SET attempts=inquiry_quota.attempts+1 RETURNING attempts""",
            (digest(f"{request.client.host}:{bucket}"),),
        )
        require(quota["attempts"] <= 5, 429, "RATE_LIMITED")
        receipt = uuid4()
        tx.db.execute(
            """INSERT INTO support_inquiries(id,branch_id,full_name,phone,topic,message,consent_to_contact)
                       VALUES (%s,%s,%s,%s,%s,%s,true)""",
            (receipt, branch, body.fullName, body.phone, body.topic, body.message),
        )
        tx.event("INQUIRY_RECEIVED", receipt)
        return {"receipt": str(receipt), "status": "RECEIVED"}, receipt

    return tx.mutate(request, "INQUIRY", branch, body.model_dump(), execute)


class Feedback(Command):
    appointmentId: UUID
    rating: StrictInt = Field(ge=1, le=5)
    comment: str = Field(min_length=5, max_length=1000)
    consentPublicReview: StrictBool


def review(tx, request, body):
    visit = appointment(tx, body.appointmentId)
    require(
        tx.one(
            "SELECT 1 FROM patients WHERE id=%s AND primary_account_id=%s",
            (visit["patient_id"], tx.actor),
        )
    )

    def execute():
        require(visit["status"] == "COMPLETED", 409, "VISIT_NOT_COMPLETED")
        review_id = uuid4()
        tx.db.execute(
            """INSERT INTO patient_reviews(id,appointment_id,patient_id,rating,comment,consent_public_review)
                       VALUES (%s,%s,%s,%s,%s,%s)""",
            (
                review_id,
                body.appointmentId,
                visit["patient_id"],
                body.rating,
                body.comment,
                body.consentPublicReview,
            ),
        )
        return {"status": "PENDING"}, review_id

    return tx.mutate(
        request, "FEEDBACK", visit["branch_id"], body.model_dump(mode="json"), execute
    )


class Transition(Command):
    version: StrictInt | None = Field(default=None, ge=1)
    fromState: Literal["WAITING", "CHECKED_IN", "CALLED", "IN_CONSULT"]
    toState: Literal["CHECKED_IN", "CALLED", "IN_CONSULT", "COMPLETED"]


def transition(tx, request, appointment_id, body, check_in=False, lane=None):
    rows = tx.db.execute(
        """SELECT q.id,q.branch_id,q.practitioner_id FROM queue_entries q JOIN branches b ON b.id=q.branch_id
                         WHERE q.appointment_id=%s AND b.org_id=%s AND q.business_date=(now() AT TIME ZONE 'Asia/Kolkata')::date""",
        (appointment_id, tx.org),
    ).fetchall()
    require(len(rows) == 1)
    q = rows[0]
    if lane:
        require(lane == (q["branch_id"], q["practitioner_id"]))
    allowed = {
        "WAITING": ("CHECKED_IN", "CALLED"),
        "CHECKED_IN": ("CALLED",),
        "CALLED": ("IN_CONSULT",),
        "IN_CONSULT": ("COMPLETED",),
    }
    require(
        body.toState in allowed[body.fromState]
        and (body.toState == "CHECKED_IN") == check_in,
        409,
        "INVALID_TRANSITION",
    )

    def execute():
        # One writer per practitioner/day, including legacy transition routes.
        params = (q["branch_id"], q["practitioner_id"])
        require(
            tx.one("SELECT public.lock_lane(%s,%s) AS ok", params)["ok"],
            409,
            "PRACTITIONER_UNAVAILABLE",
        )
        if body.toState == "CALLED":
            first = tx.one(
                """SELECT id,state FROM queue_entries WHERE branch_id=%s AND practitioner_id=%s
                AND business_date=(now() AT TIME ZONE 'Asia/Kolkata')::date AND state IN ('CALLED','IN_CONSULT','CHECKED_IN','WAITING')
                ORDER BY CASE state WHEN 'WAITING' THEN 2 WHEN 'CHECKED_IN' THEN 1 ELSE 0 END,queue_sequence LIMIT 1""",
                params,
            )
            require(first and first["id"] == q["id"], 409, "QUEUE_CHANGED")
        changed = tx.one(
            """UPDATE queue_entries SET state=%s,version=version+1,updated_at=now()
                          WHERE id=%s AND state=%s AND version=coalesce(%s,version) RETURNING version""",
            (body.toState, q["id"], body.fromState, body.version),
        )
        require(changed, 409, "CONFLICT_STALE_VERSION")
        tx.event("QUEUE_CHANGED", q["id"], changed["version"])
        return {"state": body.toState, "version": changed["version"]}, q["id"]

    return tx.mutate(
        request,
        "QUEUE",
        q["branch_id"],
        {**body.model_dump(), "id": str(appointment_id)},
        execute,
    )
