"""Reserve intent locally, call the sandbox outside SQL, then atomically apply evidence."""

import re
from hashlib import sha256

from psycopg.types.json import Jsonb

from app.db.runtime import require, transaction
from app.services import refunds
from app.services.booking import appointment
from app.services.cashfree import REFERENCE, exact_json, parse_event, verify_signature
from app.services.catalogue import WINDOW


def expected_paise(total, mode):
    require(
        0 < total <= 9007199254740991
        and mode in ("CASHFREE_ONLINE_30", "CASHFREE_ONLINE_100"),
        409,
        "PAYMENT_AMOUNT_MISMATCH",
    )
    return (total * 30 + 50) // 100 if mode == "CASHFREE_ONLINE_30" else total


def provider(request):
    client = request.app.state.config.cashfree
    require(client, 503, "FEATURE_DISABLED_FAIL_CLOSED")
    return client


def scoped_order(tx, ref):
    require(isinstance(ref, str) and re.fullmatch(REFERENCE, ref), 422, "INVALID_ORDER")
    rows = tx.db.execute(
        """SELECT id,amount_paise,payment_mode FROM appointments
          WHERE org_id=%s AND payment_reference=%s""",
        (tx.org, ref),
    ).fetchall()
    require(len(rows) == 1, 404, "NOT_FOUND")
    row = rows[0]
    visit = appointment(tx, row["id"])
    require(
        tx.one(
            """SELECT 1 FROM appointments a WHERE a.id=%s AND (a.patient_id IN (SELECT public.visible_patient_ids()) OR
     EXISTS(SELECT FROM slot_holds h WHERE h.id=a.hold_id AND h.actor_id=%s))""",
            (row["id"], tx.actor),
        ),
        404,
        "NOT_FOUND",
    )
    return visit, expected_paise(row["amount_paise"], row["payment_mode"])


def snapshot(tx, ref, client):
    """Read committed local state, not an earlier HTTP response or SDK result."""
    visit, expected = scoped_order(tx, ref)
    row = tx.one(
        """SELECT p.status,p.amount_paise,p.provider_name,p.merchant_hash,a.status AS booking
        FROM payment_attempts p JOIN appointments a ON a.id=p.entity_reference_id AND a.payment_reference=p.provider_ref
        WHERE p.provider_ref=%s AND a.id=%s""",
        (ref, visit["id"]),
    )
    result = {
        "paymentReference": ref,
        "status": "UNKNOWN",
        "bookingStatus": visit["status"],
    }
    if row:
        require(row["amount_paise"] == expected, 409, "PAYMENT_AMOUNT_MISMATCH")
        if row["provider_name"] == "CASHFREE_SANDBOX":
            require(
                not client or row["merchant_hash"] == client.merchant,
                409,
                "MERCHANT_MISMATCH",
            )
            result["environment"] = "sandbox"
        # A callback may have committed between the scoped read and this join.
        if row["booking"] != "PENDING_PAYMENT":
            result["bookingStatus"] = row["booking"]
        result["status"] = row["status"]
    return result


def apply(tx, client, event):
    require(not event.needs_lookup, 409, "CAPTURE_NOT_VERIFIED")
    outcome = tx.one(
        "SELECT public.apply_sandbox_payment(%s,%s,%s,%s,%s,%s) AS result",
        (tx.org, client.merchant, event.ref, event.paise, event.state, event.payment),
    )["result"]
    require(outcome != "UNKNOWN_ORDER", 404, "UNKNOWN_ORDER")
    require(
        outcome
        in (
            "ACTIVE",
            "FAILED",
            "ABANDONED",
            "SUCCESS",
            "EXPIRED",
            "TERMINATED",
            "REFUND_REQUIRED",
        ),
        409,
        outcome,
    )
    return outcome


def receive(request, client):
    raw = request.state.raw
    verify_signature(request.headers, raw, client.secret.encode())
    body = exact_json(raw)
    if isinstance(body, dict) and body.get("type") == "REFUND_STATUS_WEBHOOK":
        return refunds.receive(request, body)
    event = parse_event(body)
    # Identity comes from the signed fields, never an unsigned delivery header.
    identity = f"cf:{client.merchant}:{event.payment}:{event.state}"
    fingerprint = sha256(raw).hexdigest()
    if event.needs_lookup:
        # A committed duplicate still gets a 200 during a provider outage. The
        # insert below remains the atomic arbiter if another delivery races us.
        with transaction(request, False) as tx:
            prior = tx.one(
                "SELECT body_hash FROM webhook_inbox WHERE event_id=%s", (identity,)
            )
            if prior:
                require(prior["body_hash"] == fingerprint, 409, "EVENT_MISMATCH")
                return {"status": "RECEIVED"}
        proof = client.order(event.ref, event.paise)
        require(
            proof.state == "SUCCESS"
            and proof.payment == event.payment
            and proof.ref == event.ref
            and proof.paise == event.paise,
            409,
            "CAPTURE_NOT_VERIFIED",
        )
        event = proof
    with transaction(request, False) as tx:
        inserted = tx.one(
            """INSERT INTO webhook_inbox(provider,event_id,payload_json,body_hash,processed)
            VALUES ('CASHFREE_SANDBOX',%s,%s,%s,true) ON CONFLICT(event_id) DO NOTHING RETURNING event_id""",
            (identity, Jsonb({"status": event.state}), fingerprint),
        )
        if inserted:
            apply(tx, client, event)
        else:
            prior = tx.one(
                "SELECT body_hash FROM webhook_inbox WHERE event_id=%s", (identity,)
            )
            require(prior and prior["body_hash"] == fingerprint, 409, "EVENT_MISMATCH")
    return {"status": "RECEIVED"}


