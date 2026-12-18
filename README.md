# GajiBukti — Bukti penghasilan tanpa menunjukkan slip gaji

**Terminal 3 Build+Scale Agent Micro Grant (DoraHacks, closes 24 Dec 2026 22:59 WIB).**
Top 2 share a US$1,800 cash pool. Judging: traction 80% + visibility 20%.

## The problem

When applying for a job, renting a room, or asking for a loan, people are told to
send their payslip or bank statement. That sensitive document then leaks: stored
carelessly, forwarded to others, reused for other purposes. But HR, a landlord,
or a lender really only need ONE answer: "is the income enough?"

## The solution

The user seals their payslip into their own Terminal 3 vault (TEE contract,
Intel TDX). A checker asks threshold questions and only ever receives
**YES / NO + a coarse income band** — never the raw figure, never the slip.

Example questions: "Monthly income ≥ Rp5.000.000?" → YES. "Employed ≥ 12 months?" →
NO. "Any overdue loan instalments?" → NO. Every question + answer is written to
the T3 audit log (who asked, when, what, band only).

## Mode Bukti Privasi (the differentiator)

The dashboard shows, side by side, what the checker SEES (YES/NO + band +
timestamp + contract_id) versus what stays SEALED (payslip, bank name, account
number — shown as ███, never leaving the enclave). A "try to leak" button shows
that even the operator cannot read the vault — a direct read is refused by the
TEE / tenant prefix. If there is no data, the answer is **DATA TIDAK CUKUP** —
a number is never invented.

## How it works

1. The data owner claims a free T3 key, creates an organisation + agent, and
   seals one payslip with the TEE contract (`store`).
2. Policy (thresholds, who may ask) lives in a tenant map readable only by
   the contract.
3. A checker asks via a public check link. The agent calls `check` in the TEE —
   the enclave compares the sealed figures with the thresholds and returns
   YES/NO + band only.
4. Demo mode (no signup, no wallet): a clearly-labelled FICTIONAL fixture
   payslip, so anyone can try the flow in 30 seconds. Demo and real data can
   never mix — every demo response carries `mode: "DEMO"`.

## Repo layout

```
gajibukti/
├── contract/            # TEE contract (Rust -> wasm32-wasip2, tenant-base world)
│   ├── src/logic.rs     # payslip logic: bands, thresholds, leak guards (cargo test 20/20)
│   ├── src/lib.rs       # WASM guest glue (store / check / forget)
│   ├── wit/             # official tenant-base WIT (from agent-vault-starter)
│   └── examples/        # FICTIONAL demo payslip + rules
├── app/                 # Node app: quickstart + demo server + API
│   ├── quickstart.ts    # official T3 Quickstart (key from env only)
│   ├── setup-live.ts    # idempotent LIVE setup: org + agent + register + map
│   ├── smoke-live.ts    # LIVE smoke vs the real TEE contract (store/check/forget)
│   ├── src/check.ts     # demo-mode check logic (mirrors the contract exactly)
│   ├── src/live.ts      # LIVE path: real TEE contract calls via the SDK
│   ├── src/server.ts    # static dashboard + /api/check + /api/health
│   └── test/            # 10 demo scenarios (node:test, 10/10)
├── web/index.html       # dashboard + Mode Bukti Privasi panel
├── LIVE-SETUP.json      # registered org/agent/contract/map ids (no secrets)
├── evaluate.py          # local benchmark, zero paid API (cargo + node + API smoke)
└── HARNESS2.md          # Propose-Probe-Compose cycles
```

## Run it (demo mode, no key needed)

```bash
cd app
npm install
npx tsx src/server.ts        # http://localhost:3000 — mode DEMO
npx tsx --test test/check.test.mjs
cd ../contract && cargo test # 20/20
python3 ../evaluate.py       # full local benchmark, writes evaluate.log
```

## Run it (live mode — TEE contract registered on testnet, 18 Dec 2026)

Live on Terminal 3 testnet since 18 Dec 2026:

- Organisation **GajiBukti Tim Muse Mad**
  (`did:t3n:4c0b3302f52f6ada50b750db80d99a03855b5fea`), agent
  **GajiBukti Checker** (`did:t3n:321526ed4beef4d699ce7daef8e99d8213aed254`),
  funded with 5 test credits.
- Contract **`z:d1a553a139e633a19f470b3680eda46c3a2f19be:gajibukti`**,
  `contract_id` **1316**, version 0.1.0. Vault map
  `z:d1a553a139e633a19f470b3680eda46c3a2f19be:gajibukti-vault` is private —
  only contract 1316 may read/write it.
- LIVE smoke verified end-to-end in the real enclave: check before store →
  `DATA TIDAK CUKUP`; store fixture → check YA rules (all true, band
  `5-10jt`); check income ≥ Rp10.000.000 → `false`; forget → `DATA TIDAK
  CUKUP` again. No raw income, employer name, or start date appeared in any
  response. Reproduce with `smoke-live.ts` below.

```bash
cd app
# .env (git-ignored, mode 600) holds T3N_API_KEY + GAJIBUKTI_CONTRACT_ID etc.
set -a && . ../.env && set +a
npx tsx quickstart.ts        # Connected as: did:t3n:d1a553a1...
npx tsx setup-live.ts        # idempotent: org/agent/register/map (safe to re-run)
npx tsx smoke-live.ts        # LIVE smoke: store/check/forget + leak scan
npx tsx src/server.ts        # http://localhost:3000 — mode LIVE
```

The T3N API key is NEVER committed, printed, or written in chat/notes. It lives
only in the shell environment / `.env` (git-ignored).

## AI disclosure

This entry was built with AI coding assistance (Muse agent, Gemini-backed
tooling), following the event's own rule: "Projects may be built with AI
assistance, but submitting purely AI-generated code without real execution and
user adoption is discouraged." Every line was reviewed and validated by hand:
the contract has 20 unit tests (100%), the demo logic has 10 scenario tests
(100%), the WASM component builds cleanly (186,187 bytes), and the demo API
was smoke-tested live. Real execution + real user adoption are the point of
this entry — the demo is public and free, no signup, no wallet.

## Honest limitations (18 Dec 2026)

- The sealed record in the LIVE vault is the same clearly-labelled FICTIONAL
  fixture as demo mode — no real person's payslip has been stored yet. Real
  per-user onboarding (each customer seals their own slip, grants a checker
  agent `check` only) is the next step; the agent + grant path is created
  and funded but the delegation grant is not wired into the public server yet.
- The public static dashboard (GitHub Pages) answers in labelled DEMO mode
  in the browser; LIVE answers require the Node server holding the tenant
  session. Testnet also rate-limits contract calls (`fuel_per_minute`), so
  bursts of LIVE checks can be refused and retried.
- Traction (80% of the score) is the hard part: the tool must be used by
  real people before 24 Dec 2026 22:59 WIB.
- Prize split between the 2 winners, KYC/payout method, and any excluded
  countries are NOT on the official DoraHacks detail page — see VERIFIKASI.md.
