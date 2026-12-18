use gajibukti::logic::*;

const PAYSLIP: &[u8] = include_bytes!("../examples/payslip.json");
const RULES: &[u8] = include_bytes!("../examples/rules.json");
const USER: &[u8] = &[0x11; 20];

/// Midnight UTC on a civil date, as cluster seconds.
fn at(y: i64, m: u32, d: u32) -> u64 {
    let mut days = 0i64;
    while civil_from_days(days) < (y, m, d) {
        days += 1;
    }
    (days as u64) * 86_400
}

fn payslip() -> PayslipRecord {
    parse_record(PAYSLIP).expect("fixture payslip must parse")
}

fn rules() -> Rules {
    parse_rules(RULES).expect("fixture rules must parse")
}

// --- record parsing & validation ---

#[test]
fn fixture_payslip_parses() {
    let r = payslip();
    assert_eq!(r.monthly_net_income_idr, 7_500_000);
    assert_eq!(r.employment_status, EmploymentStatus::Employed);
    assert!(!r.has_loan_arrears);
}

#[test]
fn employed_with_zero_income_is_rejected() {
    let bad = br#"{"monthly_net_income_idr":0,"employment_started_on":"2024-01-15","employment_status":"employed","has_loan_arrears":false,"employer_name":"PT Contoh","currency":"IDR"}"#;
    assert!(matches!(parse_record(bad), Err(VaultError::InvalidRecord(_))));
}

#[test]
fn non_idr_currency_is_rejected() {
    let bad = br#"{"monthly_net_income_idr":5000000,"employment_started_on":"2024-01-15","employment_status":"employed","has_loan_arrears":false,"employer_name":"PT Contoh","currency":"USD"}"#;
    assert!(matches!(parse_record(bad), Err(VaultError::InvalidRecord(_))));
}

#[test]
fn bad_date_is_rejected() {
    let bad = br#"{"monthly_net_income_idr":5000000,"employment_started_on":"15-01-2024","employment_status":"employed","has_loan_arrears":false,"employer_name":"PT Contoh","currency":"IDR"}"#;
    assert!(matches!(parse_record(bad), Err(VaultError::InvalidRecord(_))));
}

#[test]
fn empty_employer_is_rejected() {
    let bad = br#"{"monthly_net_income_idr":5000000,"employment_started_on":"2024-01-15","employment_status":"employed","has_loan_arrears":false,"employer_name":"  ","currency":"IDR"}"#;
    assert!(matches!(parse_record(bad), Err(VaultError::InvalidRecord(_))));
}

#[test]
fn unknown_field_is_rejected() {
    let bad = br#"{"monthly_net_income_idr":5000000,"employment_started_on":"2024-01-15","employment_status":"employed","has_loan_arrears":false,"employer_name":"PT Contoh","currency":"IDR","bank_account":"12345"}"#;
    assert!(matches!(parse_record(bad), Err(VaultError::InvalidRecord(_))));
}

#[test]
fn unemployed_with_zero_income_is_allowed() {
    let ok = br#"{"monthly_net_income_idr":0,"employment_started_on":"2020-01-01","employment_status":"unemployed","has_loan_arrears":false,"employer_name":"-","currency":"IDR"}"#;
    // employer "-" is non-empty; unemployed may hold a zero-income record
    // so a checker gets honest NO answers instead of an invented record.
    assert!(parse_record(ok).is_ok());
}

// --- rules parsing ---

#[test]
fn fixture_rules_parse() {
    let r = rules();
    assert_eq!(r.min_monthly_income_idr, Some(5_000_000));
    assert_eq!(r.min_tenure_months, Some(12));
}

