#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Independent black-box verifier for Gable & Grid production scheduling (order 18725).

Usage (Windows, offline, Node >= 22):
    python verifier/verify.py --candidate solution/workspace --report reports/reference.json
    python verifier/verify.py --candidate initial/workspace --report reports/initial.json

Steps:
  1. copy candidate to a scratch dir (candidate is never modified),
  2. drop the candidate's own test/ directory,
  3. inject this verifier's hidden suite test/gg_production_eval_test.cjs,
  4. run `node --test --test-reporter=tap test/gg_production_eval_test.cjs`,
  5. parse the TAP output and write a JSON report.

The hidden suite talks only to the public API documented in TASK.md
(src/core/index.cjs createDesk, src/server/server.cjs startServer, HTTP).
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SCHEMA = "gable-grid-verifier-v1"
ORDER = 18725

EXPECTED_TESTS = [
    ("P01", "pricing", 1, "tier selection and base + unit arithmetic"),
    ("P02", "pricing", 1, "bookmark volume discount 5% from 1000 copies"),
    ("P03", "pricing", 1, "discount applies to bookmark only"),
    ("P04", "pricing", 1, "rush window classification"),
    ("P05", "pricing", 1, "rush fee 35% half-up and flat late fee"),
    ("P06", "pricing", 1, "deposit 50% above $500 else 10%"),
    ("P07", "pricing", 1, "quote validation and no mutation"),
    ("S10", "stock", 1, "setStock validation, availability and history"),
    ("S11", "stock", 1, "batch creation reserves sheets"),
    ("S12", "stock", 1, "insufficient stock rejects cleanly"),
    ("S13", "stock", 1, "holds released on cancel/delete, kept on complete"),
    ("S14", "stock", 1, "negative availability blocks reservations"),
    ("B20", "batch", 1, "createBatch full record"),
    ("B21", "batch", 1, "enqueueKey idempotent replay / conflict"),
    ("B22", "batch", 1, "enqueueKey and appointment validation"),
    ("B23", "batch", 1, "updateBatch re-balances hold and is atomic"),
    ("B24", "batch", 1, "update/delete only for queued known batches"),
    ("B25", "batch", 1, "persistence across restart and defensive copies"),
    ("M30", "press", 1, "legal press transitions"),
    ("M31", "press", 1, "illegal transitions refused"),
    ("M32", "press", 1, "single press occupancy"),
    ("M33", "press", 1, "work time excludes paused gaps"),
    ("M34", "press", 1, "cancel reason validation and revision log"),
    ("U40", "undo", 1, "undo createBatch restores hold and number"),
    ("U41", "undo", 1, "undo updateBatch restores previous request"),
    ("U42", "undo", 1, "undo deleteBatch restores batch and hold"),
    ("U43", "undo", 1, "undo pause/complete/cancel; start refused"),
    ("U44", "undo", 1, "undo one level; resume can be undone"),
    ("L50", "legacy", 1, "legacy ledger behaviour preserved"),
    ("H60", "http", 1, "HTTP production routes end to end"),
    ("H61", "http", 1, "HTTP error mapping 400/404/409"),
    ("H62", "http", 1, "legacy HTTP routes unchanged"),
]
GROUPS = ["pricing", "stock", "batch", "press", "undo", "legacy", "http"]

TAP_LINE = re.compile(r"^(ok|not ok)\s+\d+\s+-\s+(.+)$")


def which_node():
    exe = shutil.which("node")
    if exe:
        return exe
    sys.exit("FATAL: node (>= 22) not found on PATH")


def free_gb(path):
    try:
        return shutil.disk_usage(path).free / (1024.0 ** 3)
    except OSError:
        return -1.0


def choose_scratch(explicit, candidate):
    cands = [explicit, os.environ.get("GG_SCRATCH"),
             os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(candidate))), "_scratch"),
             "D:\\gg_scratch", tempfile.gettempdir()]
    for c in cands:
        if not c:
            continue
        try:
            probe = c if os.path.exists(c) else os.path.dirname(c) or c
            if not os.path.exists(probe) or free_gb(probe) < 0.2:
                continue
            os.makedirs(c, exist_ok=True)
            t = os.path.join(c, ".gg_probe")
            with open(t, "w") as f:
                f.write("ok")
            os.remove(t)
            return c
        except OSError:
            continue
    sys.exit("FATAL: no writable scratch location; pass --scratch-root")


def run(cmd, cwd, timeout):
    t0 = time.time()
    try:
        p = subprocess.run(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout)
        return p.returncode, p.stdout.decode("utf-8", "replace"), round(time.time() - t0, 2)
    except subprocess.TimeoutExpired as e:
        raw = e.stdout or b""
        out = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else (raw or "")
        return 124, out + "\n[verifier] TIMEOUT after %ss\n" % timeout, round(time.time() - t0, 2)
    except OSError as e:
        return 127, "[verifier] failed to launch: %s\n" % e, round(time.time() - t0, 2)


