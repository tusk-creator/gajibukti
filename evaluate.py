#!/usr/bin/env python3
"""evaluate.py — GajiBukti local benchmark (ZERO paid API cost).

Adapted from ~/workspace/gerbang/templates/eval_coding.py (kategori
Coding/Repo): extreme unit tests must pass 100% + fastest cold start.

What this runs, all local:
  1. Rust contract tests: `cargo test` in contract/ (20 tests: record
     validation, rule validation, threshold/tenure boundaries, income
     bands, leak-guard — raw income must never appear in outcome JSON).
  2. WASM build check: `cargo build --release --target wasm32-wasip2`
     must produce gajibukti.wasm (size reported).
  3. Node demo-mode tests: `npx tsx --test test/check.test.mjs`
     (10 scenarios: YA, TIDAK, DATA TIDAK CUKUP, boundaries, policy
     rejected, demo-vs-real separation).
  4. API smoke: start the demo server on a scratch port, hit
     /api/health + /api/check (PASS + FAIL + invalid), verify the
     dashboard HTML serves and contains "Mode Bukti Privasi".
  5. Cold start: time from server spawn to first successful /api/health.

Exit 0 only when EVERYTHING passes. Log is written to evaluate.log
next to this file; PREFLIGHT.md points at both paths.
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
CONTRACT = os.path.join(ROOT, "contract")
APP = os.path.join(ROOT, "app")
LOG = os.path.join(ROOT, "evaluate.log")

ENV = dict(os.environ)
ENV["PATH"] = os.path.expanduser("~/.cargo/bin") + ":" + ENV.get("PATH", "")

results = []


def run(cmd, cwd, label, timeout=300):
    t0 = time.perf_counter()
    p = subprocess.run(cmd, cwd=cwd, env=ENV, capture_output=True, text=True, timeout=timeout)
    dt = time.perf_counter() - t0
    ok = p.returncode == 0
    lines = [ln for ln in p.stdout.strip().splitlines() if ln.strip()]
    tail = next(
        (ln for ln in lines if "passed;" in ln and not ln.strip().startswith("test result: ok. 0 passed")),
        lines[-1] if lines else "",
    )
    results.append((label, ok, dt, tail))
    print(f"[{'PASS' if ok else 'FAIL'}] {label} ({dt:.2f}s)")
    if not ok:
        print("--- stdout ---")
        print(p.stdout[-3000:])
        print("--- stderr ---")
        print(p.stderr[-3000:])
    return ok


def main():
    all_ok = True
    all_ok &= run(["cargo", "test"], CONTRACT, "Rust contract tests (cargo test)")
    all_ok &= run(
        ["cargo", "build", "--release", "--target", "wasm32-wasip2"],
        CONTRACT,
        "WASM component build (wasm32-wasip2)",
    )
    wasm = os.path.join(CONTRACT, "target", "wasm32-wasip2", "release", "gajibukti.wasm")
    if os.path.exists(wasm):
        print(f"[INFO] gajibukti.wasm: {os.path.getsize(wasm)} bytes")
    else:
        print("[FAIL] gajibukti.wasm missing after build")
        all_ok = False
    all_ok &= run(["npx", "tsx", "--test", "test/check.test.mjs"], APP, "Node demo tests (10 scenarios)")

    # API smoke + cold start on a scratch port.
    port = 3099
    env = dict(ENV, PORT=str(port))
    t0 = time.perf_counter()
    srv = subprocess.Popen(
        ["npx", "tsx", "src/server.ts"], cwd=APP, env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        health = None
        for _ in range(50):
            try:
                with urllib.request.urlopen(f"http://localhost:{port}/api/health", timeout=1) as r:
                    health = json.loads(r.read())
                break
            except Exception:
                time.sleep(0.2)
        cold = time.perf_counter() - t0
        ok = bool(health and health.get("ok") and health.get("mode") == "DEMO")
        results.append(("API cold start + /api/health", ok, cold, f"mode={health.get('mode') if health else None}"))
        print(f"[{'PASS' if ok else 'FAIL'}] API cold start + /api/health ({cold:.2f}s)")
        all_ok &= ok

        def post(payload):
            req = urllib.request.Request(
                f"http://localhost:{port}/api/check",
                data=json.dumps(payload).encode(),
                headers={"content-type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=5) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read())

        status, body = post({"rules": {"min_monthly_income_idr": 5000000, "min_tenure_months": 12}})
        ok = status == 200 and body.get("all_passed") is True and body.get("income_band") == "5-10jt"
        results.append(("API /api/check PASS case", ok, 0.0, ""))
        print(f"[{'PASS' if ok else 'FAIL'}] API /api/check PASS case")
        all_ok &= ok
        status, body = post({"rules": {"min_monthly_income_idr": 10000000}})
        ok = status == 200 and body.get("all_passed") is False
        results.append(("API /api/check FAIL case", ok, 0.0, ""))
        print(f"[{'PASS' if ok else 'FAIL'}] API /api/check FAIL case")
        all_ok &= ok
        status, body = post({"rules": {}})
        ok = status == 400 and "at least one rule" in body.get("error", "")
        results.append(("API /api/check invalid rules rejected", ok, 0.0, ""))
        print(f"[{'PASS' if ok else 'FAIL'}] API /api/check invalid rules rejected")
        all_ok &= ok
        with urllib.request.urlopen(f"http://localhost:{port}/", timeout=5) as r:
            html = r.read().decode()
        ok = "Mode Bukti Privasi" in html and "MODE DEMO" in html
        results.append(("Dashboard serves with Mode Bukti Privasi panel", ok, 0.0, ""))
        print(f"[{'PASS' if ok else 'FAIL'}] Dashboard serves with Mode Bukti Privasi panel")
        all_ok &= ok
    finally:
        srv.terminate()
        try:
            srv.wait(timeout=5)
        except subprocess.TimeoutExpired:
            srv.kill()

    passed = sum(1 for _, ok, _, _ in results if ok)
    print(f"\nPass Rate: {passed}/{len(results)} ({passed / len(results) * 100:.1f}%)")
    print("OVERALL: PASS" if all_ok else "OVERALL: FAIL")
    with open(LOG, "w") as f:
        for label, ok, dt, tail in results:
            f.write(f"[{'PASS' if ok else 'FAIL'}] {label} ({dt:.2f}s) {tail}\n")
        f.write(f"\nPass Rate: {passed}/{len(results)}\nOVERALL: {'PASS' if all_ok else 'FAIL'}\n")
    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()
