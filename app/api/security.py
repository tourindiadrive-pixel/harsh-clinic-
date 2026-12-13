"""Local factory guards. A configured environment is not a production approval."""

import os
from collections import OrderedDict
from time import monotonic


def validate_environment(*, enabled=False):
    modes = {
        os.environ[k].strip().lower()
        for k in (
            "PRECURE_ENV",
            "APP_ENV",
            "ENVIRONMENT",
            "PRECURE_APP_ENV",
            "VITE_APP_ENV",
        )
        if k in os.environ
    }
    if len(modes) > 1 or not modes.issubset(
        {"local", "development", "test", "staging", "production"}
    ):
        raise RuntimeError("INVALID_ENVIRONMENT")
    if enabled and "staging" in modes:
        # This loopback-only factory cannot establish deployment approval.
        raise RuntimeError("STAGING_REQUIRES_APPROVED_DEPLOYMENT")
    if "production" in modes:
        values = [
            os.getenv(k, "").strip()
            for k in (
                "PRECURE_DB_PASSWORD",
                "PRECURE_SESSION_SECRET",
                "PRECURE_REPORT_HMAC_KEY",
                "PRECURE_REPORT_ENCRYPTION_KEY",
            )
        ]
        if any(
            len(v) < 32
            or len(set(v)) < 16
            or any(bad in v.lower() for bad in ("example", "changeme", "placeholder"))
            for v in values
        ) or len(set(values)) != len(values):
            raise RuntimeError("MISSING_OR_WEAK_PRODUCTION_SECRETS")
        # This factory can only connect to precure_local. Never fall through.
        raise RuntimeError("PRODUCTION_REQUIRES_APPROVED_DEPLOYMENT")


class RateLimit:
    """Bounded token buckets per direct peer and cost class; one ASGI loop."""

    def __init__(self):
        self.entries = OrderedDict()

    def allow(self, peer, path, method):
        scope, capacity = (
            ("stream", 24)
            if path.endswith("/queue/stream")
            else ("auth", 60)
            if "/auth/" in path and method == "POST"
            else ("write", 300)
            if method == "POST"
            else ("read", 600)
        )
        now = monotonic()
        key = (peer, scope)
        tokens, last = self.entries.pop(key, (capacity, now))
        tokens = min(capacity, tokens + (now - last) * capacity / 60)
        allowed = tokens >= 1
        self.entries[key] = (tokens - int(allowed), now)
        if len(self.entries) > 4096:
            self.entries.popitem(last=False)
        return allowed
