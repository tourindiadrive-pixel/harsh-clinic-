"""Fixed local workload. No staging URL, secrets or external provider options."""

import json
from concurrent.futures import ThreadPoolExecutor
from math import ceil
from pathlib import Path
from time import perf_counter
from uuid import uuid4

import pytest


@pytest.mark.parametrize(
    "path,status",
    [("/branches", 200), ("/missing", 404), ("/appointments/" + str(uuid4()), 401)],
)
def test_release_api_headers(service, path, status):
    response = service.client.get(path)
    assert response.status_code == status
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["x-request-id"]


def test_release_mapping_fixture(service):
    # Synthetic link, not an imported patient or proof of legacy compatibility.
    db = service.db
    db.execute(
        "INSERT INTO legacy_identity_mappings(legacy_system,legacy_entity_type,legacy_id,modern_uuid) VALUES ('SYNTHETIC','patient','fixture-1',%s)",
        (service.user.patient,),
    )
    assert db.execute(
        "SELECT count(*) FROM legacy_identity_mappings l JOIN patients p ON p.id=l.modern_uuid WHERE l.legacy_system='SYNTHETIC'"
    ).fetchone() == (1,)


def profile(send, items):
    def timed(item):
        start = perf_counter()
        send(item)
        return (perf_counter() - start) * 1000

    start = perf_counter()
    with ThreadPoolExecutor(max_workers=4) as pool:
        times = sorted(pool.map(timed, items))
    elapsed = perf_counter() - start
    return {
        "requests": len(times),
        "workers": 4,
        "errors": 0,
        "rps": round(len(times) / elapsed, 2),
        **{
            f"p{q}Ms": round(times[ceil(q * len(times) / 100) - 1], 2)
            for q in (50, 95, 99)
        },
    }


def test_release_loopback_workload(service):
    s = service
    assert s.client.base_url.host == "127.0.0.1"
    slots = [s.slot(14500 + i) for i in range(16)]
    actors = [s.identity(uuid4().hex[:15]) for _ in slots]

    def read(i):
        response = s.client.get(
            "/branches/jhotwara-clinic/" + ("catalogue" if i % 2 else "availability")
        )
        assert response.status_code == 200 and response.json()
        assert any(row["service_code"] == "SRV-DIET-01" for row in response.json())

    def hold(i):
        response = s.client.post(
            "/booking-holds",
            json=slots[i],
            headers={
                "cookie": "precure_session=" + actors[i].token,
                "idempotency-key": str(uuid4()),
            },
        )
        assert response.status_code == 200 and response.json()["hold_id"]
        assert response.json()["price_snapshot"]["price_paise"] == 10000

    report = {
        "scope": "loopback-only",
        "peakLoad": "NOT_VERIFIED",
        "reads": profile(read, range(40)),
        "holds": profile(hold, range(16)),
    }
    assert s.db.execute(
        "SELECT count(*) FROM slot_holds WHERE actor_id=ANY(%s)",
        ([a.account for a in actors],),
    ).fetchone() == (16,)
    Path("test-results/load.json").write_text(json.dumps(report, indent=2) + "\n")


@pytest.mark.parametrize(
    "defect", ["revision", "gate", "skipped", "empty", "partial", "failed"]
)
def test_release_reject_incomplete_evidence(defect):
    from xml.etree.ElementTree import fromstring

    from evidence import validate

    node = {
        "sha": "local",
        "notVerified": {"LOAD": "pending"},
        "cases": [{"actual": "PASS", "file": "tests/unit/example.test.ts"}],
        "automated": 1,
        "counts": {"TOTAL": 2, "PASS": 1, "SKIPPED": 0, "FAIL": 0, "NOT VERIFIED": 1},
    }
    xml = fromstring(
        '<testsuites><testsuite tests="1" errors="0" skipped="0" failures="0"><testcase classname="example"/></testsuite></testsuites>'
    )
    if defect == "revision":
        node["sha"] = "previous"
    if defect == "gate":
        node["notVerified"] = {}
    if defect == "skipped":
        xml[0].set("skipped", "1")
    if defect == "empty":
        node["cases"] = []
    if defect == "failed":
        node["cases"][0]["actual"] = "FAIL"
    reason = {
        "revision": "Revision",
        "gate": "gate list",
        "skipped": "backend tests",
        "empty": "Node tests",
        "failed": "Node tests",
        "partial": "Incomplete Node inventory",
    }[defect]
    with pytest.raises(ValueError, match=reason):
        validate(node, xml, "local", {"LOAD": "pending"})


def test_s17_gate_inventory():
    from evidence import check_gate_inventory

    gates = json.loads(Path("tests/not-verified.json").read_text())
    check_gate_inventory(gates)
    for key in gates:
        incomplete = gates.copy()
        del incomplete[key]
        with pytest.raises(ValueError, match="inventory"):
            check_gate_inventory(incomplete)
