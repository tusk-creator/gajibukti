// GajiBukti — unit tests for the demo-mode check logic (node:test).
// 10 scenarios per RENCANA.md §6 (14–16 Des): YA, TIDAK, data tidak cukup,
// ambang batas, policy ditolak, demo vs nyata tidak tercampur.
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEMO_PAYSLIP,
  evaluate,
  incomeBand,
  validateRecord,
  validateRules,
  wholeMonths,
} from "../src/check.ts";

// evaluate() returns null for "DATA TIDAK CUKUP"; unwrap or fail loudly.
function mustCheck(out) {
  assert.ok(out, "expected a check outcome, got DATA TIDAK CUKUP");
  return out;
}

// 1. YA — fixture passes every rule asked (income 7.5jt, tenure 34 bln, no arrears, employed).
test("YA: fixture passes all rules", () => {
  const out = evaluate(DEMO_PAYSLIP, {
    min_monthly_income_idr: 5_000_000,
    min_tenure_months: 12,
    no_arrears: true,
    employed: true,
  }, "2026-12-11");
  assert.ok(out);
  assert.deepEqual(out.answers, {
    min_monthly_income_idr: true,
    min_tenure_months: true,
    no_arrears: true,
    employed: true,
  });
  assert.equal(out.income_band, "5-10jt");
});

// 2. TIDAK — threshold above the fixture income fails.
test("TIDAK: income below threshold fails only that rule", () => {
  const out = evaluate(DEMO_PAYSLIP, { min_monthly_income_idr: 10_000_000 }, "2026-12-11");
  assert.ok(out);
  assert.equal(out.answers.min_monthly_income_idr, false);
});

// 3. DATA TIDAK CUKUP — no record at all returns null, never an invented answer.
test("DATA TIDAK CUKUP: null record returns null", () => {
  assert.equal(evaluate(null, { min_monthly_income_idr: 5_000_000 }), null);
});

// 4. Ambang batas — exactly at threshold passes, one rupiah below fails.
test("ambang batas: income exactly at threshold passes", () => {
  assert.equal(
    mustCheck(evaluate(DEMO_PAYSLIP, { min_monthly_income_idr: 7_500_000 }, "2026-12-11")).answers
      .min_monthly_income_idr,
    true,
  );
  assert.equal(
    mustCheck(evaluate(DEMO_PAYSLIP, { min_monthly_income_idr: 7_500_001 }, "2026-12-11")).answers
      .min_monthly_income_idr,
    false,
  );
});

// 5. Ambang batas — tenure counts whole months (2024-01-15 -> 2025-01-14 = 11).
test("ambang batas: tenure counts whole months", () => {
  assert.equal(wholeMonths("2024-01-15", "2025-01-14"), 11);
  assert.equal(wholeMonths("2024-01-15", "2025-01-15"), 12);
  assert.equal(
    mustCheck(evaluate(DEMO_PAYSLIP, { min_tenure_months: 12 }, "2025-01-14")).answers.min_tenure_months,
    false,
  );
  assert.equal(
    mustCheck(evaluate(DEMO_PAYSLIP, { min_tenure_months: 12 }, "2025-01-15")).answers.min_tenure_months,
    true,
  );
});

// 6. Policy ditolak — false flag is rejected, empty rules are rejected.
test("policy ditolak: false flag and empty rules rejected", () => {
  assert.match(validateRules({ no_arrears: false }) ?? "", /only true/);
  assert.match(validateRules({ employed: false }) ?? "", /only true/);
  assert.match(validateRules({}) ?? "", /at least one rule/);
});

// 7. Policy ditolak — invalid record is rejected (employed with zero income).
test("policy ditolak: employed with zero income rejected", () => {
  assert.match(
    validateRecord({ ...DEMO_PAYSLIP, monthly_net_income_idr: 0 }) ?? "",
    /must be > 0/,
  );
  assert.match(validateRecord({ ...DEMO_PAYSLIP, currency: "USD" }) ?? "", /must be IDR/);
  assert.match(
    validateRecord({ ...DEMO_PAYSLIP, employment_started_on: "15-01-2024" }) ?? "",
    /YYYY-MM-DD/,
  );
});

// 8. Demo vs nyata tidak tercampur — demo outcome never contains raw values.
test("demo vs nyata: outcome never leaks raw income or employer", () => {
  const out = mustCheck(evaluate(DEMO_PAYSLIP, { min_monthly_income_idr: 5_000_000 }, "2026-12-11"));
  const json = JSON.stringify(out);
  assert.ok(!json.includes("7500000"), "raw income leaked");
  assert.ok(!json.includes("PT Contoh"), "employer leaked");
  assert.ok(json.includes("5-10jt"));
});

// 9. Band boundaries.
test("band boundaries", () => {
  assert.equal(incomeBand(0), "<3jt");
  assert.equal(incomeBand(2_999_999), "<3jt");
  assert.equal(incomeBand(3_000_000), "3-5jt");
  assert.equal(incomeBand(5_000_000), "5-10jt");
  assert.equal(incomeBand(10_000_000), "10-20jt");
  assert.equal(incomeBand(20_000_000), ">20jt");
});

// 10. Arrears + employment flags.
test("arrears and employment flags", () => {
  const withArrears = { ...DEMO_PAYSLIP, has_loan_arrears: true };
  assert.equal(
    mustCheck(evaluate(withArrears, { no_arrears: true }, "2026-12-11")).answers.no_arrears,
    false,
  );
  const student = { ...DEMO_PAYSLIP, employment_status: "student" };
  assert.equal(mustCheck(evaluate(student, { employed: true }, "2026-12-11")).answers.employed, false);
  const freelance = { ...DEMO_PAYSLIP, employment_status: "self_employed" };
  assert.equal(mustCheck(evaluate(freelance, { employed: true }, "2026-12-11")).answers.employed, true);
});
