//! Session token log: port of src/raya/token-log.ts.
//!
//! The snapshot result carries each step's savings (TokenSavings); TokenLog accumulates them per session, with a
//! JSON round-trip so the log can persist to storage. The shape is the same plain data as the TypeScript version.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::tokens::{saved_pct, TokenSavings};

/// One step's numbers. Step numbers are 1-based, in record order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepRecord {
    pub step: u64,
    pub sent: u64,
    pub full: u64,
    pub saved: u64,
    pub saved_pct: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TokenTotals {
    pub steps: u64,
    pub sent: u64,
    /// What the same steps would have cost as full outlines.
    pub full: u64,
    pub saved: u64,
    /// Whole-percent share saved overall (0 when nothing was recorded).
    pub saved_pct: u64,
}

/// A run longer than this has bigger problems than its log; the oldest steps drop out of the detail list.
const MAX_STEPS: usize = 1_000;

#[derive(Debug, Default)]
pub struct TokenLog {
    steps: Vec<StepRecord>,
}

impl TokenLog {
    pub fn new() -> Self {
        Self::default()
    }

    /// Parses a stored JSON array of records. Malformed entries are sanitized, never fatal.
    pub fn from_json(json: &str) -> Self {
        let mut log = TokenLog::new();
        let Ok(Value::Array(items)) = serde_json::from_str::<Value>(json) else {
            return log;
        };
        for item in items {
            log.push(sanitize(&item));
        }
        log
    }

    pub fn size(&self) -> usize {
        self.steps.len()
    }

    /// Adds one step from a snapshot result's tokens field and returns the stored record.
    pub fn record(&mut self, tokens: &TokenSavings) -> StepRecord {
        let raw = serde_json::json!({
            "sent": tokens.sent,
            "full": tokens.full,
        });
        self.push(sanitize(&raw))
    }

    pub fn totals(&self) -> TokenTotals {
        let sent: u64 = self.steps.iter().map(|s| s.sent).sum();
        let full: u64 = self.steps.iter().map(|s| s.full).sum();
        let saved = full - sent;
        TokenTotals {
            steps: self.steps.len() as u64,
            sent,
            full,
            saved,
            saved_pct: saved_pct(saved, full),
        }
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(&self.steps).expect("StepRecord serializes")
    }

    fn push(&mut self, record: StepRecord) -> StepRecord {
        let step = if record.step > 0 { record.step } else { self.steps.last().map_or(1, |s| s.step + 1) };
        let next = StepRecord { step, ..record };
        self.steps.push(next.clone());
        if self.steps.len() > MAX_STEPS {
            self.steps.remove(0);
        }
        next
    }
}

fn non_negative_int(value: &Value) -> u64 {
    value.as_f64().filter(|v| v.is_finite() && *v > 0.0).map_or(0, |v| v.round() as u64)
}

/// Coerces anything (a tokens field, a stored record, garbage) into a sane record.
fn sanitize(input: &Value) -> StepRecord {
    let sent = non_negative_int(&input["sent"]);
    let full = non_negative_int(&input["full"]).max(sent);
    let saved = full - sent;
    StepRecord {
        step: non_negative_int(&input["step"]),
        sent,
        full,
        saved,
        saved_pct: saved_pct(saved, full),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full_step(n: u64) -> TokenSavings {
        TokenSavings { sent: n, full: n, saved: 0, saved_pct: 0 }
    }

    #[test]
    fn numbers_steps_in_order_and_totals_the_savings() {
        let mut log = TokenLog::new();
        assert_eq!(log.record(&full_step(400)).step, 1);
        assert_eq!(log.record(&full_step(400)).step, 2);
        let diff_step = TokenSavings { sent: 50, full: 400, saved: 350, saved_pct: 88 };
        assert_eq!(log.record(&diff_step).step, 3);
        assert_eq!(log.totals(), TokenTotals { steps: 3, sent: 850, full: 1200, saved: 350, saved_pct: 29 });
    }

    #[test]
    fn is_empty_for_nothing_recorded() {
        assert_eq!(TokenLog::new().totals(), TokenTotals { steps: 0, sent: 0, full: 0, saved: 0, saved_pct: 0 });
    }

    #[test]
    fn round_trips_through_json_for_storage() {
        let mut log = TokenLog::new();
        log.record(&full_step(400));
        log.record(&TokenSavings { sent: 50, full: 400, saved: 350, saved_pct: 88 });
        let mut restored = TokenLog::from_json(&log.to_json());
        assert_eq!(restored.totals(), log.totals());
        assert_eq!(restored.record(&full_step(10)).step, 3);
    }

    #[test]
    fn sanitizes_garbage_instead_of_throwing() {
        let log = TokenLog::from_json(r#"["not a record", {"sent": "x"}, null, {"sent": 60, "full": 40}]"#);
        assert_eq!(log.size(), 4);
        // full is raised to at least sent, so saved is never negative.
        assert_eq!(log.to_json(), serde_json::to_string(&[
            StepRecord { step: 1, sent: 0, full: 0, saved: 0, saved_pct: 0 },
            StepRecord { step: 2, sent: 0, full: 0, saved: 0, saved_pct: 0 },
            StepRecord { step: 3, sent: 0, full: 0, saved: 0, saved_pct: 0 },
            StepRecord { step: 4, sent: 60, full: 60, saved: 0, saved_pct: 0 },
        ]).unwrap());
    }

    #[test]
    fn treats_a_non_array_stored_value_as_an_empty_log() {
        assert_eq!(TokenLog::from_json(r#"{"nope": true}"#).size(), 0);
        assert_eq!(TokenLog::from_json("not json").size(), 0);
    }

    #[test]
    fn caps_the_detail_list_and_drops_the_oldest_steps() {
        let mut log = TokenLog::new();
        for _ in 0..1_001 {
            log.record(&TokenSavings { sent: 1, full: 2, saved: 1, saved_pct: 50 });
        }
        assert_eq!(log.size(), 1_000);
        assert_eq!(log.totals().steps, 1_000);
    }
}
