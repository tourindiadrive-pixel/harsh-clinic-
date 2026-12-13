"""Real loopback HTTP/PG; only Google's token and key endpoints are simulated."""

import json
import os
import secrets
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from app.db.runtime import digest
from app.services.identity import GoogleOIDC, IdentityRejected, challenge, nonce


@pytest.fixture(scope="module")
def signer():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture
def oidc(signer):
    key = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(signer.public_key()))
    key.update(use="sig", kid="local", alg="RS256")
    overrides = {}
    test_key = SimpleNamespace(signer=signer)
    subject = secrets.token_hex(16)

    def respond(req):
        if str(req.url) == "https://www.googleapis.com/oauth2/v3/certs":
            return httpx.Response(200, json={"keys": [key]})
        assert str(req.url) == "https://oauth2.googleapis.com/token"
        fields = parse_qs(req.content.decode())
        if fields["code"] != ["synthetic-authorization"]:
            return httpx.Response(400)
        stamp = int(time.time())
        claims = {
            "iss": "https://accounts.google.com",
            "aud": "test-client",
            "iat": stamp,
            "exp": stamp + 120,
            "sub": subject,
            "nonce": nonce(fields["code_verifier"][0]),
            **overrides,
        }
        token = jwt.encode(
            claims, test_key.signer, algorithm="RS256", headers={"kid": "local"}
        )
        return httpx.Response(200, json={"id_token": token})

    provider = GoogleOIDC(
        "test-client",
        secrets.token_hex(32),
        "https://clinic.invalid/api/v1/auth/google/callback",
        httpx.MockTransport(respond),
    )
    return SimpleNamespace(
        provider=provider, claims=overrides, subject=subject, key=test_key
    )


def test_no_live_identity_without_flag_and_https_callback(monkeypatch):
    for name in [
        "PRECURE_GOOGLE_OIDC",
        "PRECURE_GOOGLE_CLIENT_ID",
        "PRECURE_GOOGLE_CLIENT_SECRET",
        "PRECURE_GOOGLE_REDIRECT_URI",
    ]:
        monkeypatch.delenv(name, raising=False)
    assert GoogleOIDC.configured() is None
    monkeypatch.setenv("PRECURE_GOOGLE_OIDC", "1")
    assert GoogleOIDC.configured() is None
    monkeypatch.setenv("PRECURE_GOOGLE_CLIENT_ID", "test-client")
    monkeypatch.setenv("PRECURE_GOOGLE_CLIENT_SECRET", secrets.token_hex(32))
    monkeypatch.setenv(
        "PRECURE_GOOGLE_REDIRECT_URI",
        "http://clinic.invalid/api/v1/auth/google/callback",
    )
    assert GoogleOIDC.configured() is None
    monkeypatch.setenv(
        "PRECURE_GOOGLE_REDIRECT_URI",
        "https://clinic.invalid/api/v1/auth/google/callback",
    )
    assert GoogleOIDC.configured() is not None


@pytest.mark.parametrize(
    "claims",
    [
        {"iss": "https://issuer.invalid"},
        {"aud": "other"},
        {"exp": 1},
        {"nonce": "wrong"},
        {"azp": "other"},
    ],
)
def test_signed_id_token_requires_google_audience_freshness_and_nonce(oidc, claims):
    oidc.claims.update(claims)
    with pytest.raises(IdentityRejected):
        oidc.provider.subject("synthetic-authorization", secrets.token_urlsafe(32))


@pytest.fixture
def auth(service, oidc):
    s = service
    user = s.identity("auth-" + secrets.token_hex(6))
    s.db.execute(
        "UPDATE sessions SET revoked_at=now() WHERE account_id=%s", (user.account,)
    )
    s.db.execute(
        "INSERT INTO account_identities(account_id,provider,provider_subject) VALUES (%s,'google',%s)",
        (user.account, oidc.subject),
    )
    s.app.state.config = replace(s.config, google=oidc.provider)
    try:
        with httpx.Client(
            base_url=s.client.base_url, trust_env=False, follow_redirects=False
        ) as client:
            yield SimpleNamespace(user=user, db=s.db, client=client, oidc=oidc)
    finally:
        s.app.state.config = s.config


