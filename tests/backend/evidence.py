"""Produce a fresh local regression record, never a release authorization."""

import hashlib
import json
import os
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

OUT = Path("test-results")
FILES = (
    "backend.xml",
    "results.json",
    "load.json",
    "restore.json",
    "npm.cdx.json",
    "python-packages.json",
)


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def check_gate_inventory(gates):
    # Changing the release boundary requires an explicit, reviewed code change.
    expected = {
        "CATALOGUE",
        "T02",
        "T03",
        "T05",
        "T07",
        "T09",
        "T10",
        "T11",
        "T13",
        "T14",
        "T16",
        "T18",
        "T20",
        "BILLING",
        "QR",
        "LOAD",
        "RELEASE",
        "SSE",
    }
    require(
        isinstance(gates, dict) and set(gates) == expected,
        "Unexpected release gate inventory",
    )


def validate(node, xml, revision, gates):
    require(
        node["sha"] == revision and node["notVerified"] == gates,
        "Revision or gate list mismatch",
    )
    require(
        isinstance(gates, dict)
        and all(isinstance(v, str) and v.strip() for v in gates.values()),
        "Invalid gate list",
    )
    cases = node["cases"]
    require(
        cases and all(c["actual"] == "PASS" for c in cases),
        "Missing, skipped or failed Node tests",
    )
    require(
        node["automated"] == len(cases)
        and node["counts"]
        == {
            "PASS": len(cases),
            "FAIL": 0,
            "SKIPPED": 0,
            "NOT VERIFIED": len(gates),
            "TOTAL": len(cases) + len(gates),
        },
        "Node counts mismatch",
    )
    require(len(xml) == 1 and xml[0].tag == "testsuite", "Unexpected JUnit suite")
    suite = xml[0]
    tests = suite.findall("testcase")
    require(
        tests
        and len(tests) == int(suite.attrib["tests"])
        and all(suite.attrib[k] == "0" for k in ("errors", "failures", "skipped"))
        and not any(
            t.findall("failure") or t.findall("error") or t.findall("skipped")
            for t in tests
        ),
        "Missing, skipped or failed backend tests",
    )
    require(
        {p.as_posix() for p in Path("tests").glob("*/*.test.ts")}
        == {c["file"] for c in cases},
        "Incomplete Node inventory",
    )
    require(
        {p.stem for p in Path("tests/backend").glob("test_*.py")}
        == {t.attrib["classname"].split(".")[-1] for t in tests},
        "Incomplete backend inventory",
    )
    return len(cases), len(tests)


def capture(*args):
    return subprocess.check_output(args, text=True).strip()


def main():
    OUT.mkdir(exist_ok=True)
    summary = OUT / "local-evidence.json"
    summary.unlink(missing_ok=True)
    require(
        not os.getenv("PYTEST_ADDOPTS"), "Remove pytest filters before verification"
    )
    for name in FILES:
        (OUT / name).unlink(missing_ok=True)
    revision = capture("git", "rev-parse", "HEAD")
    for cmd in [
        ["npm", "run", "lint"],
        ["npm", "run", "build"],
        [".venv/bin/ruff", "check", "app", "alembic", "scripts", "tests/backend"],
        [sys.executable, "-m", "pip", "check"],
        ["git", "diff", "--check"],
    ]:
        subprocess.run(cmd, check=True)
    bom = json.loads(
        capture("npm", "sbom", "--package-lock-only", "--sbom-format=cyclonedx")
    )
    packages = json.loads(
        capture(
            sys.executable,
            "-m",
            "pip",
            "list",
            "--format=json",
            "--disable-pip-version-check",
        )
    )
    require(
        bom["bomFormat"] == "CycloneDX" and bom["components"] and packages,
        "Missing inventory",
    )
    (OUT / "npm.cdx.json").write_text(json.dumps(bom) + "\n")
    (OUT / "python-packages.json").write_text(
        json.dumps([{k: p[k] for k in ("name", "version")} for p in packages]) + "\n"
    )
    subprocess.run(["npm", "run", "test:backend", "--", "--restore"], check=True)
    subprocess.run(["npm", "test"], check=True)
    node = json.loads((OUT / "results.json").read_text())
    gates = json.loads(Path("tests/not-verified.json").read_text())
    check_gate_inventory(gates)
    n, b = validate(node, ET.parse(OUT / "backend.xml").getroot(), revision, gates)
    load = json.loads((OUT / "load.json").read_text())
    restore = json.loads((OUT / "restore.json").read_text())
    require(
        load["scope"] == "loopback-only"
        and load["peakLoad"] == "NOT_VERIFIED"
        and all(
            load[k]["requests"] == v and load[k]["errors"] == 0
            for k, v in [("reads", 40), ("holds", 16)]
        ),
        "Incomplete local workload",
    )
    require(
        restore["scope"] == "synthetic-cold-copy"
        and restore["status"] == "PASS"
        and restore["migration"] == "s15_business"
        and restore["validated"]
        and restore["triggers"]
        and restore["mapped"]
        and restore["legacyRestore"] == "NOT_VERIFIED",
        "Missing local restore",
    )
    record = {
        "scope": "synthetic-only",
        "release": "BLOCKED",
        "timestamp": node["timestamp"],
        "sha": revision,
        "dirty": node["dirty"],
        "node": n,
        "backend": b,
        "counts": {
            "PASS": n + b,
            "FAIL": 0,
            "SKIPPED": 0,
            "NOT_VERIFIED": len(gates),
            "TOTAL": n + b + len(gates),
        },
        "open": sorted(gates),
        "npmComponents": len(bom["components"]),
        "pythonPackages": len(packages),
        "sha256": {
            name: hashlib.sha256((OUT / name).read_bytes()).hexdigest()
            for name in FILES
        },
    }
    summary.write_text(json.dumps(record, indent=2) + "\n")
    print("Local checks only:", record["counts"], "Release BLOCKED")


if __name__ == "__main__":
    main()
