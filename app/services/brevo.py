"""Local contracts only. No recipient address, credential, URL or network transport."""

from dataclasses import dataclass
from enum import Enum
from typing import Protocol
from uuid import UUID


class Result(Enum):
    SIMULATED = "DRY_RUN_ACCEPTED"
    TRANSIENT = "RETRY"
    SUPPRESSED = "SUPPRESSED"
    PERMANENT = "PERMANENT_REJECTION"


@dataclass(frozen=True)
class TemplateRequest:
    event_id: UUID
    event_key: str
    template: str
    revision: UUID


class Brevo(Protocol):
    def email(self, message: TemplateRequest) -> Result: ...
    def whatsapp(self, message: TemplateRequest) -> Result: ...
    def sms(self, message: TemplateRequest) -> Result: ...


class DryRun:
    """An idempotent PG sink, independent of worker ACK. Never claims delivery."""

    def __init__(self, db, lease):
        self.lease = lease
        self.db = db

    def _record(self, message: TemplateRequest) -> Result:
        with self.db.transaction():
            recorded = self.db.execute(
                "SELECT public.simulate_notification(%s,%s,%s)",
                (message.event_id, self.lease, message.event_key),
            ).fetchone()[0]
        return Result.SIMULATED if recorded else Result.SUPPRESSED

    email = _record
    whatsapp = _record
    sms = _record