def post(auth, path, token=None, key=None):
    headers = {
        "Origin": str(auth.client.base_url).split("/api/")[0],
        "Idempotency-Key": key or str(uuid4()),
    }
    if token:
        headers["Cookie"] = "precure_session=" + token
    return auth.client.post("/auth/" + path, headers=headers, json={})


def start(auth):
    response = post(auth, "google/start")
    assert response.status_code == 200
    url = urlsplit(response.json()["authorizationUrl"])
    assert url.hostname == "accounts.google.com"
    params = parse_qs(url.query)
    verifier = response.cookies["__Host-precure-flow"]
    assert params["code_challenge_method"] == ["S256"] and params["code_challenge"] == [
        challenge(verifier)
    ]
    assert params["nonce"] == [nonce(verifier)]
    return params["state"][0], verifier


def callback(auth, flow, code="synthetic-authorization"):
    state, verifier = flow
    return auth.client.get(
        "/auth/google/callback",
        params={"code": code, "state": state},
        headers={"Cookie": "__Host-precure-flow=" + verifier},
    )


def login(auth):
    res = callback(auth, start(auth))
    assert res.status_code == 303 and res.headers["location"] == "/login"
    cookie = res.headers["set-cookie"].lower()
    assert "httponly" in cookie and "secure" in cookie and "samesite=strict" in cookie
    assert res.headers["cache-control"] == "no-store"
    return res.cookies["precure_session"]


def status(auth, token):
    return auth.client.get(
        "/auth/session", headers={"Cookie": "precure_session=" + token}
    )


def test_login_rotate_and_logout(auth):
    token = login(auth)
    res = status(auth, token)
    assert res.status_code == 200 and token not in res.text
    assert res.json()["memberships"] == [
        {"role": "PATIENT", "public_slug": "jhotwara-clinic"}
    ]
    assert auth.db.execute(
        "SELECT token_hash FROM sessions WHERE account_id=%s AND revoked_at IS NULL",
        (auth.user.account,),
    ).fetchone() == (digest(token),)
    key = str(uuid4())
    refresh = post(auth, "session/refresh", token, key)
    assert refresh.status_code == 200
    rotated = refresh.cookies["precure_session"]
    assert rotated != token and rotated not in refresh.text
    assert status(auth, token).status_code == 401
    assert post(auth, "session/refresh", rotated, key).status_code == 409
    assert status(auth, rotated).status_code == 200
    response = post(auth, "logout", rotated)
    assert response.status_code == 200 and "Max-Age=0" in response.headers["set-cookie"]
    assert status(auth, rotated).status_code == 401
    assert post(auth, "session/refresh", rotated).status_code == 401
    assert auth.db.execute(
        "SELECT action FROM audit_events WHERE actor_account_id=%s ORDER BY created_at",
        (auth.user.account,),
    ).fetchall() == [("SIGN_IN",), ("REFRESH",), ("REVOKE",)]


def test_callback_requires_fresh_one_use_browser_binding(auth):
    state, cookie = start(auth)
    assert callback(auth, (state, secrets.token_urlsafe(32))).status_code == 401
    assert callback(auth, (state, cookie)).status_code == 303
    assert callback(auth, (state, cookie)).status_code == 401
    flow = start(auth)
    auth.db.execute(
        "UPDATE oauth_flows SET expires_at=now()-interval '1 second' WHERE state_hash=%s",
        (digest("".join(flow)),),
    )
    assert callback(auth, flow).status_code == 401
    assert callback(auth, start(auth), "denied").status_code == 401
    auth.oidc.claims["sub"] = "unknown"
    assert callback(auth, start(auth)).status_code == 403
    assert auth.db.execute(
        "SELECT count(*) FROM sessions WHERE account_id=%s AND revoked_at IS NULL",
        (auth.user.account,),
    ).fetchone() == (1,)


def test_lifetime_cap_and_inactivity(auth):
    first, second, third = [login(auth) for _ in range(3)]
    assert [status(auth, t).status_code for t in [first, second, third]] == [
        401,
        200,
        200,
    ]
    auth.db.execute(
        "UPDATE sessions SET last_seen_at=now()-interval '30 days' WHERE token_hash=%s",
        (digest(second),),
    )
    auth.db.execute(
        "UPDATE sessions SET created_at=now()-interval '91 days' WHERE token_hash=%s",
        (digest(third),),
    )
    for token in (second, third):
        assert status(auth, token).status_code == 401
        assert post(auth, "session/refresh", token).status_code == 401


