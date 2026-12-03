//! Guards against loops: port of agent/guards.ts. A nudge is a note on the tool result that caused it; a stop
//! ends the run with one salvage call. Counters belong to the run and are not reset by navigation.
//!
//! The `Result` of a call crosses the WASM boundary as JSON (browser-control's protocol shape).

use serde::Serialize;
use serde_json::Value;

use crate::store_types::GuardState;

pub const REPEAT_WINDOW: usize = 6;
pub const REPEAT_LIMIT: usize = 3;
pub const NO_EFFECT_NUDGE: u32 = 2;
pub const NO_EFFECT_STOP: u32 = 3;
pub const ERROR_STOP: u32 = 5;

const NO_EFFECT_TOOLS: [&str; 5] = ["click", "set", "type", "press", "fill_form"];

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct GuardVerdict {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nudge: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stop: Option<String>,
    /// Which guard stopped the run.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guard: Option<&'static str>, // "errors" | "no_effect"
}

/// args.target ?? args.submit, as JSON text; null when the call has no target.
fn target_key(args: &Value) -> Option<String> {
    let target = args.get("target").filter(|v| !v.is_null()).or_else(|| args.get("submit")).filter(|v| !v.is_null())?;
    Some(serde_json::to_string(target).unwrap())
}

/// The signature of a call: tool, arguments (the agent's purpose left out) and what came of it.
pub fn signature(tool: &str, args: &Value, result: Option<&Value>, is_error: bool) -> String {
    let rest = match args.as_object() {
        Some(map) => {
            let mut rest = serde_json::Map::new();
            for (k, v) in map {
                if k != "intent" {
                    rest.insert(k.clone(), v.clone());
                }
            }
            serde_json::to_string(&rest).unwrap()
        }
        None => "{}".to_string(),
    };
    let outcome = match result {
        Some(r) => {
            if r.get("ok").and_then(Value::as_bool) == Some(true) {
                r.get("receipt")
                    .and_then(|rc| rc.get("effect"))
                    .and_then(|e| e.get("verdict"))
                    .and_then(Value::as_str)
                    .unwrap_or("ok")
                    .to_string()
            } else {
                r.get("error")
                    .and_then(|e| e.get("code"))
                    .and_then(Value::as_str)
                    .unwrap_or("error")
                    .to_string()
            }
        }
        None => {
            if is_error {
                "error".to_string()
            } else {
                "ok".to_string()
            }
        }
    };
    format!("{tool} {rest} \u{2192} {outcome}")
}

#[derive(Clone, Debug, Default)]
pub struct Guards {
    pub state: GuardState,
}

impl Guards {
    pub fn new(state: GuardState) -> Self {
        Guards { state }
    }

    /// Records one call's outcome and says whether to nudge or stop.
    pub fn record(&mut self, tool: &str, args: &Value, result: Option<&Value>, is_error: bool) -> GuardVerdict {
        let s = &mut self.state;
        let sig = signature(tool, args, result, is_error);
        s.recent.push(sig.clone());
        if s.recent.len() > REPEAT_WINDOW {
            s.recent.drain(..s.recent.len() - REPEAT_WINDOW);
        }
        s.errors_in_row = if is_error { s.errors_in_row + 1 } else { 0 };
        if s.errors_in_row >= ERROR_STOP {
            return GuardVerdict { stop: Some(format!("{ERROR_STOP} calls in a row failed.")), guard: Some("errors"), ..Default::default() };
        }

        let key = if NO_EFFECT_TOOLS.contains(&tool) { target_key(args) } else { None };
        let no_effect = result.is_some_and(|r| {
            r.get("ok").and_then(Value::as_bool) == Some(true)
                && r
                    .get("receipt")
                    .and_then(|rc| rc.get("effect"))
                    .and_then(|e| e.get("verdict"))
                    .and_then(Value::as_str)
                    == Some("none")
                && r
                    .get("receipt")
                    .and_then(|rc| rc.get("postcondition"))
                    .and_then(|p| p.get("status"))
                    .and_then(Value::as_str)
                    != Some("met")
        });
        if let (Some(key), true) = (key, no_effect) {
            let count = s.no_effect.get(&key).copied().unwrap_or(0) + 1;
            s.no_effect.insert(key, count);
            if count >= NO_EFFECT_STOP {
                return GuardVerdict {
                    stop: Some(format!("{tool} on the same target had no effect {count} times.")),
                    guard: Some("no_effect"),
                    ..Default::default()
                };
            }
            if count >= NO_EFFECT_NUDGE {
                let signals = result
                    .and_then(|r| r.get("receipt"))
                    .and_then(|rc| rc.get("effect"))
                    .and_then(|e| e.get("signals"))
                    .and_then(Value::as_array)
                    .map(|a| {
                        a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" \u{b7} ")
                    })
                    .filter(|j| !j.is_empty())
                    .unwrap_or_else(|| "no signal".to_string());
                return GuardVerdict {
                    nudge: Some(format!(
                        "{tool} on this target had no effect {count} times ({signals}). Try another way, or ask the user."
                    )),
                    ..Default::default()
                };
            }
        }
        let repeats = s.recent.iter().filter(|r| **r == sig).count();
        if repeats >= REPEAT_LIMIT {
            return GuardVerdict {
                nudge: Some(format!(
                    "you made the same call with the same outcome {repeats} times in your last {REPEAT_WINDOW} calls. Try something else, or ask the user."
                )),
                ..Default::default()
            };
        }
        GuardVerdict::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ok_result(verdict: &str) -> Value {
        json!({
            "ok": true,
            "text": "n",
            "receipt": {
                "action": "click",
                "mechanism": "pointer",
                "dispatched": true,
                "effect": { "verdict": verdict, "signals": ["1 mutation"] },
            },
        })
    }