def parse_tap(text):
    out = {}
    for line in text.splitlines():
        m = TAP_LINE.match(line)
        if not m:
            continue
        status, name = m.group(1), m.group(2).strip()
        if "#" in name and name.endswith("# SKIP"):
            continue
        out[name] = status == "ok"
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--candidate", required=True)
    ap.add_argument("--report", required=True)
    ap.add_argument("--log", default=None)
    ap.add_argument("--scratch-root", default=None)
    ap.add_argument("--timeout", type=int, default=240)
    ap.add_argument("--keep-scratch", action="store_true")
    args = ap.parse_args()

    candidate = os.path.abspath(args.candidate)
    report_path = os.path.abspath(args.report)
    node = which_node()

    def portable(p):
        try:
            rel = os.path.relpath(p, os.path.dirname(os.path.dirname(report_path)))
            if not rel.startswith(".."):
                return rel.replace("\\", "/")
        except ValueError:
            pass
        return p.replace("\\", "/")

    report = {
        "schema": SCHEMA,
        "order": ORDER,
        "title": "Gable & Grid Letterpress Desk - production scheduling feature (medium)",
        "candidate": portable(candidate),
        "node": node,
        "started_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "checks": [],
        "verdict": "ERROR",
    }

    def finish(code):
        report["finished_utc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        os.makedirs(os.path.dirname(report_path), exist_ok=True)
        with open(report_path, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
        s = report.get("summary", {})
        print(json.dumps({"order": ORDER, "verdict": report["verdict"], "passed": s.get("passed"), "total": s.get("total")}, ensure_ascii=False))
        sys.exit(code)

    for need in ("src/core/index.cjs", "src/server/server.cjs", "test/legacy.test.cjs"):
        if not os.path.isfile(os.path.join(candidate, *need.split("/"))):
            report["error"] = "candidate is missing " + need
            finish(2)

    scratch_root = choose_scratch(args.scratch_root, candidate)
    scratch = tempfile.mkdtemp(prefix="gg_verify_", dir=scratch_root)
    work = os.path.join(scratch, "pkg")
    t_all = time.time()
    try:
        shutil.copytree(candidate, work, ignore=shutil.ignore_patterns("node_modules", ".git", "build", ".dart_tool", "coverage"))
        test_dir = os.path.join(work, "test")
        if os.path.isdir(test_dir):
            shutil.rmtree(test_dir)
        os.makedirs(test_dir)
        shutil.copy2(os.path.join(HERE, "gg_production_eval_test.cjs"), os.path.join(test_dir, "gg_production_eval_test.cjs"))

        rc, out, secs = run([node, "--test", "--test-reporter=tap", "test/gg_production_eval_test.cjs"], work, args.timeout)
        if args.log:
            os.makedirs(os.path.dirname(os.path.abspath(args.log)), exist_ok=True)
            with open(args.log, "w", encoding="utf-8") as f:
                f.write(out)
        parsed = parse_tap(out)
        report["build"] = {
            "node_test_exit": rc, "seconds": secs, "tests_total": len(parsed),
            "tests_ok": sum(1 for v in parsed.values() if v),
            "output_tail": out[-1500:], "raw_log": os.path.basename(args.log) if args.log else None,
        }
        passed = failed = missing = 0
        for tid, group, weight, title in EXPECTED_TESTS:
            hit = None
            for name, ok in parsed.items():
                if name.startswith(tid + " "):
                    hit = (name, ok)
                    break
            if hit is None:
                missing += 1
                report["checks"].append({"id": tid, "group": group, "weight": weight, "title": title, "passed": False, "status": "not_run"})
            elif hit[1]:
                passed += 1
                report["checks"].append({"id": tid, "group": group, "weight": weight, "title": title, "passed": True, "status": "pass"})
            else:
                failed += 1
                report["checks"].append({"id": tid, "group": group, "weight": weight, "title": title, "passed": False, "status": "fail"})
        total = len(EXPECTED_TESTS)
        weight_total = sum(w for _, _, w, _ in EXPECTED_TESTS)
        weight_passed = sum(c["weight"] for c in report["checks"] if c["passed"])
        accepted = (rc == 0 and passed == total and failed == 0 and missing == 0)
        report["summary"] = {
            "total": total, "passed": passed, "failed": failed, "not_run": missing,
            "pass_rate": round(passed / float(total), 4),
            "weighted_score": round(weight_passed / float(weight_total), 4),
            "node_test_exit": rc, "seconds": round(time.time() - t_all, 2),
            "by_group": {g: {"passed": sum(1 for c in report["checks"] if c["group"] == g and c["passed"]),
                             "total": sum(1 for c in report["checks"] if c["group"] == g)} for g in GROUPS},
        }
        report["verdict"] = "ACCEPTED" if accepted else "REJECTED"
        report["raw_test_results"] = parsed
        finish(0 if accepted else 1)
    finally:
        if not args.keep_scratch:
            shutil.rmtree(scratch, ignore_errors=True)
        else:
            print("scratch kept:", scratch)


if __name__ == "__main__":
    main()