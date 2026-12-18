// GajiBukti — LIVE smoke test against the real TEE contract (testnet).
//
// Sequence: forget (clean slate) -> check (expect DATA TIDAK CUKUP) ->
// store fictional fixture -> check YA rules -> check TIDAK rule ->
// leak scan every response -> forget -> check (DATA TIDAK CUKUP) ->
// store fixture again so the public LIVE demo has a sealed record.
//
// The fixture is the same clearly-labelled fictional payslip as DEMO
// mode (PT Contoh Sejahtera). No real person's data is ever stored.
//
// Run: set -a && . ../.env && set +a && npx tsx smoke-live.ts

import { liveStore, liveCheck, liveForget, NoRecordError } from "./src/live.js";
import { DEMO_PAYSLIP } from "./src/check.js";

const responses: string[] = [];
let failures = 0;

function record(label: string, value: unknown) {
  const text = JSON.stringify(value);
  responses.push(text);
  console.log(label, text);
}

function expect(label: string, ok: boolean) {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failures += 1;
}

async function expectNoRecord(label: string, rules: Parameters<typeof liveCheck>[0]) {
  try {
    const out = await liveCheck(rules);
    record(label, out);
    expect(`${label} -> DATA TIDAK CUKUP`, false);
  } catch (err) {
    if (err instanceof NoRecordError) {
      record(label, { error: "DATA TIDAK CUKUP" });
      expect(`${label} -> DATA TIDAK CUKUP`, true);
    } else {
      throw err;
    }
  }
}

const YA_RULES = {
  min_monthly_income_idr: 5_000_000,
  min_tenure_months: 12,
  no_arrears: true,
  employed: true,
} as const;
const TIDAK_RULES = { min_monthly_income_idr: 10_000_000 } as const;

record("forget (clean slate):", await liveForget());
await expectNoRecord("check before store:", YA_RULES);

record("store fixture:", await liveStore(DEMO_PAYSLIP));

const ya = await liveCheck(YA_RULES);
record("check YA rules:", ya);
expect(
  "all YA answers true + band 5-10jt",
  Object.values(ya.answers).every(Boolean) && ya.income_band === "5-10jt",
);

const tidak = await liveCheck(TIDAK_RULES);
record("check TIDAK rule:", tidak);
expect("income >= 10jt is false", tidak.answers.min_monthly_income_idr === false);

const joined = responses.join("\n");
for (const secret of ["7500000", "7.500.000", "PT Contoh Sejahtera", "2024-01-15"]) {
  expect(`no leak of "${secret}" in any response`, !joined.includes(secret));
}

record("forget:", await liveForget());
await expectNoRecord("check after forget:", YA_RULES);

// Leave the labelled fixture sealed so the public LIVE demo can answer.
record("store fixture (final state for demo):", await liveStore(DEMO_PAYSLIP));
const finalCheck = await liveCheck(YA_RULES);
record("final check:", finalCheck);
expect("final state answers YA", Object.values(finalCheck.answers).every(Boolean));

console.log(failures === 0 ? "SMOKE LIVE: ALL PASS" : `SMOKE LIVE: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
