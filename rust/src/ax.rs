//! Accessibility.getFullAXTree payload types and small helpers: port of perception/ax.ts.

use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Clone, Deserialize)]
pub struct AXValue {
    #[serde(rename = "type", default)]
    pub value_type: String,
    #[serde(default)]
    pub value: Option<Value>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AXProperty {
    pub name: String,
    pub value: AXValue,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AXNode {
    #[serde(rename = "nodeId", default)]
    pub node_id: String,
    #[serde(default)]
    pub ignored: bool,
    #[serde(rename = "ignoredReasons", default)]
    pub ignored_reasons: Option<Vec<AXProperty>>,
    #[serde(default)]
    pub role: Option<AXValue>,
    #[serde(rename = "chromeRole", default)]
    pub chrome_role: Option<AXValue>,
    #[serde(default)]
    pub name: Option<AXValue>,
    #[serde(default)]
    pub description: Option<AXValue>,
    #[serde(default)]
    pub value: Option<AXValue>,
    #[serde(default)]
    pub properties: Option<Vec<AXProperty>>,
    #[serde(rename = "parentId", default)]
    pub parent_id: Option<String>,
    #[serde(rename = "childIds", default)]
    pub child_ids: Option<Vec<String>>,
    #[serde(rename = "backendDOMNodeId", default)]
    pub backend_dom_node_id: Option<u64>,
    #[serde(rename = "frameId", default)]
    pub frame_id: Option<String>,
}

pub fn role_of(node: &AXNode) -> &str {
    node.role.as_ref().and_then(|r| r.value.as_ref()).and_then(Value::as_str).unwrap_or("")
}

pub fn name_of(node: &AXNode) -> &str {
    node.name.as_ref().and_then(|r| r.value.as_ref()).and_then(Value::as_str).unwrap_or("")
}

pub fn value_of(node: &AXNode) -> Option<String> {
    let v = node.value.as_ref()?.value.as_ref()?;
    match v {
        Value::Null => None,
        Value::String(s) => Some(s.clone()),
        other => Some(other.to_string()),
    }
}

pub fn property<'a>(node: &'a AXNode, name: &str) -> Option<&'a Value> {
    node.properties.as_ref()?.iter().find(|p| p.name == name)?.value.value.as_ref()
}

/// A JSON value as JavaScript's template literals print it (strings bare, numbers plain).
pub fn js_display(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Null => "null".to_string(),
        other => other.to_string(),
    }
}

/// JavaScript's `\s`: Unicode whitespace plus U+FEFF.
pub fn is_js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// Collapses whitespace runs, drops private-use glyphs, trims (the port's cleanText, plus newlines).
pub fn clean_text(input: &str) -> String {
    let mut out = String::new();
    let mut space = false;
    for ch in input.chars() {
        let code = ch as u32;
        if (0xe000..=0xf8ff).contains(&code) {
            continue;
        }
        if is_js_space(ch) || code == 0xa0 || code == 0x202f || code == 0x2007 || code == 0x200b {
            if !space {
                out.push(' ');
            }
            space = true;
            continue;
        }
        out.push(ch);
        space = false;
    }
    out.trim().to_string()
}

/// Collapses whitespace runs to single spaces and trims the start only (the digest's per-add form).
pub fn collapse_start(input: &str) -> String {
    let mut out = String::new();
    let mut space = true; // trim start: leading runs leave no space
    for ch in input.chars() {
        if is_js_space(ch) {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            out.push(ch);
            space = false;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_text_collapses_and_trims() {
        assert_eq!(clean_text("  a\u{a0}b \u{2007}\u{feff}c  "), "a b c");
        assert_eq!(clean_text("x\u{e001}y"), "xy");
        assert_eq!(clean_text("a\n\nb"), "a b");
    }
}
