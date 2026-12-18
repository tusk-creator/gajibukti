//! GajiBukti — pure logic for the payslip vault.
//!
//! Own code, written for the Terminal 3 Build+Scale Agent Micro Grant
//! (DoraHacks). Pattern follows the official Terminal 3 `agent-vault-starter`
//! (Apache-2.0, see NOTICE): a customer stores a sealed record; a checker
//! they granted can only ask threshold questions and gets YES/NO answers
//! plus a coarse income BAND — never the raw income, never the slip.
//!
//! Nothing here touches the host, so it all runs under `cargo test`.
//!
//! Privacy rules enforced by this logic:
//! - `check` returns booleans per rule + one coarse `income_band` string.
//!   The raw `monthly_net_income_idr` value NEVER leaves the enclave.
//! - `store` / `forget` are self-only: a delegated agent cannot write or
//!   delete another customer's record.
//! - No record, or a record missing the data a rule needs, is answered
//!   with `NoRecord` — the API layer renders this as "DATA TIDAK CUKUP"
//!   and never invents a number.

use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use core::fmt;

use serde::{Deserialize, Serialize};

pub const VAULT_MAP_TAIL: &str = "gajibukti-vault";

/// Coarse income bands (IDR per month). Bands are deliberately wide: a
/// checker learns roughly which bracket the income falls in, never the
/// exact figure. Boundaries are inclusive at the lower end.
pub const BANDS: [(u64, &str); 5] = [
    (0, "<3jt"),
    (3_000_000, "3-5jt"),
    (5_000_000, "5-10jt"),
    (10_000_000, "10-20jt"),
    (20_000_000, ">20jt"),
];

pub fn income_band(monthly_net_income_idr: u64) -> &'static str {
    let mut band = BANDS[0].1;
    for (floor, label) in BANDS {
        if monthly_net_income_idr >= floor {
            band = label;
        }
    }
    band
}

/// One sealed payslip. Only the fields a threshold question needs are
/// stored; nothing identifying (name, bank, account number) is stored at
/// all — GajiBukti proves income, not identity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PayslipRecord {
    /// Net monthly income in whole IDR. Must be > 0 when employed.
    pub monthly_net_income_idr: u64,
    /// First day of current employment, YYYY-MM-DD.
    pub employment_started_on: String,
    pub employment_status: EmploymentStatus,
    /// True when the customer has any overdue loan instalment.
    pub has_loan_arrears: bool,
    /// Employer name — sealed, never returned by any function.
    pub employer_name: String,
    /// Always "IDR" for this contract version.
    pub currency: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EmploymentStatus {
    Employed,
    SelfEmployed,
    Unemployed,
    Retired,
    Student,
}

/// Each rule is one question a checker may ask. Only the rules present
/// are answered. Flag rules accept only `true`: leave a rule out rather
/// than send `false`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rules {
    pub min_monthly_income_idr: Option<u64>,
    pub min_tenure_months: Option<u32>,
    pub no_arrears: Option<bool>,
    pub employed: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckInput {
    pub rules: Rules,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultError {
    NoCallingUser,
    DelegatedCallerNotAllowed,
    InvalidInput(String),
    InvalidRecord(String),
    InvalidRules(String),
    /// No sealed payslip stored — API renders this as "DATA TIDAK CUKUP".
    NoRecord,
    CorruptRecord,
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoCallingUser => {
                f.write_str("no calling user: call this contract through an authenticated T3N session")
            }
            Self::DelegatedCallerNotAllowed => {
                f.write_str("only the customer can do this for themselves; an agent cannot")
            }
            Self::InvalidInput(e) => write!(f, "invalid input: {e}"),
            Self::InvalidRecord(e) => write!(f, "invalid record: {e}"),
            Self::InvalidRules(e) => write!(f, "invalid rules: {e}"),
            Self::NoRecord => f.write_str("DATA TIDAK CUKUP: no sealed payslip stored for this customer"),
            Self::CorruptRecord => f.write_str("stored record could not be read"),
        }
    }
}

/// `store` and `forget`: only the customer, acting for themselves. The
/// record key is their own DID, so nobody can write or delete another
/// customer's row.
pub fn self_only_key(calling_user: Option<&[u8]>, is_delegated: bool) -> Result<Vec<u8>, VaultError> {
    let user = calling_user.ok_or(VaultError::NoCallingUser)?;
    if is_delegated {
        return Err(VaultError::DelegatedCallerNotAllowed);
    }
    Ok(record_key(user))
}