def prepare(request, client, ref, create):
    require(len(request.headers.getlist("idempotency-key")) == 1, 422, "INVALID_KEY")
    with transaction(request) as tx:
        visit, paise = scoped_order(tx, ref)
        require(paise >= 100, 422, "INVALID_ORDER")
        hold = tx.one(
            """SELECT h.hold_expires_at,h.service_id,h.price_paise,h.slot_id FROM appointments a JOIN slot_holds h ON h.id=a.hold_id
           WHERE a.id=%s AND h.patient_id=a.patient_id AND h.price_paise=a.amount_paise""",
            (visit["id"],),
        )
        require(hold, 403, "FORBIDDEN")
        if create:
            require(visit["status"] == "PENDING_PAYMENT", 409, "HOLD_UNAVAILABLE")
            require(
                tx.one(
                    "SELECT 1 FROM ("
                    + WINDOW
                    + """) available WHERE slot_id=%s
                    AND service_id=%s AND price_paise=%s AND remaining_capacity>=0""",
                    (
                        visit["branch_id"],
                        tx.org,
                        hold["slot_id"],
                        hold["service_id"],
                        hold["price_paise"],
                    ),
                ),
                409,
                "HOLD_UNAVAILABLE",
            )
        tx.db.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", ("cashfree:" + ref,)
        )

        def record():
            if create:
                tx.db.execute(
                    """INSERT INTO payment_attempts(entity_reference_id,provider_ref,provider_name,
                   merchant_hash,amount_paise,status) VALUES (%s,%s,'CASHFREE_SANDBOX',%s,%s,'INITIATING')
                   ON CONFLICT(provider_ref) DO NOTHING""",
                    (visit["id"], ref, client.merchant, paise),
                )
            return {"paymentReference": ref}, visit["id"]

        # Persist the idempotency binding and intent, never the checkout session.
        tx.mutate(
            request,
            "SANDBOX_ORDER" if create else "SANDBOX_SYNC",
            visit["branch_id"],
            {"ref": ref},
            record,
        )
        intent = tx.one(
            """SELECT id,amount_paise,status FROM payment_attempts WHERE provider_ref=%s
             AND entity_reference_id=%s AND merchant_hash=%s AND provider_name='CASHFREE_SANDBOX' """,
            (ref, visit["id"], client.merchant),
        )
        require(intent, 409, "ORDER_NOT_INITIALIZED")
        require(intent["amount_paise"] == paise, 409, "PAYMENT_AMOUNT_MISMATCH")
        if create:
            require(
                intent["status"] in ("INITIATING", "ACTIVE", "FAILED", "ABANDONED"),
                409,
                "ORDER_CLOSED",
            )
        return (
            paise,
            str(intent["id"]) if create and intent["status"] == "INITIATING" else None,
            hold["hold_expires_at"].isoformat(timespec="seconds"),
        )


def process(request, ref=None):
    client = provider(request)
    body = exact_json(request.state.raw)
    create = ref is None
    if create:
        require(
            isinstance(body, dict) and set(body) == {"paymentReference"},
            422,
            "INVALID_ORDER",
        )
        ref = body["paymentReference"]
    else:
        require(body == {}, 422, "INVALID_ORDER")
    require(isinstance(ref, str) and re.fullmatch(REFERENCE, ref), 422, "INVALID_ORDER")
    paise, key, expiry = prepare(request, client, ref, create)
    # If remote outcome is unknown, INITIATING survives. Retry uses the same
    # merchant reference and UUID even when a different HTTP key is supplied.
    evidence = client.order(ref, paise, key=key, expiry=expiry, checkout=create)
    with transaction(request, False) as tx:
        apply(tx, client, evidence)
    with transaction(request) as tx:
        result = snapshot(tx, ref, client)
        require(result.get("environment") == "sandbox", 409, "ORDER_NOT_INITIALIZED")
        if (
            evidence.session
            and result["status"] in ("ACTIVE", "FAILED", "ABANDONED")
            and result["bookingStatus"] == "PENDING_PAYMENT"
        ):
            result["paymentSessionId"] = evidence.session
        return result
