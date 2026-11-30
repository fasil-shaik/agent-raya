//! Port of the pure parts of src/agent/records.ts: the note label, and the derivation of a reply's open calls.
//! `RunWriter` itself is storage I/O and stays in the glue layer.

use std::collections::HashSet;

use serde_json::{Map, Value};

use crate::store_types::{Entry, EntryBody, MessagePart, Role};

/// The fixed label of a note from the extension.
pub const NOTE_LABEL: &str = "[Nanobrowser note:";

/// A note: the extension's own words, in its own part, opened by the label and closed by its bracket.
pub fn note(text: &str) -> String {
    format!("{} {}]", NOTE_LABEL, text)
}

/**
 * The structured result kept with a tool result: everything the loop's code reads (verification debt, the activity
 * block, the ledger), without the bulk the model already has as text (outlines, screenshots).
 */
pub fn stored_result(result: &Value) -> Value {
    let lean = match result.get("data") {
        Some(Value::Object(map)) => Some(Value::Object(
            map.iter()
                .filter(|(k, _)| k.as_str() != "base64" && k.as_str() != "snapshot")
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect(),
        )),
        other => other.cloned(),
    };
    let mut out = Map::new();
    out.insert("ok".to_string(), result.get("ok").cloned().unwrap_or(Value::Null));
    if let Some(e) = result.get("error") {
        out.insert("error".to_string(), e.clone());
    }
    if let Some(r) = result.get("receipt") {
        out.insert("receipt".to_string(), r.clone());
    }
    if let Some(p) = result.get("page") {
        let mut page = Map::new();
        for k in ["tabId", "url", "title", "rev", "changed"] {
            if let Some(v) = p.get(k) {
                page.insert(k.to_string(), v.clone());
            }
        }
        out.insert("page".to_string(), Value::Object(page));
    }
    for k in ["pageError", "pending"] {
        if let Some(v) = result.get(k) {
            out.insert(k.to_string(), v.clone());
        }
    }
    if let Some(l) = lean {
        out.insert("data".to_string(), l);
    }
    Value::Object(out)
}

pub struct OpenCall {
    pub tool_call_id: String,
    pub tool_name: String,
    pub has_intent: bool,
}

/// The calls of a reply with no result yet (for restore), in their order.
pub fn open_calls(branch: &[Entry]) -> Vec<OpenCall> {
    let mut answered = HashSet::new();
    let mut intents = HashSet::new();
    for e in branch {
        match &e.body {
            EntryBody::Intent { tool_call_id, .. } => {
                intents.insert(tool_call_id.clone());
            }
            EntryBody::Message { message, .. } if message.role == Role::Tool => {
                for p in &message.parts {
                    if let MessagePart::ToolResult { tool_call_id, .. } = p {
                        answered.insert(tool_call_id.clone());
                    }
                }
            }
            _ => {}
        }
    }
    let last_reply = branch.iter().rev().find(|e| {
        matches!(&e.body, EntryBody::Message { message, .. } if message.role == Role::Assistant)
    });
    let Some(last_reply) = last_reply else {
        return Vec::new();
    };
    last_reply
        .message()
        .unwrap()
        .parts
        .iter()
        .filter_map(|p| match p {
            MessagePart::ToolCall {
                tool_call_id,
                tool_name,
                ..
            } if !answered.contains(tool_call_id) => Some(OpenCall {
                tool_call_id: tool_call_id.clone(),
                tool_name: tool_name.clone(),
                has_intent: intents.contains(tool_call_id),
            }),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    use crate::store_types::{Entry, EntryBody, MessagePart, StoredMessage};

    fn entry(body: EntryBody) -> Entry {
        use std::sync::atomic::{AtomicU64, Ordering};
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        Entry {
            id: format!("e{}", COUNTER.fetch_add(1, Ordering::Relaxed) + 1),
            parent_id: None,
            conversation_id: "c".to_string(),
            at: String::new(),
            body,
        }
    }

    fn assistant(calls: &[(&str, &str)]) -> Entry {
        entry(EntryBody::Message {
            message: StoredMessage {
                role: Role::Assistant,
                parts: calls
                    .iter()
                    .map(|(id, tool)| MessagePart::ToolCall {
                        tool_call_id: id.to_string(),
                        tool_name: tool.to_string(),
                        input: json!({}),
                        provider_options: None,
                    })
                    .collect(),
            },
            result: None,
            app_owned: None,
            meta: None,
        })
    }

    #[test]
    fn note_is_opened_by_the_label() {
        assert_eq!(note("x y"), "[Nanobrowser note: x y]");
    }

    #[test]
    fn stored_result_drops_screenshot_bytes_and_outlines() {
        let lean = stored_result(&json!({
            "ok": true,
            "text": "x",
            "page": { "tabId": 1, "url": "u", "title": "t", "rev": 3, "changed": "full", "snapshot": "BIG" },
            "data": { "base64": "AAAA", "width": 10, "snapshot": "BIG" }
        }));
        let s = serde_json::to_string(&lean).unwrap();
        assert!(!s.contains("BIG"));
        assert!(!s.contains("AAAA"));
        assert_eq!(
            lean["page"],
            json!({ "tabId": 1, "url": "u", "title": "t", "rev": 3, "changed": "full" })
        );
    }

    #[test]
    fn open_calls_finds_the_unanswered_calls_of_the_last_reply() {
        let branch = vec![
            assistant(&[("a", "snapshot"), ("b", "click"), ("c", "click")]),
            entry(EntryBody::Intent {
                tool_call_id: "a".to_string(),
                tool: "snapshot".to_string(),
                args: json!({}),
            }),
            entry(EntryBody::Message {
                message: StoredMessage {
                    role: Role::Tool,
                    parts: vec![MessagePart::ToolResult {
                        tool_call_id: "a".to_string(),
                        tool_name: "snapshot".to_string(),
                        text: "ok".to_string(),
                        is_error: false,
                    }],
                },
                result: None,
                app_owned: None,
                meta: None,
            }),
            entry(EntryBody::Intent {
                tool_call_id: "b".to_string(),
                tool: "click".to_string(),
                args: json!({}),
            }),
        ];
        let open = open_calls(&branch);
        assert_eq!(
            open.iter()
                .map(|c| (c.tool_call_id.as_str(), c.tool_name.as_str(), c.has_intent))
                .collect::<Vec<_>>(),
            [("b", "click", true), ("c", "click", false)]
        );
        assert!(open_calls(&branch[..0]).is_empty());
    }
}