/// `check`: the customer, or a checker they granted. On a delegated call
/// the host sets `calling-user-did` to the customer (`pii_did`), so the
/// checker can only ever reach the record of whoever granted it.
pub fn subject_key(calling_user: Option<&[u8]>) -> Result<Vec<u8>, VaultError> {
    calling_user.map(record_key).ok_or(VaultError::NoCallingUser)
}

pub fn record_key(did: &[u8]) -> Vec<u8> {
    hex::encode(did).into_bytes()
}

pub fn parse_record(bytes: &[u8]) -> Result<PayslipRecord, VaultError> {
    // serde's message can quote the offending value, so it is not passed on.
    let record: PayslipRecord = serde_json::from_slice(bytes).map_err(|e| {
        VaultError::InvalidRecord(format!("not a payslip record (line {}, column {})", e.line(), e.column()))
    })?;
    validate_record(&record)?;
    Ok(record)
}

fn validate_record(r: &PayslipRecord) -> Result<(), VaultError> {
    let bad = |field: &str, why: &str| Err(VaultError::InvalidRecord(format!("{field}: {why}")));
    if r.employer_name.trim().is_empty() {
        return bad("employer_name", "must not be empty");
    }
    if r.currency != "IDR" {
        return bad("currency", "must be IDR for this contract version");
    }
    if parse_date(&r.employment_started_on).is_none() {
        return bad("employment_started_on", "must be a date in YYYY-MM-DD form");
    }
    match r.employment_status {
        EmploymentStatus::Employed | EmploymentStatus::SelfEmployed => {
            if r.monthly_net_income_idr == 0 {
                return bad("monthly_net_income_idr", "must be > 0 when employed or self-employed");
            }
        }
        _ => {}
    }
    Ok(())
}

pub fn parse_rules(bytes: &[u8]) -> Result<Rules, VaultError> {
    let input: CheckInput =
        serde_json::from_slice(bytes).map_err(|e| VaultError::InvalidInput(e.to_string()))?;
    let r = &input.rules;
    for (name, flag) in [("no_arrears", r.no_arrears), ("employed", r.employed)] {
        if flag == Some(false) {
            return Err(VaultError::InvalidRules(format!(
                "{name} accepts only true; leave it out to skip it"
            )));
        }
    }
    if *r == Rules::default() {
        return Err(VaultError::InvalidRules("ask at least one rule".to_string()));
    }
    Ok(input.rules)
}

/// Outcome of one `check`: one boolean per rule asked, keyed by rule name,
/// plus the coarse income band. Never a raw value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CheckOutcome {
    pub answers: BTreeMap<&'static str, bool>,
    pub income_band: &'static str,
}

pub fn evaluate(r: &PayslipRecord, rules: &Rules, now_secs: u64) -> Result<CheckOutcome, VaultError> {
    let today = civil_from_days((now_secs / 86_400) as i64);
    let date = |s: &str| parse_date(s).ok_or(VaultError::CorruptRecord);
    let mut answers = BTreeMap::new();

    if let Some(min) = rules.min_monthly_income_idr {
        answers.insert("min_monthly_income_idr", r.monthly_net_income_idr >= min);
    }
    if let Some(min) = rules.min_tenure_months {
        let started = date(&r.employment_started_on)?;
        answers.insert("min_tenure_months", whole_months(started, today) >= i64::from(min));
    }
    if rules.no_arrears.is_some() {
        answers.insert("no_arrears", !r.has_loan_arrears);
    }
    if rules.employed.is_some() {
        answers.insert(
            "employed",
            matches!(r.employment_status, EmploymentStatus::Employed | EmploymentStatus::SelfEmployed),
        );
    }
    Ok(CheckOutcome { answers, income_band: income_band(r.monthly_net_income_idr) })
}

pub type Date = (i64, u32, u32);

pub fn parse_date(s: &str) -> Option<Date> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let y: i64 = s[0..4].parse().ok()?;
    let m: u32 = s[5..7].parse().ok()?;
    let d: u32 = s[8..10].parse().ok()?;
    if !(1..=12).contains(&m) || d == 0 || d > days_in_month(y, m) {
        return None;
    }
    Some((y, m, d))
}

fn days_in_month(y: i64, m: u32) -> u32 {
    match m {
        2 if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
pub fn civil_from_days(z: i64) -> Date {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

pub fn whole_months(from: Date, to: Date) -> i64 {
    let mut months = (to.0 - from.0) * 12 + i64::from(to.1) - i64::from(from.1);
    if to.2 < from.2 {
        months -= 1;
    }
    months
}