#[test]
fn empty_rules_are_rejected() {
    assert!(matches!(parse_rules(br#"{"rules":{}}"#), Err(VaultError::InvalidRules(_))));
}

#[test]
fn false_flag_is_rejected() {
    assert!(matches!(
        parse_rules(br#"{"rules":{"no_arrears":false}}"#),
        Err(VaultError::InvalidRules(_))
    ));
}

#[test]
fn unknown_rule_is_rejected() {
    assert!(matches!(
        parse_rules(br#"{"rules":{"min_salary":100}}"#),
        Err(VaultError::InvalidInput(_))
    ));
}

// --- evaluation: thresholds, boundaries, bands ---

#[test]
fn fixture_check_passes_all() {
    // Fixture: income 7.5jt, started 2024-01-15, no arrears, employed.
    // Checked 2026-12-11: tenure 34 months, income >= 5jt.
    let out = evaluate(&payslip(), &rules(), at(2026, 12, 11)).unwrap();
    assert!(out.answers.values().all(|v| *v));
    assert_eq!(out.income_band, "5-10jt");
}

#[test]
fn income_boundary_is_inclusive() {
    // Exactly at the threshold passes (>=, not >).
    let r = Rules { min_monthly_income_idr: Some(7_500_000), ..Default::default() };
    let out = evaluate(&payslip(), &r, at(2026, 12, 11)).unwrap();
    assert_eq!(out.answers["min_monthly_income_idr"], true);
    let r = Rules { min_monthly_income_idr: Some(7_500_001), ..Default::default() };
    let out = evaluate(&payslip(), &r, at(2026, 12, 11)).unwrap();
    assert_eq!(out.answers["min_monthly_income_idr"], false);
}

#[test]
fn tenure_boundary_counts_whole_months() {
    // Started 2024-01-15; on 2025-01-14 tenure is 11 whole months.
    let r = Rules { min_tenure_months: Some(12), ..Default::default() };
    let out = evaluate(&payslip(), &r, at(2025, 1, 14)).unwrap();
    assert_eq!(out.answers["min_tenure_months"], false);
    // On 2025-01-15 it is exactly 12 whole months.
    let out = evaluate(&payslip(), &r, at(2025, 1, 15)).unwrap();
    assert_eq!(out.answers["min_tenure_months"], true);
}

#[test]
fn arrears_and_employment_flags() {
    let mut r = payslip();
    r.has_loan_arrears = true;
    let rules = Rules { no_arrears: Some(true), ..Default::default() };
    let out = evaluate(&r, &rules, at(2026, 12, 11)).unwrap();
    assert_eq!(out.answers["no_arrears"], false);

    r.employment_status = EmploymentStatus::Student;
    let rules = Rules { employed: Some(true), ..Default::default() };
    let out = evaluate(&r, &rules, at(2026, 12, 11)).unwrap();
    assert_eq!(out.answers["employed"], false);

    r.employment_status = EmploymentStatus::SelfEmployed;
    let out = evaluate(&r, &rules, at(2026, 12, 11)).unwrap();
    assert_eq!(out.answers["employed"], true);
}

#[test]
fn income_band_boundaries() {
    assert_eq!(income_band(0), "<3jt");
    assert_eq!(income_band(2_999_999), "<3jt");
    assert_eq!(income_band(3_000_000), "3-5jt");
    assert_eq!(income_band(4_999_999), "3-5jt");
    assert_eq!(income_band(5_000_000), "5-10jt");
    assert_eq!(income_band(9_999_999), "5-10jt");
    assert_eq!(income_band(10_000_000), "10-20jt");
    assert_eq!(income_band(19_999_999), "10-20jt");
    assert_eq!(income_band(20_000_000), ">20jt");
    assert_eq!(income_band(250_000_000), ">20jt");
}

#[test]
fn raw_income_never_appears_in_outcome_json() {
    let out = evaluate(&payslip(), &rules(), at(2026, 12, 11)).unwrap();
    let json = serde_json::to_string(&out).unwrap();
    assert!(!json.contains("7500000"), "raw income leaked into outcome: {json}");
    assert!(!json.contains("PT Contoh"), "employer name leaked into outcome: {json}");
    assert!(json.contains("5-10jt"));
}

// --- caller keys ---

#[test]
fn self_only_key_refuses_delegated_caller() {
    assert!(matches!(
        self_only_key(Some(USER), true),
        Err(VaultError::DelegatedCallerNotAllowed)
    ));
    assert!(self_only_key(Some(USER), false).is_ok());
    assert!(matches!(self_only_key(None, false), Err(VaultError::NoCallingUser)));
}

#[test]
fn subject_key_allows_delegated_checker() {
    // A checker the customer granted CAN ask questions (delegated check).
    assert!(subject_key(Some(USER)).is_ok());
    assert!(matches!(subject_key(None), Err(VaultError::NoCallingUser)));
}

#[test]
fn record_key_is_hex_of_did() {
    assert_eq!(record_key(&[0xab, 0x01]), b"ab01".to_vec());
}
