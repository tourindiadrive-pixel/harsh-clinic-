"""Internal synthetic host boundary. No transport, general tool executor or token issuer."""

import hmac
import json
import re
import time
from datetime import date as Day
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.db.runtime import Rejected, digest, require, transaction
from app.services import booking, catalogue
from app.services.cashfree import exact_json

READ = "check_availability"
BOOK = "book_appointment"


class Empty(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Lookup(Empty):
    branch_id: Literal["jhotwara-clinic", "vaishali-nagar-centre"]
    date: str = Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
    service_id: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
    practitioner_id: str = Field(
        default="", pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$"
    )


class Intent(Empty):
    hold_id: str = Field(
        pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
    )
    patient_id: str = Field(
        pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
    )
    idempotency_key: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$")


class Approved(Intent):
    confirmation_token: str = Field(pattern=r"^[0-9]{13}\.[0-9a-f]{64}$")


def host(request):
    cfg = request.app.state.config
    keys = (cfg.agent_host_key, cfg.agent_confirmation_key)
    require(
        cfg.agent_mode == "local-test"
        and cfg.agent_tools
        and set(cfg.agent_tools) <= {READ, BOOK}
        and all(isinstance(k, bytes) and len(k) == 32 for k in keys)
        and keys[0] != keys[1],
        503,
        "FEATURE_DISABLED_FAIL_CLOSED",
    )
    supplied = request.headers.getlist("x-agent-host")
    require(
        len(supplied) == 1
        and hmac.compare_digest(supplied[0].encode(), keys[0].hex().encode())
    )
    return cfg


def identity(tx, cfg):
    branches = tx.patient_branches()
    require(branches)
    patient = tx.patient("fam-self", tx.branch(branches[0]))
    return {
        "orgId": "org-precure-healthcare",
        "accountId": str(tx.actor),
        "role": "PATIENT",
        "branches": branches,
        "managedPatients": [str(patient)],
        "permissions": cfg.agent_tools,
    }


def lookup(tx, actor, args):
    require(args.branch_id in actor["branches"])
    try:
        day = Day.fromisoformat(args.date)
    except ValueError:
        raise Rejected(422, "INVALID_DATE") from None
    slots = catalogue.availability(
        tx,
        args.branch_id,
        args.service_id,
        day=day,
        practitioner=args.practitioner_id or None,
    )
    return {
        "slots": [
            {
                k: row[k]
                for k in (
                    "slot_id",
                    "start_at",
                    "end_at",
                    "remaining_capacity",
                    "version",
                )
            }
            for row in slots
        ]
    }


def resolve(tx, actor, args):
    require(args.patient_id in actor["managedPatients"])
    row = booking.held_selection(tx, UUID(args.hold_id), UUID(args.patient_id))
    require(row["branch_id"] in actor["branches"])
    # This limited approval is only for an unpaid request, never a charge or recall opt-in.
    command = booking.Booking(
        patientId=args.patient_id,
        holdId=args.hold_id,
        serviceId=row["service_code"],
        practitionerId=row["resource_code"],
        slotStartIso=row["start_at"].isoformat(),
        durationMinutes=30,
        paymentMode="CASHFREE_ONLINE_100",
        rebookingAfter30DaysConsent=False,
    )
    target = {
        "authorized": True,
        "branchId": row["branch_id"],
        "patientId": args.patient_id,
        "amountPaise": row["price_paise"],
        "version": row["version"],
        "selection": command.model_dump_json(),
    }
    return target, command


def verify(key, actor, args, target):
    # Wire contract with mcpConfirmation.ts. Never persist the signature or transcript.
    expiry, mac = args.confirmation_token.split(".")
    action = json.dumps(
        {
            "toolName": BOOK,
            "arguments": args.model_dump(exclude={"confirmation_token"}),
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    data = json.dumps(
        [
            "precure:mcp:v1",
            actor["orgId"],
            actor["accountId"],
            actor["role"],
            action,
            target["branchId"],
            target["patientId"],
            target["amountPaise"],
            target["version"],
            int(expiry),
            target["selection"],
        ],
        separators=(",", ":"),
    )
    require(
        0 < int(expiry) - time.time_ns() // 1000000 <= 120000
        and hmac.compare_digest(mac, hmac.digest(key, data.encode(), "sha256").hex()),
        403,
        "INVALID_CONFIRMATION",
    )
    return digest(json.dumps([action, target], separators=(",", ":")))


def dispatch(request, name, *, tool=False):
    cfg = host(request)
    if tool:
        require(name in cfg.agent_tools)
    if name == "resolve":
        require(BOOK in cfg.agent_tools)
    schema = {"session": Empty, "resolve": Intent, READ: Lookup, BOOK: Approved}[name]
    try:
        args = schema.model_validate(exact_json(request.state.raw))
    except ValidationError:
        raise Rejected(422, "INVALID_TOOL_ARGUMENTS") from None
    with transaction(request) as tx:
        actor = identity(tx, cfg)
        if name == "session":
            return actor
        if name == READ:
            return lookup(tx, actor, args)
        target, command = resolve(tx, actor, args)
        if name == "resolve":
            return target
        require(
            request.headers.getlist("idempotency-key") == [args.idempotency_key],
            422,
            "INVALID_KEY",
        )
        fingerprint = verify(cfg.agent_confirmation_key, actor, args, target)
        require(
            request.headers.getlist("x-agent-body-hash") == [fingerprint],
            409,
            "IDEMPOTENCY_BODY_MISMATCH",
        )
        correlation = request.headers.getlist("x-agent-correlation")
        require(
            len(correlation) == 1
            and re.fullmatch(
                r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}",
                correlation[0],
            ),
            422,
            "INVALID_CORRELATION",
        )
        tx.agent_correlation = correlation[0]
        booking.reserve(tx, request, target["branchId"], command)
        # Roll back even after a wait on an idempotency lock if approval or access changed.
        current = identity(tx, cfg)
        fresh, _ = resolve(tx, current, args)
        verify(cfg.agent_confirmation_key, current, args, fresh)
        return {"accepted": True}
