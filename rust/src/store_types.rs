//! Port of src/store/types.ts: what the extension stores. Plain JSON, with the same field names and `type` tags
//! as the TypeScript shapes, so a stored conversation deserializes as it is.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    #[default]
    User,
    Assistant,
    Tool,
}

/// Content attached to a user message: page-like data inside the boundary, which context management may replace
/// with a stub. The user's own words are never attached content.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AttachedKind {
    Outline,
    File,
    Selection,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Attached {
    pub kind: AttachedKind,
    /// For the stub and the panel: a tab and revision, a file name.
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum MessagePart {
    #[serde(rename = "text")]
    Text {
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        attached: Option<Attached>,
    },
    /// `note` is the fixed line sent before the image.
    #[serde(rename = "image")]
    Image {
        data: String,
        #[serde(rename = "mediaType")]
        media_type: String,
        note: String,
        /// A small JPEG data URL, for the panel only; never sent to the model.
        #[serde(skip_serializing_if = "Option::is_none")]
        thumb: Option<String>,
    },
    #[serde(rename = "tool-call")]
    ToolCall {
        #[serde(rename = "toolCallId")]
        tool_call_id: String,
        #[serde(rename = "toolName")]
        tool_name: String,
        #[serde(default)]
        input: Value,
        /// Sent back with the call in history (Gemini 3's thought signature).
        #[serde(rename = "providerOptions", skip_serializing_if = "Option::is_none")]
        provider_options: Option<Value>,
    },
    #[serde(rename = "tool-result")]
    ToolResult {
        #[serde(rename = "toolCallId")]
        tool_call_id: String,
        #[serde(rename = "toolName")]
        tool_name: String,
        text: String,
        #[serde(rename = "isError")]
        is_error: bool,
    },
    /// A file the user attached, stored as a blob with the conversation.
    #[serde(rename = "attachment")]
    Attachment {
        id: String,
        name: String,
        #[serde(rename = "mimeType")]
        mime_type: String,
        size: i64,
        #[serde(skip_serializing_if = "Option::is_none")]
        inlined: Option<bool>,
    },
    /// Text the user selected on a page and sent with "Ask Nanobrowser about this".
    #[serde(rename = "selection")]
    Selection {
        text: String,
        url: String,
        title: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        inlined: Option<bool>,
    },
}

impl MessagePart {
    pub fn tool_call_id(&self) -> Option<&str> {
        match self {
            MessagePart::ToolCall { tool_call_id, .. } | MessagePart::ToolResult { tool_call_id, .. } => {
                Some(tool_call_id)
            }
            _ => None,
        }
    }
}

/// A message as stored. A tool result is one message per call.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct StoredMessage {
    pub role: Role,
    #[serde(default)]
    pub parts: Vec<MessagePart>,
}

/// A note or the page header from the extension; never the user's words.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AppOwnedKind {
    Notice,
    Header,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppOwned {
    pub kind: AppOwnedKind,
}

/// One line of the action ledger, written by code.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LedgerKind {
    Action,
    Read,
    Write,
    Declined,
    Blocked,
    Handover,
    File,
    Visit,
    Merged,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LedgerLine {
    pub turn: i64,
    #[serde(rename = "tabId", skip_serializing_if = "Option::is_none")]
    pub tab_id: Option<i64>,
    pub kind: LedgerKind,
    pub text: String,
    #[serde(rename = "toolCallId", skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum EntryBody {
    #[serde(rename = "message", rename_all = "camelCase")]
    Message {
        message: StoredMessage,
        /// For a tool result: the layer's structured result, beside the text the model saw.
        #[serde(skip_serializing_if = "Option::is_none")]
        result: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        app_owned: Option<AppOwned>,
        #[serde(skip_serializing_if = "Option::is_none")]
        meta: Option<Value>,
    },
    #[serde(rename = "ui", rename_all = "camelCase")]
    Ui { kind: String, data: Value },
    #[serde(rename = "intent", rename_all = "camelCase")]
    Intent {
        tool_call_id: String,
        tool: String,
        #[serde(default)]
        args: Value,
    },
    #[serde(rename = "context_edit", rename_all = "camelCase")]
    ContextEdit { target_id: String, replacement: Option<String> },
    #[serde(rename = "compaction", rename_all = "camelCase")]
    Compaction {
        ledger: Vec<LedgerLine>,
        summary: Option<String>,
        first_kept_id: String,
        /// After a shortening: tool results of the recent part up to this entry are cut to 2,000 characters.
        #[serde(skip_serializing_if = "Option::is_none")]
        cut_up_to: Option<String>,
        tokens_before: i64,
        tokens_after: i64,
    },
    /// Written by older versions; nothing reads it.
    #[serde(rename = "model_change", rename_all = "camelCase")]
    ModelChange { model: Value },
    #[serde(rename = "mode_change", rename_all = "camelCase")]
    ModeChange { mode: String },
}

