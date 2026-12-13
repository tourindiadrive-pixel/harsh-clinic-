"""Google OIDC authorization code exchange. No trust in client-supplied claims."""

import hashlib
import hmac
import os
from base64 import urlsafe_b64encode
from dataclasses import dataclass, field
from urllib.parse import urlencode, urlsplit

import httpx
import jwt


class IdentityRejected(Exception):
    pass


def challenge(verifier: str) -> str:
    return (
        urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
        .decode()
        .rstrip("=")
    )


def nonce(verifier: str) -> str:
    return hmac.digest(verifier.encode(), b"precure.google.nonce", "sha256").hex()


@dataclass(frozen=True)
class GoogleOIDC:
    client_id: str
    secret: str = field(repr=False)
    redirect_uri: str
    transport: httpx.BaseTransport | None = field(default=None, repr=False)

    @classmethod
    def configured(cls):
        if os.getenv("PRECURE_GOOGLE_OIDC") != "1":
            return None
        client = os.getenv("PRECURE_GOOGLE_CLIENT_ID", "").strip()
        secret = os.getenv("PRECURE_GOOGLE_CLIENT_SECRET", "").strip()
        uri = os.getenv("PRECURE_GOOGLE_REDIRECT_URI", "").strip()
        try:
            parsed = urlsplit(uri)
            if (
                not client
                or not secret
                or not parsed.hostname
                or parsed.scheme != "https"
                or parsed.username
                or parsed.password
                or parsed.query
                or parsed.fragment
                or parsed.path
                not in (
                    "/api/v1/auth/google/callback",
                    "/local-api/api/v1/auth/google/callback",
                )
            ):
                return None
        except ValueError:
            return None
        return cls(client, secret, uri)

    def authorization_url(self, state, verifier):
        return "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(
            {
                "client_id": self.client_id,
                "redirect_uri": self.redirect_uri,
                "response_type": "code",
                "scope": "openid",
                "state": state,
                "nonce": nonce(verifier),
                "code_challenge": challenge(verifier),
                "code_challenge_method": "S256",
            }
        )

    def subject(self, code, verifier):
        # Fixed endpoints only; do not follow redirects or accept a token-supplied key URL.
        with httpx.Client(
            transport=self.transport,
            timeout=httpx.Timeout(8, connect=3),
            trust_env=False,
            follow_redirects=False,
        ) as client:
            result = client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "grant_type": "authorization_code",
                    "code_verifier": verifier,
                    "client_id": self.client_id,
                    "client_secret": self.secret,
                    "redirect_uri": self.redirect_uri,
                },
            )
            if result.status_code in (400, 401):
                raise IdentityRejected()
            result.raise_for_status()
            try:
                token = result.json()["id_token"]
                header = jwt.get_unverified_header(token)
                if header["alg"] != "RS256" or not header.get("kid"):
                    raise IdentityRejected()
                keys = (
                    client.get("https://www.googleapis.com/oauth2/v3/certs")
                    .raise_for_status()
                    .json()["keys"]
                )
                matching = [
                    k
                    for k in keys
                    if k["kid"] == header["kid"]
                    and k.get("use") == "sig"
                    and k["kty"] == "RSA"
                    and k.get("alg") == "RS256"
                ]
                if len(matching) != 1:
                    raise IdentityRejected()
                claims = jwt.decode(
                    token,
                    jwt.PyJWK.from_dict(matching[0]).key,
                    algorithms=["RS256"],
                    audience=self.client_id,
                    issuer="https://accounts.google.com",
                    options={
                        "require": ["exp", "iat", "aud", "iss", "sub", "nonce"],
                        "strict_aud": True,
                    },
                )
                if (
                    claims.get("azp", self.client_id) != self.client_id
                    or not claims["sub"]
                    or not hmac.compare_digest(claims["nonce"], nonce(verifier))
                ):
                    raise IdentityRejected()
                return claims["sub"]
            except (jwt.PyJWTError, KeyError, ValueError, TypeError, AttributeError):
                raise IdentityRejected() from None
