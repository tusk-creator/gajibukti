// GajiBukti — demo-mode check logic (pure TypeScript, no T3N needed).
//
// This mirrors the TEE contract logic in ../contract/src/logic.rs EXACTLY
// (same bands, same >= boundaries, same whole-month tenure rule) so the
// public demo behaves identically to the sealed contract. The demo only
// ever runs on the clearly-labelled FICTIONAL fixture — never on a real
// payslip — and demo answers are always labelled "DEMO".

export type EmploymentStatus =
  | "employed"
  | "self_employed"
  | "unemployed"
  | "retired"
  | "student";

export interface PayslipRecord {
  monthly_net_income_idr: number;
  employment_started_on: string; // YYYY-MM-DD
  employment_status: EmploymentStatus;
  has_loan_arrears: boolean;
  employer_name: string;
  currency: string;
}

export interface Rules {
  min_monthly_income_idr?: number;
  min_tenure_months?: number;
  no_arrears?: boolean; // true only
  employed?: boolean; // true only
}

export const BANDS: Array<[number, string]> = [
  [0, "<3jt"],
  [3_000_000, "3-5jt"],
  [5_000_000, "5-10jt"],
  [10_000_000, "10-20jt"],
  [20_000_000, ">20jt"],
];

export function incomeBand(monthlyNetIncomeIdr: number): string {
  let band = BANDS[0][1];
  for (const [floor, label] of BANDS) {
    if (monthlyNetIncomeIdr >= floor) band = label;
  }
  return band;
}

export function parseDate(s: string): [number, number, number] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d = Number(s.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return [y, m, d];
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function isValidDate(s: string): boolean {
  const p = parseDate(s);
  if (!p) return false;
  const [y, m, d] = p;
  return d <= daysInMonth(y, m);
}

/** Whole months between two dates (same rule as the Rust contract). */
export function wholeMonths(from: string, to: string): number {
  const a = parseDate(from)!;
  const b = parseDate(to)!;
  let months = (b[0] - a[0]) * 12 + (b[1] - a[1]);
  if (b[2] < a[2]) months -= 1;
  return months;
}

export function validateRecord(r: PayslipRecord): string | null {
  if (!r.employer_name || !r.employer_name.trim()) return "employer_name: must not be empty";
  if (r.currency !== "IDR") return "currency: must be IDR for this contract version";
  if (!isValidDate(r.employment_started_on)) return "employment_started_on: must be a date in YYYY-MM-DD form";
  if (
    (r.employment_status === "employed" || r.employment_status === "self_employed") &&
    r.monthly_net_income_idr === 0
  ) {
    return "monthly_net_income_idr: must be > 0 when employed or self-employed";
  }
  return null;
}

export function validateRules(rules: Rules): string | null {
  if (rules.no_arrears === false) return "no_arrears accepts only true; leave it out to skip it";
  if (rules.employed === false) return "employed accepts only true; leave it out to skip it";
  const asked =
    rules.min_monthly_income_idr !== undefined ||
    rules.min_tenure_months !== undefined ||
    rules.no_arrears !== undefined ||
    rules.employed !== undefined;
  if (!asked) return "ask at least one rule";
  return null;
}

export interface CheckOutcome {
  answers: Record<string, boolean>;
  income_band: string;
}

/**
 * Evaluate threshold questions against a sealed payslip.
 * Returns null when there is no record at all — the caller renders that
 * as "DATA TIDAK CUKUP" and never invents a number.
 * `today` is YYYY-MM-DD (defaults to the current UTC date).
 */
export function evaluate(
  record: PayslipRecord | null,
  rules: Rules,
  today = new Date().toISOString().slice(0, 10),
): CheckOutcome | null {
  if (record === null) return null;
  const answers: Record<string, boolean> = {};
  if (rules.min_monthly_income_idr !== undefined) {
    answers.min_monthly_income_idr = record.monthly_net_income_idr >= rules.min_monthly_income_idr;
  }
  if (rules.min_tenure_months !== undefined) {
    answers.min_tenure_months =
      wholeMonths(record.employment_started_on, today) >= rules.min_tenure_months;
  }
  if (rules.no_arrears !== undefined) {
    answers.no_arrears = !record.has_loan_arrears;
  }
  if (rules.employed !== undefined) {
    answers.employed =
      record.employment_status === "employed" || record.employment_status === "self_employed";
  }
  return { answers, income_band: incomeBand(record.monthly_net_income_idr) };
}

/** The fictional DEMO payslip. Clearly labelled DEMO everywhere it is shown. */
export const DEMO_PAYSLIP: PayslipRecord = {
  monthly_net_income_idr: 7_500_000,
  employment_started_on: "2024-01-15",
  employment_status: "employed",
  has_loan_arrears: false,
  employer_name: "PT Contoh Sejahtera",
  currency: "IDR",
};
