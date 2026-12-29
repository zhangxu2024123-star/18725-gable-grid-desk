#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Run the black-box verifier over every Gable & Grid candidate and store raw logs.

Usage: python verifier/run_matrix.py [names...]
Writes reports/<name>.json and evidence/logs/<name>.log per candidate.
verify.py is the only scoring implementation; this script just drives it.
"""
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
REPORTS = os.path.join(ROOT, "reports")
LOGS = os.path.join(ROOT, "evidence", "logs")
os.makedirs(LOGS, exist_ok=True)

CANDIDATES = [
    ("initial", os.path.join(ROOT, "initial", "workspace"), "REJECTED"),
    ("reference", os.path.join(ROOT, "solution", "workspace"), "ACCEPTED"),
    ("alternative", os.path.join(ROOT, "variants", "alternative", "workspace"), "ACCEPTED"),
    ("neg_no_release_on_cancel", os.path.join(ROOT, "variants", "neg_no_release_on_cancel", "workspace"), "REJECTED"),
    ("neg_no_press_lock", os.path.join(ROOT, "variants", "neg_no_press_lock", "workspace"), "REJECTED"),
    ("neg_rush_on_subtotal", os.path.join(ROOT, "variants", "neg_rush_on_subtotal", "workspace"), "REJECTED"),
]


def main():
    wanted = set(sys.argv[1:])
    matrix = []
    for name, candidate, expected in CANDIDATES:
        if wanted and name not in wanted:
            continue
        rep = os.path.join(REPORTS, name + ".json")
        log = os.path.join(LOGS, name + ".log")
        t0 = time.time()
        p = subprocess.run([sys.executable, os.path.join(HERE, "verify.py"), "--candidate", candidate, "--report", rep, "--log", log, "--timeout", "180"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        out = p.stdout.decode("utf-8", "replace").strip()
        with open(os.path.join(LOGS, name + "_verifier_stdout.txt"), "w", encoding="utf-8") as f:
            f.write(out + "\n")
        try:
            with open(rep, encoding="utf-8") as f:
                r = json.load(f)
        except Exception as e:
            print(name, "NO REPORT", e, out[-400:])
            continue
        m = r.get("summary", {})
        row = {
            "name": name, "expected": expected, "verdict": r.get("verdict"),
            "passed": m.get("passed"), "total": m.get("total"), "failed": m.get("failed"), "not_run": m.get("not_run"),
            "by_group": m.get("by_group"), "seconds": m.get("seconds"),
            "report": "reports/%s.json" % name, "log": "evidence/logs/%s.log" % name,
            "failed_ids": [c["id"] for c in r.get("checks", []) if not c["passed"]],
        }
        matrix.append(row)
        print(name, r.get("verdict"), "%s/%s" % (m.get("passed"), m.get("total")), "expected", expected, "%.1fs" % (time.time() - t0), "fail:", ",".join(row["failed_ids"]), flush=True)
    old = {}
    mp = os.path.join(REPORTS, "matrix.json")
    if os.path.exists(mp):
        try:
            for row in json.load(open(mp, encoding="utf-8")).get("runs", []):
                old[row["name"]] = row
        except Exception:
            pass
    for row in matrix:
        old[row["name"]] = row
    ordered = [old[name] for name, _, _ in CANDIDATES if name in old]
    with open(mp, "w", encoding="utf-8") as f:
        json.dump({"schema": "gable-grid-matrix-v1", "order": 18725, "updated_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "runs": ordered}, f, ensure_ascii=False, indent=2)
    bad = [r["name"] for r in matrix if r["verdict"] != r["expected"]]
    print("MATRIX_MATCH" if not bad else "MATRIX_MISMATCH " + ",".join(bad))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())