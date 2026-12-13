"""Short-lived opaque queue passes and local print documents. No remote renderer."""

import base64
import hmac
import io
import secrets
import time
from decimal import Decimal
from uuid import UUID

import qrcode
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from app.db.runtime import require

# Single-process local service: a restart invalidates all paper passes.
_KEY = secrets.token_bytes(32)
_BOX = AESGCM(AESGCM.generate_key(bit_length=256))


def sign(site, data):
    return hmac.digest(_KEY, b"check-in-v1" + site.bytes + data, "sha256")


def issue(site, visit, actor):
    expiry = int(time.time()) + 300
    nonce = secrets.token_bytes(12)
    data = nonce + _BOX.encrypt(
        nonce, visit.bytes + actor.bytes + expiry.to_bytes(8, "big"), site.bytes
    )
    value = base64.urlsafe_b64encode(data + sign(site, data)).decode().rstrip("=")
    stream = io.BytesIO()
    qrcode.make(value).save(stream, format="PNG")
    return {
        "payload": value,
        "expires": expiry,
        "image": base64.b64encode(stream.getvalue()).decode(),
    }


def verify(site, value):
    require(len(value) == 134, 409, "INVALID_PASS")
    raw = base64.urlsafe_b64decode(value + "==")
    data = raw[:-32]
    require(
        base64.urlsafe_b64encode(raw).decode() == value + "=="
        and hmac.compare_digest(sign(site, data), raw[-32:]),
        409,
        "INVALID_PASS",
    )
    clear = _BOX.decrypt(data[:12], data[12:], site.bytes)
    require(int.from_bytes(clear[32:], "big") > time.time(), 409, "INVALID_PASS")
    return UUID(bytes=clear[:16]), UUID(bytes=clear[16:32])


def render(doc, kind):
    buf = io.BytesIO()
    pdf = canvas.Canvas(buf, pagesize=A4)
    pdf.setTitle(kind.title() + " " + doc["invoiceNumber"])
    pdf.setFillColorRGB(0.06, 0.21, 0.34)
    pdf.setFont("Helvetica-Bold", 22)
    pdf.drawString(48, 770, kind.upper() + "   /   LOCAL COPY")
    pdf.setFont("Helvetica", 10)
    for i, line in enumerate(
        [
            doc["invoiceNumber"],
            doc["issuedAt"],
            doc["invoiceType"],
            f"Branch: {doc['branchId']}",
            f"Source: {doc['sourceId']}",
        ]
    ):
        pdf.drawString(48, 730 - i * 18, line)
    rows = [
        ("Service", doc["line"]["title"][:55]),
        ("Quantity", "1"),
        ("Tax included", doc["line"]["taxPaise"]),
        ("Gross", doc["totalPaise"]),
    ]
    if kind == "receipt":
        rows.extend(
            [
                ("Cash", doc["tenders"]["cashPaise"]),
                ("UPI", doc["tenders"]["upiPaise"]),
                ("Advance applied", doc["tenders"]["advancePaise"]),
                ("Total received", doc["totalPaise"]),
            ]
        )
    for i, (label, val) in enumerate(rows):
        y = 600 - i * 38
        pdf.setStrokeColorRGB(0.8, 0.85, 0.87)
        pdf.line(48, y - 12, 547, y - 12)
        pdf.drawString(48, y, label)
        pdf.drawRightString(
            547, y, f"INR {Decimal(val) / 100:,.2f}" if isinstance(val, int) else val
        )
    pdf.drawString(
        48,
        165,
        "Original posting. Later credit notes are separate. Not a statutory tax document.",
    )
    pdf.save()
    return buf.getvalue()
