//! Verification debt: port of agent/completion.ts. The agent must not claim success for an action whose outcome
//! it has not seen. An action's result normally shows the page after it (observe: 'diff'), so debt arises only
//! when the result does not show what the action did, and only evidence about the tab afterwards clears it.
//!
//! The `Result` of a call crosses the WASM boundary as JSON (browser-control's protocol shape).

use serde_json::Value;

use crate::store_types::{DebtItem, DebtState};

/// Page actions that create verification debt (agent/tools.ts PAGE_ACTIONS).
pub const PAGE_ACTIONS: [&str; 10] = [
    "click", "set", "fill_form", "type", "press", "hover", "scroll", "navigate", "handle_dialog", "upload",
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DebtEntry {
    pub item: DebtItem,
    /// The tab's revision when the action's result was read; a later page state must be newer.
    pub rev: u64,
}

/// Whether a page action's result leaves its outcome unseen.
pub fn creates_debt(tool: &str, result: Option<&Value>) -> bool {
    let Some(result) = result else { return false };
    if !PAGE_ACTIONS.contains(&tool) {
        return false;
    }
    let receipt = result.get("receipt");
    if result.get("ok").and_then(Value::as_bool) != Some(true) {
        let delivered = result.get("error").and_then(|e| e.get("delivered"));
        return delivered == Some(&Value::Bool(true)) || delivered == Some(&Value::String("unknown".to_string()));
    }
    if receipt.and_then(|r| r.get("dispatched")).and_then(Value::as_str) == Some("unknown") {
        return true;
    }
    if result.get("pageError").is_some_and(|e| !e.is_null())
        || result.get("pending").and_then(Value::as_array).is_some_and(|p| !p.is_empty())
    {
        return true;
    }
    let postcondition_met = receipt
        .and_then(|r| r.get("postcondition"))
        .and_then(|p| p.get("status"))
        .and_then(Value::as_str)
        == Some("met");
    if let Some(r) = receipt {
        let verdict = r.get("effect").and_then(|e| e.get("verdict")).and_then(Value::as_str);
        if (verdict == Some("none") || verdict == Some("unattributable")) && !postcondition_met {
            return true;
        }
        if r.get("postcondition").and_then(|p| p.get("status")).and_then(Value::as_str) == Some("unmet") {
            return true;
        }
    }
    false
}

/// A label for the refusal and the final answer: "click button «Submit» on tab 12".
pub fn debt_label(tool: &str, result: Option<&Value>, tab_id: u64) -> String {
    let target = result
        .and_then(|r| r.get("receipt"))
        .and_then(|rc| rc.get("target"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| {
            result
                .and_then(|r| r.get("error"))
                .and_then(|e| e.get("code"))
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_default();
    if target.is_empty() {
        format!("{tool} on tab {tab_id}")
    } else {
        format!("{tool} {target} on tab {tab_id}")
    }
}

/// Whether a later result on the tab is evidence of its state after the action.
pub fn clears_debt(tool: &str, result: &Value, item: &DebtEntry) -> bool {
    if result.get("ok").and_then(Value::as_bool) != Some(true)
        || result.get("pageError").is_some_and(|e| !e.is_null())
    {
        return false;
    }
    let page = result.get("page");
    let page_tab = page.and_then(|p| p.get("tabId")).and_then(Value::as_u64);
    if ["snapshot", "find", "read", "screenshot"].contains(&tool) {
        // A read of the same tab that succeeds takes a new capture after any dispatched action.
        return page_tab.unwrap_or(item.item.tab_id) == item.item.tab_id;
    }
    if tool == "wait" {
        let met = result.get("data").and_then(|d| d.get("met")).and_then(Value::as_str);
        if met.is_some() && met != Some("time") {
            return page_tab.unwrap_or(item.item.tab_id) == item.item.tab_id;
        }
    }
    if let Some(p) = page {
        let changed = p.get("changed").and_then(Value::as_str);
        let rev = p.get("rev").and_then(Value::as_u64);
        if p.get("tabId").and_then(Value::as_u64) == Some(item.item.tab_id)
            && (changed == Some("diff") || changed == Some("full"))
            && rev.is_some_and(|rev| rev > item.rev)
        {
            return true;
        }
    }
    result
        .get("receipt")
        .and_then(|r| r.get("postcondition"))
        .and_then(|p| p.get("status"))
        .and_then(Value::as_str)
        == Some("met")
        && page_tab == Some(item.item.tab_id)
}

/// The refusal of done(success) while debt is left.
pub fn refusal(open: &[DebtEntry]) -> String {
    let which = if open.len() == 1 { "this action" } else { "these actions" };
    let labels = open.iter().map(|d| d.item.label.as_str()).collect::<Vec<_>>().join("; ");
    format!(
        "refused: you have not seen the result of {which}: {labels}. Observe the page (snapshot, find or read) to verify, then call done again, or call done with \"partial\"."
    )
}

/// The lines the final answer adds for actions that can never be verified.
pub fn unverified_lines(items: &[DebtEntry]) -> Vec<String> {
    items
        .iter()
        .filter(|d| d.item.state == DebtState::Unverifiable)
        .map(|d| format!("{}: not verified, the tab closed.", d.item.label))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page(rev: u64, changed: &str) -> Value {
        json!({ "tabId": 1, "url": "https://x/", "title": "X", "rev": rev, "changed": changed })
    }

    fn receipt(extra: Value) -> Value {
        let mut r = json!({
            "action": "click",
            "mechanism": "pointer",
            "dispatched": true,
            "effect": { "verdict": "changed", "signals": ["1 mutation"] },
        });
        for (k, v) in extra.as_object().unwrap() {
            r.as_object_mut().unwrap().insert(k.clone(), v.clone());
        }
        r
    }

    fn ok(extra: Value) -> Value {
        let mut r = json!({ "ok": true, "text": "x" });
        for (k, v) in extra.as_object().unwrap() {
            r.as_object_mut().unwrap().insert(k.clone(), v.clone());
        }
        r
    }

    fn failed(code: &str, extra: Value) -> Value {
        let mut error = json!({ "code": code, "message": code, "delivered": false, "hint": "" });
        for (k, v) in extra.as_object().unwrap() {
            error.as_object_mut().unwrap().insert(k.clone(), v.clone());
        }
        json!({ "ok": false, "text": format!("error {code}\n{code}"), "error": error })
    }

    fn item() -> DebtEntry {
        DebtEntry {
            item: DebtItem { tool_call_id: "a".to_string(), tab_id: 1, state: DebtState::Open, label: "click".to_string() },
            rev: 3,
        }
    }

    #[test]
    fn what_creates_debt() {
        let no_effect = ok(json!({ "receipt": receipt(json!({ "effect": { "verdict": "none", "signals": [] } })), "page": page(3, "none") }));
        let cases: Vec<(&str, Value, bool)> = vec![
            // (tool, result, debt)
            ("click", ok(json!({ "receipt": receipt(json!({})), "page": page(4, "diff") })), false),
            ("click", no_effect, true),
            ("click", ok(json!({ "receipt": receipt(json!({ "effect": { "verdict": "none", "signals": [] }, "postcondition": { "status": "met" } })) })), false),
            ("click", ok(json!({ "receipt": receipt(json!({ "effect": { "verdict": "unattributable", "signals": [] } })) })), true),
            ("set", ok(json!({ "receipt": receipt(json!({ "postcondition": { "status": "unmet" } })) })), true),
            ("press", ok(json!({ "receipt": receipt(json!({ "dispatched": "unknown" })) })), true),
            ("click", failed("INTERCEPTED", json!({ "delivered": true })), true),
            ("click", failed("NOT_VISIBLE", json!({})), false),
            ("click", ok(json!({ "receipt": receipt(json!({})), "pageError": { "code": "CAPTURE_FAILED", "message": "", "delivered": false, "hint": "" } })), true),
            ("click", ok(json!({ "receipt": receipt(json!({})), "pending": [{ "kind": "dialog", "detail": "x" }] })), true),
            ("tabs", ok(json!({})), false),
        ];
        for (tool, result, debt) in &cases {
            assert_eq!(creates_debt(tool, Some(result)), *debt, "{tool}");
        }
        assert_eq!(creates_debt("click", None), false);
    }

    #[test]
    fn what_clears_debt() {
        let item = item();
        assert!(clears_debt("snapshot", &ok(json!({ "page": page(4, "full") })), &item));
        assert!(clears_debt("scroll", &ok(json!({ "receipt": receipt(json!({})), "page": page(4, "diff") })), &item));
        assert!(!clears_debt("scroll", &ok(json!({ "receipt": receipt(json!({})), "page": page(3, "diff") })), &item));
        assert!(clears_debt("wait", &ok(json!({ "data": { "met": "text" } })), &item));
        assert!(!clears_debt("wait", &ok(json!({ "data": { "met": "time" } })), &item));
        assert!(!clears_debt("snapshot", &failed("MODAL_PENDING", json!({})), &item));
        assert!(!clears_debt("snapshot", &ok(json!({ "page": { "tabId": 2, "url": "https://x/", "title": "X", "rev": 4, "changed": "full" } })), &item));
    }

    #[test]
    fn labels_a_debt_for_the_refusal() {
        let with_target = ok(json!({ "receipt": { "target": "button \u{ab}Submit\u{bb}" } }));
        assert_eq!(debt_label("click", Some(&with_target), 12), "click button \u{ab}Submit\u{bb} on tab 12");
        let err = failed("INTERCEPTED", json!({}));
        assert_eq!(debt_label("click", Some(&err), 12), "click INTERCEPTED on tab 12");
        assert_eq!(debt_label("click", None, 12), "click on tab 12");
    }

    #[test]
    fn the_refusal_and_the_unverified_lines() {
        let mut one = item();
        one.item.label = "click on tab 1".to_string();
        let mut two = item();
        two.item.label = "set on tab 1".to_string();
        assert_eq!(
            refusal(std::slice::from_ref(&one)),
            "refused: you have not seen the result of this action: click on tab 1. Observe the page (snapshot, find or read) to verify, then call done again, or call done with \"partial\"."
        );
        assert!(refusal(&[one.clone(), two.clone()]).starts_with("refused: you have not seen the result of these actions: click on tab 1; set on tab 1."));
        assert_eq!(unverified_lines(&[one.clone(), two.clone()]), Vec::<String>::new());
        two.item.state = DebtState::Unverifiable;
        assert_eq!(unverified_lines(&[one, two]), vec!["set on tab 1: not verified, the tab closed.".to_string()]);
    }
}