/// An entry of a conversation's append-only tree.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    #[serde(rename = "parentId")]
    pub parent_id: Option<String>,
    #[serde(rename = "conversationId")]
    pub conversation_id: String,
    pub at: String,
    #[serde(flatten)]
    pub body: EntryBody,
}

impl Entry {
    pub fn message(&self) -> Option<&StoredMessage> {
        match &self.body {
            EntryBody::Message { message, .. } => Some(message),
            _ => None,
        }
    }

    pub fn app_owned(&self) -> Option<AppOwned> {
        match &self.body {
            EntryBody::Message { app_owned, .. } => *app_owned,
            _ => None,
        }
    }

    /// For a tool result entry: the layer's structured result.
    pub fn result(&self) -> Option<&Value> {
        match &self.body {
            EntryBody::Message { result, .. } => result.as_ref(),
            _ => None,
        }
    }

    pub fn context_edit(&self) -> Option<(&str, Option<&str>)> {
        match &self.body {
            EntryBody::ContextEdit { target_id, replacement } => {
                Some((target_id, replacement.as_deref()))
            }
            _ => None,
        }
    }

    pub fn compaction(
        &self,
    ) -> Option<(&[LedgerLine], Option<&str>, &str, Option<&str>)> {
        match &self.body {
            EntryBody::Compaction {
                ledger,
                summary,
                first_kept_id,
                cut_up_to,
                ..
            } => Some((
                ledger,
                summary.as_deref(),
                first_kept_id,
                cut_up_to.as_deref(),
            )),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input: i64,
    pub output: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    /// Reasoning tokens, counted inside `output`; recorded, not shown.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<i64>,
    /// Only when the provider reports it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cost: Option<f64>,
}

/// The guards' counters for a run (store/types.ts GuardState).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuardState {
    /// Recent calls as "tool args -> outcome" signatures, newest last.
    pub recent: Vec<String>,
    /// Effect-less actions per target.
    pub no_effect: std::collections::BTreeMap<String, u32>,
    pub errors_in_row: u32,
    /// Plain-text endings after a mutation, and refusals of done(success) in a row.
    pub plain_endings: u32,
    pub done_refusals: u32,
}

/// One action whose outcome the agent has not seen (store/types.ts DebtItem).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebtItem {
    pub tool_call_id: String,
    pub tab_id: u64,
    pub state: DebtState,
    /// For the refusal and the final answer: what the action was.
    pub label: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DebtState {
    Open,
    Unverifiable,
}

/// The most of the user's custom instructions a prompt carries (store/types.ts).
pub const CUSTOM_INSTRUCTIONS_MAX: usize = 1500;

pub const ZERO_USAGE: Usage = Usage {
    input: 0,
    output: 0,
    cache_read: 0,
    cache_write: 0,
    reasoning: None,
    cost: None,
};

pub fn add_usage(a: &Usage, b: &Usage) -> Usage {
    let cost = if a.cost.is_some() || b.cost.is_some() {
        Some(a.cost.unwrap_or(0.0) + b.cost.unwrap_or(0.0))
    } else {
        None
    };
    let reasoning = a.reasoning.unwrap_or(0) + b.reasoning.unwrap_or(0);
    Usage {
        input: a.input + b.input,
        output: a.output + b.output,
        cache_read: a.cache_read + b.cache_read,
        cache_write: a.cache_write + b.cache_write,
        reasoning: if reasoning != 0 { Some(reasoning) } else { None },
        cost,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_entry_round_trips_with_the_typescript_field_names() {
        let json = r#"{"id":"e1","parentId":null,"conversationId":"c","at":"","type":"message","message":{"role":"tool","parts":[{"type":"tool-result","toolCallId":"t1","toolName":"snapshot","text":"ok","isError":false}]},"result":{"ok":true},"appOwned":{"kind":"notice"}}"#;
        let e: Entry = serde_json::from_str(json).unwrap();
        assert_eq!(e.message().unwrap().role, Role::Tool);
        assert_eq!(e.app_owned().unwrap().kind, AppOwnedKind::Notice);
        assert_eq!(serde_json::to_string(&e).unwrap(), json);
    }

    #[test]
    fn context_edit_tag_and_fields_match() {
        let json = r#"{"id":"e2","parentId":null,"conversationId":"c","at":"","type":"context_edit","targetId":"e1","replacement":"[stub]"}"#;
        let e: Entry = serde_json::from_str(json).unwrap();
        assert_eq!(e.context_edit(), Some(("e1", Some("[stub]"))));
        assert_eq!(serde_json::to_string(&e).unwrap(), json);
    }

    #[test]
    fn usage_adds_like_the_typescript() {
        let a = Usage { input: 1, output: 2, ..ZERO_USAGE };
        let b = Usage { input: 3, output: 4, reasoning: Some(5), cost: Some(0.5), ..ZERO_USAGE };
        let s = add_usage(&a, &b);
        assert_eq!((s.input, s.output, s.reasoning, s.cost), (4, 6, Some(5), Some(0.5)));
        assert_eq!(add_usage(&a, &a).reasoning, None);
        assert_eq!(add_usage(&a, &a).cost, None);
    }
}
