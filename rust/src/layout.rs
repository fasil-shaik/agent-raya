//! Perception tier 2: DOMSnapshot.captureSnapshot decoded: port of layout.ts.

use serde::Deserialize;
use std::collections::{HashMap, HashSet};

use crate::ax::collapse_start;

/// The computed styles requested, in this order.
pub const LAYOUT_STYLES: [&str; 10] = [
    "display",
    "visibility",
    "opacity",
    "cursor",
    "pointer-events",
    "overflow-x",
    "overflow-y",
    "position",
    "z-index",
    "content-visibility",
];

pub type Rect = [f64; 4];

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RareString {
    #[serde(default)]
    pub index: Vec<i64>,
    #[serde(default)]
    pub value: Vec<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RareBoolean {
    #[serde(default)]
    pub index: Vec<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RawNodes {
    #[serde(rename = "parentIndex", default)]
    pub parent_index: Vec<i64>,
    #[serde(rename = "nodeType", default)]
    pub node_type: Vec<i64>,
    #[serde(rename = "shadowRootType", default)]
    pub shadow_root_type: Option<RareString>,
    #[serde(rename = "nodeName", default)]
    pub node_name: Vec<i64>,
    #[serde(rename = "nodeValue", default)]
    pub node_value: Vec<i64>,
    #[serde(rename = "backendNodeId", default)]
    pub backend_node_id: Vec<i64>,
    #[serde(default)]
    pub attributes: Vec<Vec<i64>>,
    #[serde(rename = "inputChecked", default)]
    pub input_checked: Option<RareBoolean>,
    #[serde(rename = "contentDocumentIndex", default)]
    pub content_document_index: Option<RareString>,
    #[serde(rename = "isClickable", default)]
    pub is_clickable: Option<RareBoolean>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RawLayout {
    #[serde(rename = "nodeIndex", default)]
    pub node_index: Vec<i64>,
    #[serde(default)]
    pub styles: Vec<Vec<i64>>,
    #[serde(default)]
    pub bounds: Vec<Vec<f64>>,
    #[serde(rename = "clientRects", default)]
    pub client_rects: Option<Vec<Vec<f64>>>,
    #[serde(rename = "scrollRects", default)]
    pub scroll_rects: Option<Vec<Vec<f64>>>,
}

/// A raw rect array as a Rect: a missing or short array is NaN, as JavaScript's `rect[i]` of undefined is.
fn rect_of(v: &[f64]) -> Rect {
    [
        v.first().copied().unwrap_or(f64::NAN),
        v.get(1).copied().unwrap_or(f64::NAN),
        v.get(2).copied().unwrap_or(f64::NAN),
        v.get(3).copied().unwrap_or(f64::NAN),
    ]
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RawDocument {
    #[serde(rename = "documentURL", default)]
    pub document_url: i64,
    #[serde(rename = "frameId", default)]
    pub frame_id: i64,
    #[serde(rename = "scrollOffsetX", default)]
    pub scroll_offset_x: Option<f64>,
    #[serde(rename = "scrollOffsetY", default)]
    pub scroll_offset_y: Option<f64>,
    #[serde(rename = "contentWidth", default)]
    pub content_width: Option<f64>,
    #[serde(rename = "contentHeight", default)]
    pub content_height: Option<f64>,
    #[serde(default)]
    pub nodes: RawNodes,
    #[serde(default)]
    pub layout: RawLayout,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RawSnapshot {
    #[serde(default)]
    pub documents: Vec<RawDocument>,
    #[serde(default)]
    pub strings: Vec<String>,
}

/// Attribute and style lists, small and scanned linearly: a per-node HashMap was the decode hotspot.
pub type Pairs = Vec<(String, String)>;

pub fn pairs_get<'a>(pairs: &'a Pairs, key: &str) -> Option<&'a str> {
    pairs.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

#[derive(Debug, Clone, Default)]
pub struct LayoutNode {
    pub index: usize,
    pub backend_node_id: u64,
    /// Parent snapshot index, -1 for none.
    pub parent: i64,
    pub tag: String,
    pub attrs: Pairs,
    /// Document coordinates in CSS pixels; None when the node has no layout box.
    pub bounds: Option<Rect>,
    /// The client rect (inside the border), relative to the border box; None without a box.
    pub client: Option<Rect>,
    pub styles: Pairs,
    pub clickable: bool,
    pub scrollable: bool,
    pub checked: bool,
}

#[derive(Debug, Default)]
pub struct LayoutDocument {
    pub frame_id: String,
    pub url: String,
    pub scroll_x: f64,
    pub scroll_y: f64,
    pub content_width: f64,
    pub content_height: f64,
    pub by_index: Vec<Option<LayoutNode>>,
    pub by_backend_id: HashMap<u64, usize>,
    /// Snapshot index of each child document's owner element, by the child document's position in the snapshot.
    pub owner_of_document: HashMap<usize, usize>,
    node_types: Vec<i64>,
    node_values: Vec<String>,
    node_names: Vec<String>,
    in_shadow: HashSet<usize>,
}

/// Length in UTF-16 code units, as JS `string.length`.
pub fn utf16_len(s: &str) -> usize {
    s.chars().map(|c| c.len_utf16()).sum()
}

/// The first `max` UTF-16 code units, as JS `slice(0, max)`.
pub fn utf16_take(s: &str, max: usize) -> String {
    let mut units = 0;
    let mut out = String::new();
    for c in s.chars() {
        units += c.len_utf16();
        if units > max {
            break;
        }
        out.push(c);
    }
    out
}

/// Whitespace collapsed, first `max` characters: the form of display text.
pub fn digest_text(raw: &str, max: usize) -> String {
    let collapsed: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    utf16_take(collapsed.trim(), max)
}

/// Elements whose content never appears in display text (names, descriptions), with `role=option`.
const UNQUOTED: [&str; 5] = ["select", "textarea", "datalist", "option", "optgroup"];

impl LayoutDocument {
    fn own_tree(&self, i: usize, children: &[Vec<usize>]) -> Vec<usize> {
        children
            .get(i)
            .map(|kids| kids.iter().copied().filter(|&c| self.node_types.get(c) != Some(&11)).collect())
            .unwrap_or_default()
    }

    /// The text digest, with the probe's algorithm: text nodes are added in tree order and whitespace is
    /// collapsed as they are added, until more than `max` characters are held.
    pub fn digest(&self, root: usize, max: usize, children: &[Vec<usize>]) -> String {
        let mut out = String::new();
        let own = self.in_shadow.contains(&root);
        let mut stack = vec![root];
        while let Some(&i) = stack.last() {
            stack.pop();
            if utf16_len(&out) > max {
                break;
            }
            if self.node_types.get(i) == Some(&3) {
                if self.in_shadow.contains(&i) == own {
                    out = collapse_start(&format!("{}{}", out, self.node_values.get(i).map_or("", String::as_str)));
                }
            } else {
                for &c in self.own_tree(i, children).iter().rev() {
                    stack.push(c);
                }
            }
        }
        utf16_take(out.trim(), max)
    }

    /// The element's text for display: text nodes joined with spaces, without the content of selects, textareas
    /// and options.
    pub fn text(&self, root: usize, max: usize, children: &[Vec<usize>]) -> String {
        let raw = self.text_of(root, children);
        digest_text(&raw, max)
    }

    fn text_of(&self, root: usize, children: &[Vec<usize>]) -> String {
        // Display text leaves out what a select, a textarea or an option holds: option labels and field content
        // can be secrets. The digest keeps them.
        let name = self.node_names.get(root).map_or("", String::as_str).to_lowercase();
        let role = self
            .by_index
            .get(root)
            .and_then(Option::as_ref)
            .and_then(|n| pairs_get(&n.attrs, "role"));
        if UNQUOTED.contains(&name.as_str()) || role == Some("option") {
            return String::new();
        }
        if self.node_types.get(root) == Some(&3) {
            return self.node_values.get(root).cloned().unwrap_or_default();
        }
        let mut parts: Vec<String> = Vec::new();
        let mut length = 0;
        for &c in &self.own_tree(root, children) {
            let t = self.text_of(c, children);
            length += t.len();
            parts.push(t);
            if length > 8000 {
                break;
            }
        }
        parts.join(" ")
    }
}

/// Decodes every document of a snapshot. `scale` is the device pixels per CSS pixel.
pub fn decode_snapshot(snapshot: &RawSnapshot, scale: f64) -> Vec<LayoutDocument> {
    let css = |rect: &Rect| -> Rect {
        if scale == 1.0 { *rect } else { [rect[0] / scale, rect[1] / scale, rect[2] / scale, rect[3] / scale] }
    };
    let strings = &snapshot.strings;
    let str_at = |i: i64| -> &str {
        if i < 0 { "" } else { strings.get(i as usize).map_or("", String::as_str) }
    };
    snapshot
        .documents
        .iter()
        .map(|doc| {
            let n = &doc.nodes;
            let count = n.node_name.len();
            let parent = &n.parent_index;
            let node_type = &n.node_type;
            let clickable: HashSet<i64> =
                n.is_clickable.as_ref().map(|r| r.index.iter().copied().collect()).unwrap_or_default();
            let checked: HashSet<i64> =
                n.input_checked.as_ref().map(|r| r.index.iter().copied().collect()).unwrap_or_default();
            let mut children: Vec<Vec<usize>> = vec![Vec::new(); count];
            for i in 0..count {
                let p = parent.get(i).copied().unwrap_or(-1);
                if p >= 0 && (p as usize) < count {
                    children[p as usize].push(i);
                }
            }
            let mut layout_of: HashMap<i64, usize> = HashMap::new();
            for (i, &node_index) in doc.layout.node_index.iter().enumerate() {
                layout_of.insert(node_index, i);
            }
            let in_shadow: HashSet<usize> = n
                .shadow_root_type
                .as_ref()
                .map(|r| r.index.iter().filter(|&&i| i >= 0).map(|i| *i as usize).collect())
                .unwrap_or_default();

            let mut by_index: Vec<Option<LayoutNode>> = vec![None; count];
            let mut by_backend_id: HashMap<u64, usize> = HashMap::new();
            let mut node_values: Vec<String> = vec![String::new(); count];
            let mut node_names: Vec<String> = vec![String::new(); count];
            for i in 0..count {
                node_values[i] = str_at(n.node_value.get(i).copied().unwrap_or(-1)).to_string();
                node_names[i] = str_at(n.node_name.get(i).copied().unwrap_or(-1)).to_string();
            }
            for i in 0..count {
                let backend = n.backend_node_id.get(i).copied().unwrap_or(0).max(0) as u64;
                if node_type.get(i) == Some(&3) {
                    // Text nodes are indexed for document order and containment; they are never actionable.
                    let bounds = layout_of.get(&(i as i64)).and_then(|&li| doc.layout.bounds.get(li)).map(|v| css(&rect_of(v)));
                    by_index[i] = Some(LayoutNode {
                        index: i,
                        backend_node_id: backend,
                        parent: parent.get(i).copied().unwrap_or(-1),
                        tag: "#text".to_string(),
                        bounds,
                        ..Default::default()
                    });
                    by_backend_id.insert(backend, i);
                    continue;
                }
                if node_type.get(i) != Some(&1) {
                    continue;
                }
                let mut attrs: Pairs = Vec::new();
                if let Some(list) = n.attributes.get(i) {
                    let mut a = 0;
                    while a + 1 < list.len() {
                        attrs.push((str_at(list[a]).to_lowercase(), str_at(list[a + 1]).to_string()));
                        a += 2;
                    }
                }
                let li = layout_of.get(&(i as i64)).copied();
                let mut styles: Pairs = Vec::new();
                if let Some(li) = li {
                    for (k, name) in LAYOUT_STYLES.iter().enumerate() {
                        let value = doc.layout.styles.get(li).and_then(|s| s.get(k)).copied().unwrap_or(-1);
                        styles.push((name.to_string(), str_at(value).to_string()));
                    }
                }
                let client = li.and_then(|li| doc.layout.client_rects.as_ref()?.get(li)).map(|v| rect_of(v));
                let scroll = li.and_then(|li| doc.layout.scroll_rects.as_ref()?.get(li)).map(|v| rect_of(v));
                let overflowing = match (client, scroll) {
                    (Some(client), Some(scroll)) => {
                        (scroll[3] > client[3] + 1.0 || scroll[2] > client[2] + 1.0)
                            && client[3] > 0.0
                            && client[2] > 0.0
                    }
                    _ => false,
                };
                let overflow_styles = format!(
                    "{} {}",
                    pairs_get(&styles, "overflow-x").unwrap_or(""),
                    pairs_get(&styles, "overflow-y").unwrap_or("")
                );
                let scrollable =
                    overflowing && (overflow_styles.contains("auto") || overflow_styles.contains("scroll"));
                by_index[i] = Some(LayoutNode {
                    index: i,
                    backend_node_id: backend,
                    parent: parent.get(i).copied().unwrap_or(-1),
                    tag: node_names[i].to_lowercase(),
                    attrs,
                    bounds: li.and_then(|li| doc.layout.bounds.get(li)).map(|v| css(&rect_of(v))),
                    client,
                    styles,
                    clickable: clickable.contains(&(i as i64)),
                    scrollable,
                    checked: checked.contains(&(i as i64)),
                });
                by_backend_id.insert(backend, i);
            }
            let mut owner_of_document: HashMap<usize, usize> = HashMap::new();
            if let Some(cdi) = &n.content_document_index {
                for (k, &owner_index) in cdi.index.iter().enumerate() {
                    if let (Some(&doc_pos), true) = (cdi.value.get(k), owner_index >= 0) {
                        owner_of_document.insert(doc_pos as usize, owner_index as usize);
                    }
                }
            }
            LayoutDocument {
                frame_id: str_at(doc.frame_id).to_string(),
                url: str_at(doc.document_url).to_string(),
                scroll_x: doc.scroll_offset_x.unwrap_or(0.0) / scale,
                scroll_y: doc.scroll_offset_y.unwrap_or(0.0) / scale,
                content_width: doc.content_width.unwrap_or(0.0) / scale,
                content_height: doc.content_height.unwrap_or(0.0) / scale,
                by_index,
                by_backend_id,
                owner_of_document,
                node_types: node_type.clone(),
                node_values,
                node_names,
                in_shadow,
            }
        })
        .collect()
}

/// The children lists a document's digest and text walks need, rebuilt per call site.
pub fn children_of(doc: &LayoutDocument) -> Vec<Vec<usize>> {
    let count = doc.node_types.len();
    let mut children: Vec<Vec<usize>> = vec![Vec::new(); count];
    for (i, node) in doc.by_index.iter().enumerate() {
        if let Some(node) = node {
            let p = node.parent;
            if p >= 0 && (p as usize) < count {
                children[p as usize].push(i);
            }
        }
    }
    // Text nodes are in by_index too; nodes of other types are not, so walk parents from node_types alone is not
    // possible here: parents of non-indexed nodes do not matter to the walks (they only visit indexed content).
    children
}

pub fn is_rendered(node: &LayoutNode) -> bool {
    let Some(bounds) = node.bounds else { return false };
    let w = bounds[2];
    let h = bounds[3];
    w > 0.0
        && h > 0.0
        && pairs_get(&node.styles, "visibility").unwrap_or("") != "hidden"
        && pairs_get(&node.styles, "display").unwrap_or("") != "none"
        && pairs_get(&node.styles, "opacity").unwrap_or("") != "0"
}

const NATIVE_CONTROLS: [&str; 4] = ["button", "select", "textarea", "summary"];

/// What a layout ref's name can come from besides its text: the `aria-label`, `aria-labelledby` and `title`
/// attributes as written, and the text digests of a field's labels, sorted. Fields separated by U+001F.
pub fn name_sources(doc: &LayoutDocument, node: &LayoutNode, children: &[Vec<usize>]) -> String {
    let attrs = ["aria-label", "aria-labelledby", "title"]
        .map(|a| pairs_get(&node.attrs, a).unwrap_or("").to_string())
        .to_vec();
    let mut labelled: Vec<String> = if ["input", "select", "textarea"].contains(&node.tag.as_str()) {
        labels_of(doc, node).iter().map(|l| doc.digest(l.index, 80, children)).collect()
    } else {
        Vec::new()
    };
    labelled.sort();
    [attrs, labelled].concat().join("\u{1f}")
}

/// A native control or a link: these have accessibility roles and are found by tier 1 when rendered.
pub fn is_native_control(node: &LayoutNode) -> bool {
    if NATIVE_CONTROLS.contains(&node.tag.as_str()) {
        return true;
    }
    if node.tag == "a" && pairs_get(&node.attrs, "href").is_some() {
        return true;
    }
    node.tag == "input" && pairs_get(&node.attrs, "type").unwrap_or("") != "hidden"
}

/// JS `Number(x)`: whitespace-trimmed, empty is 0.
fn js_number(value: &str) -> f64 {
    let t = value.trim();
    if t.is_empty() {
        return 0.0;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// The layout signals for one node: why it looks actionable, or None.
pub fn layout_signal(node: &LayoutNode, parent: Option<&LayoutNode>) -> Option<&'static str> {
    // A label acts through its control, which is listed itself (a hidden one is promoted onto the label).
    if node.tag == "body" || node.tag == "html" || node.tag == "label" {
        return None;
    }
    if is_native_control(node) {
        return Some("native control");
    }
    if let Some(contenteditable) = pairs_get(&node.attrs, "contenteditable") {
        if contenteditable != "false" {
            return Some("contenteditable");
        }
    }
    if let Some(tabindex) = pairs_get(&node.attrs, "tabindex") {
        let n = js_number(tabindex);
        if n.is_finite() && n >= 0.0 {
            return Some("tabindex");
        }
    }
    if node.clickable {
        return Some("click listener");
    }
    if pairs_get(&node.styles, "cursor").unwrap_or("") == "pointer"
        && parent.and_then(|p| pairs_get(&p.styles, "cursor")).unwrap_or("") != "pointer"
    {
        return Some("pointer cursor");
    }
    if node.scrollable {
        return Some("scrollable");
    }
    None
}

/// The role shown for a layout-only node: from its tag, or what it does.
pub fn layout_role(node: &LayoutNode, signal: &str) -> &'static str {
    if signal == "scrollable" {
        return "scrollable";
    }
    match node.tag.as_str() {
        "input" => match pairs_get(&node.attrs, "type").unwrap_or("") {
            "checkbox" => "checkbox",
            "radio" => "radio",
            _ => "textbox",
        },
        "a" => "link",
        "select" => "combobox",
        "textarea" => "textbox",
        _ => {
            if signal == "contenteditable" {
                "textbox"
            } else {
                "clickable"
            }
        }
    }
}

/// A short element description when a layout node has no text: tag, id and first classes.
pub fn layout_hint(node: &LayoutNode) -> String {
    let mut out = node.tag.clone();
    if let Some(id) = pairs_get(&node.attrs, "id") {
        if !id.is_empty() {
            out.push('#');
            out.push_str(id);
        }
    }
    let classes: Vec<&str> = pairs_get(&node.attrs, "class").unwrap_or("").split_whitespace().take(2).collect();
    if !classes.is_empty() {
        out.push('.');
        out.push_str(&classes.join("."));
    }
    out
}

/// The labels of an input: a wrapping label, or labels whose `for` names its id.
pub fn labels_of<'a>(doc: &'a LayoutDocument, input: &LayoutNode) -> Vec<&'a LayoutNode> {
    let mut out: Vec<&LayoutNode> = Vec::new();
    let mut p = input.parent;
    while p >= 0 {
        let Some(Some(node)) = doc.by_index.get(p as usize) else { break };
        if node.tag == "label" {
            out.push(node);
            break;
        }
        p = node.parent;
    }
    if let Some(id) = pairs_get(&input.attrs, "id") {
        if !id.is_empty() {
            for node in doc.by_index.iter().flatten() {
                if node.tag == "label" && pairs_get(&node.attrs, "for") == Some(id) && !out.iter().any(|o| o.index == node.index)
                {
                    out.push(node);
                }
            }
        }
    }
    out
}
