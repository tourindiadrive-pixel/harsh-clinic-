"""Cashfree PG sandbox contract. No production URL or automatic charge operation."""

import hmac
import json
import os
import re
import time
from base64 import b64encode
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
from uuid import UUID

import httpx

from app.db.runtime import Rejected, require

REFERENCE = r"PG[0-9]{6}_[A-F0-9]{12}"
EVENTS = {
    "PAYMENT_SUCCESS_WEBHOOK": ("SUCCESS", "SUCCESS"),
    "PAYMENT_FAILED_WEBHOOK": ("FAILED", "FAILED"),
    "PAYMENT_USER_DROPPED_WEBHOOK": ("USER_DROPPED", "ABANDONED"),
}


def verify_signature(headers, raw, key):
    stamp = headers.get("x-webhook-timestamp", "")
    require(
        len(headers.getlist("x-webhook-timestamp"))
        == len(headers.getlist("x-webhook-signature"))
        == 1
        and re.fullmatch("[0-9]{13}", stamp)
        and re.fullmatch(r"[A-Za-z0-9+/]{43}=", headers["x-webhook-signature"])
        and abs(time.time() * 1000 - int(stamp)) <= 300000,
        401,
        "INVALID_SIGNATURE",
    )
    expected = b64encode(hmac.digest(key, stamp.encode() + raw, "sha256"))
    require(
        hmac.compare_digest(expected, headers["x-webhook-signature"].encode()),
        401,
        "INVALID_SIGNATURE",
    )