    #[test]
    fn signature_leaves_out_the_intent_and_reads_the_outcome() {
        let args = json!({"target": {"ref": "a1"}, "intent": "buy the thing"});
        assert_eq!(signature("click", &args, Some(&ok_result("changed")), false), "click {\"target\":{\"ref\":\"a1\"}} \u{2192} changed");
        assert_eq!(signature("click", &args, None, false), "click {\"target\":{\"ref\":\"a1\"}} \u{2192} ok");
        let err = json!({"ok": false, "text": "error NOT_VISIBLE", "error": {"code": "NOT_VISIBLE", "message": "", "delivered": false, "hint": ""}});
        assert_eq!(signature("click", &args, Some(&err), true), "click {\"target\":{\"ref\":\"a1\"}} \u{2192} NOT_VISIBLE");
        assert_eq!(signature("click", &args, None, true), "click {\"target\":{\"ref\":\"a1\"}} \u{2192} error");
    }

    #[test]
    fn nudges_after_the_same_call_and_outcome_three_times_in_six() {
        let mut guards = Guards::default();
        let args = json!({"name": "Checkout"});
        let found_nothing = json!({"ok": true, "text": "nothing"});
        assert_eq!(guards.record("find", &args, Some(&found_nothing), false), GuardVerdict::default());
        assert_eq!(guards.record("find", &args, Some(&found_nothing), false), GuardVerdict::default());
        let verdict = guards.record("find", &args, Some(&found_nothing), false);
        assert_eq!(
            verdict.nudge.as_deref(),
            Some("you made the same call with the same outcome 3 times in your last 6 calls. Try something else, or ask the user.")
        );
        assert_eq!(verdict.stop, None);
    }

    #[test]
    fn nudges_at_two_no_effect_actions_on_a_target_and_stops_at_three() {
        let mut guards = Guards::default();
        let args = json!({"target": {"ref": "a1"}});
        let no_effect = json!({
            "ok": true,
            "text": "n",
            "receipt": { "action": "click", "mechanism": "pointer", "dispatched": true, "effect": { "verdict": "none", "signals": [] } },
        });
        assert_eq!(guards.record("click", &args, Some(&no_effect), false), GuardVerdict::default());
        let second = guards.record("click", &args, Some(&no_effect), false);
        assert_eq!(
            second.nudge.as_deref(),
            Some("click on this target had no effect 2 times (no signal). Try another way, or ask the user.")
        );
        let third = guards.record("click", &args, Some(&no_effect), false);
        assert_eq!(third.stop.as_deref(), Some("click on the same target had no effect 3 times."));
        assert_eq!(third.guard, Some("no_effect"));
    }

    #[test]
    fn a_met_postcondition_is_not_no_effect() {
        let mut guards = Guards::default();
        let args = json!({"target": {"ref": "a1"}});
        let met = json!({
            "ok": true,
            "text": "m",
            "receipt": {
                "action": "click",
                "mechanism": "pointer",
                "dispatched": true,
                "effect": { "verdict": "none", "signals": [] },
                "postcondition": { "status": "met" },
            },
        });
        for _ in 0..4 {
            guards.record("click", &args, Some(&met), false);
        }
        // The no-effect counter never moved (the repeat guard may still nudge: the calls look alike).
        assert!(guards.state.no_effect.is_empty());
    }

    #[test]
    fn stops_after_five_errors_in_a_row() {
        let mut guards = Guards::default();
        for id in ["a", "b", "c", "d"] {
            let args = json!({"target": {"ref": id}});
            assert_eq!(guards.record("click", &args, None, true), GuardVerdict::default());
        }
        let args = json!({"target": {"ref": "e"}});
        let verdict = guards.record("click", &args, None, true);
        assert_eq!(verdict.stop.as_deref(), Some("5 calls in a row failed."));
        assert_eq!(verdict.guard, Some("errors"));
    }

    #[test]
    fn a_success_resets_the_error_count() {
        let mut guards = Guards::default();
        let args = json!({});
        for _ in 0..4 {
            guards.record("click", &args, None, true);
        }
        guards.record("click", &args, Some(&ok_result("changed")), false);
        let verdict = guards.record("click", &args, None, true);
        // One error after a success is not the error guard (the repeat guard may still nudge).
        assert_eq!(verdict.stop, None);
        assert_eq!(verdict.guard, None);
        assert_eq!(guards.state.errors_in_row, 1);
    }
}