def test_mutations_require_origin_and_key(auth):
    token = login(auth)
    auth_headers = {"Cookie": "precure_session=" + token}
    for path in ["/auth/logout", "/auth/session/refresh", "/auth/google/start"]:
        assert auth.client.post(path, json={}, headers=auth_headers).status_code == 422
        assert (
            auth.client.post(
                path, json={}, headers={**auth_headers, "Idempotency-Key": str(uuid4())}
            ).status_code
            == 403
        )
    assert status(auth, token).status_code == 200
    assert status(auth, token + "; precure_session=" + token).status_code == 401
    auth.db.execute(
        "UPDATE accounts SET active=false WHERE id=%s", (auth.user.account,)
    )
    assert status(auth, token).status_code == 401
    assert callback(auth, start(auth)).status_code == 403


def test_otp_unconfigured(service):
    assert service.client.get("/auth/providers").json() == {
        "google": False,
        "otp": False,
    }
    for op in ("start", "verify"):
        assert service.client.post("/auth/otp/" + op, json={}).status_code == 503


def test_chromium_synthetic_sign_in(auth):
    env = {k: os.environ[k] for k in ("PATH", "HOME")}
    env.update(
        PRECURE_LOCAL_API="1",
        PRECURE_LOCAL_HTTP_PORT=str(auth.client.base_url.port),
        VITE_FASTAPI_BASE_URL="/local-api",
    )
    subprocess.run(
        ["node", "tests/backend/browser.mjs", "auth"],
        input="",
        text=True,
        check=True,
        env=env,
        timeout=65,
    )
    assert auth.db.execute(
        "SELECT action FROM audit_events WHERE actor_account_id=%s ORDER BY created_at",
        (auth.user.account,),
    ).fetchall() == [("SIGN_IN",), ("READ_VISITS",), ("REFRESH",), ("REVOKE",)]


def test_wrong_signing_key_cannot_issue_session(auth):
    auth.oidc.key.signer = rsa.generate_private_key(
        public_exponent=65537, key_size=2048
    )
    result = callback(auth, start(auth))
    assert result.status_code == 401 and "set-cookie" not in result.headers


def test_refresh_race_single_winner(auth):
    token = login(auth)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(
            pool.map(lambda _: post(auth, "session/refresh", token), range(2))
        )
    assert sorted(r.status_code for r in results) == [200, 401]
    assert status(auth, token).status_code == 401
    assert (
        status(
            auth,
            next(r.cookies["precure_session"] for r in results if r.status_code == 200),
        ).status_code
        == 200
    )


def test_inspection_does_not_keep_idle_sessions_alive(auth):
    token = login(auth)
    stamp = auth.db.execute(
        "UPDATE sessions SET last_seen_at=now()-interval '29 days' WHERE token_hash=%s RETURNING last_seen_at",
        (digest(token),),
    ).fetchone()
    assert status(auth, token).status_code == 200
    assert (
        auth.db.execute(
            "SELECT last_seen_at FROM sessions WHERE token_hash=%s", (digest(token),)
        ).fetchone()
        == stamp
    )
    auth.db.execute(
        "UPDATE memberships SET role='REMOVED' WHERE account_id=%s",
        (auth.user.account,),
    )
    assert status(auth, token).status_code == 401
    assert post(auth, "session/refresh", token).status_code == 401
    assert post(auth, "logout", token).status_code == 200


def test_api_cannot_read_raw_sessions_or_link_identities(auth):
    assert (
        auth.db.execute("""SELECT has_column_privilege('precure_api','sessions','token_hash','SELECT'),
        has_table_privilege('precure_api','sessions','INSERT'),has_table_privilege('precure_api','sessions','UPDATE'),
        has_table_privilege('precure_api','account_identities','INSERT'),
        has_function_privilege('precure_worker','public.issue_google_session(uuid,text,text)','EXECUTE')""").fetchone()
        == (False, False, False, False, False)
    )
