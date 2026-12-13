"""Private encrypted replicas, separate encryption and signing keys; no public ACLs."""

import hashlib
import hmac
import os
import re
import secrets
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol
from uuid import UUID

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import Request, Response
from psycopg.errors import UniqueViolation

from app.db.runtime import Rejected, digest, require, transaction


class Objects(Protocol):
    """Adapters must create immutable private objects and bound reads."""

    def put(self, key: str, value: bytes) -> None: ...
    def get(self, key: str) -> bytes: ...


class BucketClient(Protocol):
    def put_object(self, **kwargs): ...
    def get_object(self, **kwargs): ...


class PrivateBucket:
    """S3/MinIO-compatible contract. No SDK, endpoints or keys configured by this app."""

    def __init__(self, client: BucketClient, bucket: str):
        self.client = client
        self.bucket = bucket

    def put(self, key, value):
        self.client.put_object(
            Bucket=self.bucket,
            Key=key,
            Body=value,
            IfNoneMatch="*",
            ContentType="application/octet-stream",
        )

    def get(self, key):
        body = self.client.get_object(Bucket=self.bucket, Key=key)["Body"]
        try:
            return body.read(10_000_029)
        finally:
            body.close()


class LocalObjects:
    def __init__(self, root: Path):
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        if root.is_symlink() or not root.is_dir() or root.stat().st_mode & 0o077:
            raise ValueError("Private directory required")
        self.root = root

    def path(self, key):
        if not re.fullmatch("[a-f0-9]{64}", key):
            raise ValueError("Invalid key")
        return self.root / key

    def put(self, key, value):
        path = self.path(key)
        tmp = self.root / secrets.token_hex(24)
        with tmp.open("xb") as file:
            try:
                file.write(value)
                file.flush()
                os.fsync(file.fileno())
                os.link(tmp, path)
            finally:
                tmp.unlink()

    def get(self, key):
        with os.fdopen(
            os.open(self.path(key), os.O_RDONLY | os.O_NOFOLLOW), "rb"
        ) as file:
            return file.read(10_000_029)


class Vault:
    def __init__(self, objects: Objects, encryption: bytes, signing: bytes):
        if encryption == signing or any(
            len(k) != 32 or len(set(k)) < 16 for k in (encryption, signing)
        ):
            raise ValueError("Independent random 256-bit keys required")
        self.objects = objects
        self.cipher = AESGCM(encryption)
        self.signing = signing

    def put(self, report: UUID, revision: UUID, pdf: bytes):
        if not pdf.startswith(b"%PDF-") or len(pdf) > 10_000_000:
            raise ValueError("Invalid document")
        aad = report.bytes + revision.bytes
        nonce = os.urandom(12)
        self.objects.put(
            hashlib.sha256(aad).hexdigest(),
            nonce + self.cipher.encrypt(nonce, pdf, aad),
        )

    def read(self, report, revision):
        aad = report.bytes + revision.bytes
        data = self.objects.get(hashlib.sha256(aad).hexdigest())
        return self.cipher.decrypt(data[:12], data[12:], aad)

    def sign(self, report, revision, actor, stamp):
        return hmac.digest(
            self.signing,
            report.bytes + revision.bytes + actor.bytes + stamp.encode(),
            "sha256",
        ).hex()


def access(tx, report):
    row = tx.one("SELECT * FROM public.report_scope(%s,%s)", (tx.org, report))
    require(row, 404, "NOT_FOUND")
    return row


def vault(request):
    cfg = request.app.state.config
    require(
        cfg.clinical_enabled
        and cfg.report_sandbox
        and isinstance(cfg.report_store, Vault),
        503,
        "PRIVATE_STORAGE_DISABLED",
    )
    return cfg.report_store


def audit(tx, site, report, action):
    tx.db.execute(
        """INSERT INTO audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id)
    VALUES(%s,%s,%s,%s,'SAMPLE',%s)""",
        (tx.org, site, tx.actor, action, report),
    )


def issue(request, report):
    store = vault(request)
    with transaction(request) as tx:
        row = access(tx, report)
        expiry = int(time.time()) + 90
        stamp = f"{expiry}.{secrets.token_hex(24)}"
        mac = store.sign(report, row["revision"], tx.actor, stamp)
        audit(tx, row["site"], report, "PRIVATE_REPORT_GRANT")
    return {
        "signed_url": f"/api/v1/reports/{report}/private/{stamp}.{mac}",
        "expires_at": datetime.fromtimestamp(expiry, UTC),
    }


def redeem(request: Request, report_id: UUID, token: str):
    store = vault(request)
    require(
        re.fullmatch(r"[0-9]{10}\.[0-9a-f]{48}\.[0-9a-f]{64}", token), 404, "NOT_FOUND"
    )
    stamp, mac = token.rsplit(".", 1)
    expiry = int(stamp[:10])
    with transaction(request) as tx:
        row = access(tx, report_id)
        actor = tx.actor
        require(
            time.time() < expiry <= time.time() + 90
            and hmac.compare_digest(
                mac, store.sign(report_id, row["revision"], actor, stamp)
            ),
            404,
            "NOT_FOUND",
        )
    try:
        pdf = store.read(report_id, row["revision"])
    except Exception:  # noqa: BLE001 - no object names or adapter messages
        raise Rejected(503, "PRIVATE_STORAGE_UNAVAILABLE") from None
    require(
        hashlib.sha256(pdf).hexdigest() == row["checksum"],
        503,
        "PRIVATE_STORAGE_UNAVAILABLE",
    )
    try:
        with transaction(request) as tx:
            require(
                tx.actor == actor and access(tx, report_id) == row, 404, "NOT_FOUND"
            )
            tx.db.execute(
                "INSERT INTO report_redemptions(nonce_hash,sample) VALUES(%s,%s)",
                (digest(token), report_id),
            )
            require(time.time() < expiry, 404, "NOT_FOUND")
            audit(tx, row["site"], report_id, "PRIVATE_REPORT_READ")
    except UniqueViolation:
        raise Rejected(404, "NOT_FOUND") from None
    return Response(
        pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="report.pdf"'},
    )


def configured():
    if os.getenv("PRECURE_REPORT_STORE", "disabled") == "disabled":
        return None
    if (
        os.environ["PRECURE_REPORT_STORE"] != "local-encrypted"
        or os.getenv("PRECURE_LOCAL_CLINICAL") != "1"
    ):
        raise RuntimeError("REPORT_STORE_DISABLED")
    root = Path(os.environ.get("PRECURE_REPORT_DIRECTORY", ""))
    if not root.is_absolute() or root.resolve().is_relative_to(Path.cwd().resolve()):
        raise RuntimeError("Private directory outside application required")
    keys = []
    for name in ("PRECURE_REPORT_ENCRYPTION_KEY", "PRECURE_REPORT_HMAC_KEY"):
        value = os.getenv(name, "")
        if not re.fullmatch("[A-Fa-f0-9]{64}", value):
            raise RuntimeError("REPORT_KEYS_REQUIRED")
        keys.append(bytes.fromhex(value))
    return Vault(LocalObjects(root), *keys)