def unique_fields(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Ambiguous JSON")
    return obj


def reject_constant(_):
    raise ValueError("Invalid JSON number")


def exact_json(raw, status=422):
    try:
        return json.loads(
            raw.decode("utf-8"),
            parse_float=Decimal,
            object_pairs_hook=unique_fields,
            parse_constant=reject_constant,
        )
    except (ValueError, RecursionError, ArithmeticError):
        raise Rejected(status, "INVALID_JSON") from None


def amount(value):
    # Only JSON numbers in INR with at most two decimal places, never a float.
    require(
        type(value) in (int, Decimal)
        and 0 < value <= Decimal("90071992547409.91")
        and Decimal(value).as_tuple().exponent >= -2,
        422,
        "INVALID_AMOUNT",
    )
    return int(Decimal(value) * 100)


def payment_id(value):
    require(
        type(value) in (int, str) and re.fullmatch("[0-9]{1,40}", str(value)),
        422,
        "INVALID_PAYMENT_ID",
    )
    return str(value)


def validate_payment(data, ref, paise):
    require(
        data.get("order_id", ref) == ref
        and data.get("payment_currency") == "INR"
        and data.get("order_currency", "INR") == "INR"
        and amount(data.get("payment_amount")) == paise,
        409,
        "PAYMENT_AMOUNT_MISMATCH",
    )
    if "order_amount" in data:
        require(amount(data["order_amount"]) == paise, 409, "PAYMENT_AMOUNT_MISMATCH")
    return payment_id(data.get("cf_payment_id"))


@dataclass(frozen=True)
class Evidence:
    ref: str
    paise: int
    state: str
    payment: str | None = None
    session: str | None = field(default=None, repr=False)
    needs_lookup: bool = False


def parse_event(body):
    require(
        isinstance(body, dict)
        and isinstance(body.get("type"), str)
        and body["type"] in EVENTS,
        422,
        "INVALID_EVENT",
    )
    data = body.get("data")
    require(
        isinstance(data, dict)
        and isinstance(data.get("order"), dict)
        and isinstance(data.get("payment"), dict),
        422,
        "INVALID_EVENT",
    )
    order, payment = data["order"], data["payment"]
    ref = order.get("order_id")
    expected, state = EVENTS[body["type"]]
    require(
        isinstance(ref, str)
        and re.fullmatch(REFERENCE, ref)
        and order.get("order_currency") == "INR"
        and payment.get("payment_status") == expected,
        422,
        "INVALID_EVENT",
    )
    # Some webhook versions omit capture information. Never infer capture
    # from an authorization; require a matching paid order in that case.
    if "is_captured" in payment:
        require(
            payment["is_captured"] is (state == "SUCCESS"),
            422,
            "CAPTURE_STATUS_CONFLICT",
        )
    paise = amount(order.get("order_amount"))
    return Evidence(
        ref,
        paise,
        state,
        validate_payment(payment, ref, paise),
        needs_lookup=state == "SUCCESS" and "is_captured" not in payment,
    )


@dataclass(frozen=True)
class Sandbox:
    client_id: str = field(repr=False)
    secret: str = field(repr=False)
    test_phone: str = field(repr=False)
    transport: httpx.BaseTransport | None = field(default=None, repr=False)

    @classmethod
    def configured(cls):
        if (
            os.getenv("PRECURE_CASHFREE_ENABLED") != "1"
            or os.getenv("CASHFREE_ENV") != "sandbox"
        ):
            return None
        client, secret, phone = (
            os.getenv("CASHFREE_SANDBOX_" + name, "")
            for name in ("CLIENT_ID", "CLIENT_SECRET", "TEST_PHONE")
        )
        if not (
            re.fullmatch("[A-Za-z0-9_-]{8,128}", client)
            and re.fullmatch("[!-~]{32,256}", secret)
            and re.fullmatch("[6-9][0-9]{9}", phone)
        ):
            return None
        return cls(client, secret, phone)

    @property
    def merchant(self):
        return sha256(self.client_id.encode()).hexdigest()

    def request(self, path, *, body=None, key=None):
        headers = {
            "x-api-version": "2026-01-01",
            "x-client-id": self.client_id,
            "x-client-secret": self.secret,
            "accept": "application/json",
        }
        if body is not None:
            try:
                valid_key = isinstance(key, str) and str(UUID(key)) == key
            except ValueError:
                valid_key = False
            require(valid_key, 422, "INVALID_KEY")
            headers.update(
                {"x-idempotency-key": key, "content-type": "application/json"}
            )
        try:
            with (
                httpx.Client(
                    transport=self.transport,
                    timeout=httpx.Timeout(8, connect=3),
                    trust_env=False,
                    follow_redirects=False,
                ) as http,
                http.stream(
                    "GET" if body is None else "POST",
                    "https://sandbox.cashfree.com/pg/orders" + path,
                    headers=headers,
                    content=body,
                ) as response,
            ):
                if response.status_code == 409 and body is not None:
                    # No second create on conflict. Resolve only the original
                    # server-generated reference, then validate its evidence.
                    command = json.loads(body)
                    lookup = (
                        path + "/" + command["refund_id"]
                        if path.endswith("/refunds")
                        else "/" + command["order_id"]
                    )
                else:
                    require(
                        response.status_code in (200, 201),
                        503,
                        "CASHFREE_UNAVAILABLE",
                    )
                    require(
                        response.headers.get("content-type", "")
                        .partition(";")[0]
                        .strip()
                        .lower()
                        == "application/json",
                        502,
                        "INVALID_PROVIDER_RESPONSE",
                    )
                    raw = bytearray()
                    for block in response.iter_bytes(chunk_size=16384):
                        require(
                            len(raw) + len(block) <= 524288,
                            502,
                            "INVALID_PROVIDER_RESPONSE",
                        )
                        raw.extend(block)
                    return exact_json(raw, 502)
            return self.request(lookup)
        except httpx.HTTPError:
            raise Rejected(503, "CASHFREE_UNAVAILABLE") from None

    def order(self, ref, paise, *, key=None, expiry=None, checkout=False):
        require(
            isinstance(ref, str)
            and re.fullmatch(REFERENCE, ref)
            and type(paise) is int
            and 100 <= paise <= 9007199254740991,
            422,
            "INVALID_ORDER",
        )
        if key is not None:
            try:
                deadline = datetime.fromisoformat(expiry)
            except (TypeError, ValueError):
                raise Rejected(422, "INVALID_EXPIRY") from None
            require(
                deadline.tzinfo is not None and deadline.timestamp() > time.time(),
                409,
                "HOLD_UNAVAILABLE",
            )
            require(isinstance(key, str), 422, "INVALID_KEY")
            # Serialize integer paise as an exact JSON decimal without binary floats.
            details = json.dumps(
                {
                    "order_id": ref,
                    "order_currency": "INR",
                    "customer_details": {
                        "customer_id": key.replace("-", ""),
                        "customer_phone": self.test_phone,
                    },
                    "order_expiry_time": expiry,
                }
            )
            body = (
                details[:-1] + f',"order_amount":{paise // 100}.{paise % 100:02d}' + "}"
            )
            order = self.request("", body=body, key=key)
        else:
            order = self.request("/" + ref)
        require(
            isinstance(order, dict) and order.get("order_id") == ref,
            502,
            "INVALID_PROVIDER_ORDER",
        )
        require(
            order.get("order_currency") == "INR"
            and amount(order.get("order_amount")) == paise,
            409,
            "PAYMENT_AMOUNT_MISMATCH",
        )
        state = order.get("order_status")
        if state == "PAID":
            rows = self.request("/" + ref + "/payments")
            require(
                isinstance(rows, list)
                and all(
                    isinstance(p, dict)
                    and p.get("order_id") == ref
                    and isinstance(p.get("payment_status"), str)
                    and (
                        p.get("payment_status") == "SUCCESS"
                        or p.get("is_captured", False) is False
                    )
                    for p in rows
                ),
                502,
                "INVALID_PROVIDER_PAYMENT",
            )
            captures = [p for p in rows if p.get("payment_status") == "SUCCESS"]
            require(
                len(captures) == 1
                and captures[0].get("is_captured") is True
                and captures[0].get("order_id") == ref,
                409,
                "CAPTURE_NOT_VERIFIED",
            )
            return Evidence(
                ref, paise, "SUCCESS", validate_payment(captures[0], ref, paise)
            )
        require(
            state in ("ACTIVE", "EXPIRED", "TERMINATED"), 502, "INVALID_ORDER_STATUS"
        )
        session = None
        if state == "ACTIVE" and checkout:
            session = order.get("payment_session_id")
            require(
                isinstance(session, str) and re.fullmatch("[!-~]{8,2048}", session),
                502,
                "INVALID_PAYMENT_SESSION",
            )
        return Evidence(ref, paise, state, session=session)
