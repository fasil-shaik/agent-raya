//! Perception tier 1: the accessibility capture turned into an outline: port of outline.ts.
//!
//! The TypeScript original leans on object identity (spans keyed by node, `{...n}` copies losing their span).
//! Here every node lives in an arena and identity is the arena index: a copy gets a fresh index, so lookups
//! against pre-copy maps miss exactly where they miss in TypeScript.

use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use crate::ax::{clean_text, name_of, property, role_of, value_of, AXNode};
use crate::capture::{Capture, FieldFacts, FrameCapture};
use crate::enrich::enrich_frame;
use crate::layout::{decode_snapshot, utf16_len, utf16_take, LayoutDocument};
use crate::masking::{is_sensitive_field, is_sensitive_label, OptionFacts, MASK};
use crate::site::site_of;
use serde_json::Value;

pub type NodeId = usize;

#[derive(Debug, Default)]
pub struct Arena {
    pub nodes: Vec<ONode>,
}

impl Arena {
    pub fn add(&mut self, node: ONode) -> NodeId {
        self.nodes.push(node);
        self.nodes.len() - 1
    }
    pub fn get(&self, id: NodeId) -> &ONode {
        &self.nodes[id]
    }
    pub fn get_mut(&mut self, id: NodeId) -> &mut ONode {
        &mut self.nodes[id]
    }
    /// A fresh node with the same content: the `{...n}` spread of the TypeScript original.
    pub fn copy(&mut self, id: NodeId) -> NodeId {
        let node = self.nodes[id].clone();
        self.add(node)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Element,
    Text,
}

#[derive(Debug, Clone)]
pub struct LayoutMark {
    pub tag: String,
    pub digest: String,
    pub names: String,
}

/// The fields every node of a frame shares, reference-counted like the TypeScript original's shared `base`.
#[derive(Debug, Clone)]
pub struct Base {
    pub frame_id: Rc<str>,
    pub session_id: Option<Rc<str>>,
    pub loader_id: Rc<str>,
}

impl Base {
    pub fn of(frame: &FrameCapture) -> Base {
        Base {
            frame_id: Rc::from(frame.frame_id.as_str()),
            session_id: frame.session_id.as_deref().map(Rc::from),
            loader_id: Rc::from(frame.loader_id.as_str()),
        }
    }
}

#[derive(Debug, Clone)]
pub struct ONode {
    pub kind: Kind,
    /// Chrome's role, as revalidation compares it.
    pub raw_role: Rc<str>,
    pub role: Rc<str>,
    pub name: Rc<str>,
    /// Chrome's name, when `name` has a masked value replaced in it.
    pub raw_name: Option<String>,
    pub value: Option<String>,
    pub masked: bool,
    pub states: Vec<String>,
    pub actionable: bool,
    pub ref_: Option<String>,
    pub backend_node_id: Option<u64>,
    pub frame_id: Rc<str>,
    pub session_id: Option<Rc<str>>,
    pub loader_id: Rc<str>,
    pub url: Option<String>,
    pub note: Option<String>,
    pub site: Option<String>,
    pub unseen: bool,
    pub layout: Option<LayoutMark>,
    pub children: Vec<NodeId>,
}

impl ONode {
    pub fn new(kind: Kind, raw_role: &str, role: &str, name: String, base: &Base) -> Self {
        ONode {
            kind,
            raw_role: Rc::from(raw_role),
            role: Rc::from(role),
            name: Rc::from(name.as_str()),
            raw_name: None,
            value: None,
            masked: false,
            states: Vec::new(),
            actionable: false,
            ref_: None,
            backend_node_id: None,
            frame_id: base.frame_id.clone(),
            session_id: base.session_id.clone(),
            loader_id: base.loader_id.clone(),
            url: None,
            note: None,
            site: None,
            unseen: false,
            layout: None,
            children: Vec::new(),
        }
    }
}

/** Roles that get a ref (agent-browser's interactive roles, plus Chrome's role for <summary>). */
pub const INTERACTIVE_ROLES: [&str; 19] = [
    "button",
    "link",
    "textbox",
    "searchbox",
    "checkbox",
    "radio",
    "combobox",
    "listbox",
    "option",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "slider",
    "spinbutton",
    "switch",
    "tab",
    "treeitem",
    "Iframe",
    "DisclosureTriangle",
];

const NOT_ACTIONABLE_WHEN_FOCUSABLE: [&str; 25] = [
    "RootWebArea",
    "WebArea",
    "document",
    "dialog",
    "alertdialog",
    "main",
    "region",
    "article",
    "navigation",
    "banner",
    "contentinfo",
    "complementary",
    "form",
    "list",
    "table",
    "grid",
    "treegrid",
    "tree",
    "menu",
    "menubar",
    "tablist",
    "tabpanel",
    "toolbar",
    "application",
    "scrollbar",
];

/// Roles whose value is printed, and whose children (the value's text) are not.
const VALUE_ROLES: [&str; 5] = ["textbox", "searchbox", "spinbutton", "slider", "combobox"];

/// Structural roles that are printed only when they carry a name.
const TRANSPARENT_UNLESS_NAMED: [&str; 32] = [
    "generic",
    "none",
    "presentation",
    "group",
    "LabelText",
    "Legend",
    "rowgroup",
    "cell",
    "gridcell",
    "columnheader",
    "rowheader",
    "Section",
    "Pre",
    "code",
    "strong",
    "emphasis",
    "Abbr",
    "time",
    "mark",
    "subscript",
    "superscript",
    "insertion",
    "deletion",
    "Ruby",
    "ListMarker",
    "Canvas",
    "Figcaption",
    "DescriptionListTerm",
    "DescriptionListDetail",
    "term",
    "definition",
    "blockquote",
];

/// Cells are transparent even with a name: the row's label carries their text.
const ALWAYS_TRANSPARENT: [&str; 13] = [
    "LayoutTable",
    "LayoutTableRow",
    "LayoutTableCell",
    "generic",
    "none",
    "presentation",
    "LabelText",
    "Legend",
    "rowgroup",
    "cell",
    "gridcell",
    "columnheader",
    "rowheader",
];

const DROPPED: [&str; 3] = ["InlineTextBox", "LineBreak", "ListMarker"];
const CHECKABLE: [&str; 5] = ["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio"];
const EDITABLE: [&str; 4] = ["textbox", "searchbox", "combobox", "spinbutton"];

fn display_role_pair(raw: &str) -> Option<&'static str> {
    Some(match raw {
        "Iframe" => "iframe",
        "DisclosureTriangle" => "summary",
        "MenuListPopup" => "listbox",
        "MenuListOption" => "option",
        "RootWebArea" => "document",
        "StaticText" => "text",
        "LabelText" => "label",
        _ => return None,
    })
}

pub fn display_role(raw: &str) -> String {
    if let Some(mapped) = display_role_pair(raw) {
        return mapped.to_string();
    }
    let mut chars = raw.chars();
    match chars.next() {
        Some(first) => first.to_lowercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn is_true(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Bool(true)))
}

fn is_str_true(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::String(s)) if s == "true")
}

fn states_of(node: &AXNode, raw: &str) -> Vec<String> {
    let mut states: Vec<String> = Vec::new();
    let checked = property(node, "checked");
    if CHECKABLE.contains(&raw) && checked.is_some() {
        let c = checked.unwrap();
        states.push(
            if is_str_true(Some(c)) || is_true(Some(c)) {
                "checked"
            } else if matches!(c, Value::String(s) if s == "mixed") {
                "mixed"
            } else {
                "unchecked"
            }
            .to_string(),
        );
    }
    let pressed = property(node, "pressed");
    if is_str_true(pressed) || is_true(pressed) {
        states.push("pressed".to_string());
    }
    if matches!(pressed, Some(Value::String(s)) if s == "mixed") {
        states.push("pressed: mixed".to_string());
    }
    let expanded = property(node, "expanded");
    if let Some(e) = expanded {
        states.push(if is_true(Some(e)) || is_str_true(Some(e)) { "expanded" } else { "collapsed" }.to_string());
    }
    if is_true(property(node, "selected")) {
        states.push("selected".to_string());
    }
    let level = property(node, "level");
    if raw == "heading" && level.is_some() {
        states.push(format!("level {}", crate::ax::js_display(level.unwrap())));
    }
    if is_true(property(node, "disabled")) {
        states.push("disabled".to_string());
    }
    if is_true(property(node, "required")) {
        states.push("required".to_string());
    }
    if is_true(property(node, "readonly")) && EDITABLE.contains(&raw) {
        states.push("readonly".to_string());
    }
    let invalid = property(node, "invalid");
    if let Some(v) = invalid {
        if !matches!(v, Value::String(s) if s == "false") && !matches!(v, Value::Bool(false)) {
            states.push("invalid".to_string());
        }
    }
    if is_true(property(node, "modal")) {
        states.push("modal".to_string());
    }
    if is_true(property(node, "busy")) {
        states.push("busy".to_string());
    }
    if is_true(property(node, "focused")) && raw != "RootWebArea" {
        states.push("focused".to_string());
    }
    states
}

fn is_actionable(node: &AXNode, raw: &str, name: &str) -> bool {
    if node.backend_dom_node_id.map_or(true, |id| id == 0) {
        return false;
    }
    if INTERACTIVE_ROLES.contains(&raw) {
        return true;
    }
    // A focusable element with a name and no interactive role: a custom control (tier 2 finds more).
    is_true(property(node, "focusable")) && !name.is_empty() && !NOT_ACTIONABLE_WHEN_FOCUSABLE.contains(&raw)
}

/// How deep the outline goes.
pub const MAX_TREE_DEPTH: usize = 256;

const MASKABLE_ROLES: [&str; 4] = ["textbox", "searchbox", "combobox", "spinbutton"];
const OPTION_ROLES: [&str; 2] = ["option", "MenuListOption"];
const SELECT_ROLES: [&str; 2] = ["listbox", "combobox"];

/// Masked values of one or two characters are not searched for in names: they would match by chance.
const MIN_SECRET_LENGTH: usize = 3;

/// Masks the options of a select by the rule of select read-backs.
fn mask_options(arena: &mut Arena, nodes: &[NodeId], sensitive_select: bool) {
    for &n in nodes {
        if OPTION_ROLES.contains(&arena.get(n).raw_role.as_ref()) {
            let name = arena.get(n).name.clone();
            if !name.is_empty()
                && is_sensitive_label(&OptionFacts { index: 0, value: "", label: &name }, sensitive_select)
            {
                let node = arena.get_mut(n);
                node.name = Rc::from(MASK);
                node.masked = true;
                node.note = Some("masked".to_string());
                node.actionable = false;
                node.children = Vec::new();
            }
        } else {
            let children = arena.get(n).children.clone();
            mask_options(arena, &children, sensitive_select);
        }
    }
}

#[derive(Debug, Default)]
pub struct TreeStats {
    /// Subtrees cut below MAX_TREE_DEPTH.
    pub deep_cut: u32,
    /// Field values masked because the field's attributes were not read (fail closed).
    pub unknown_masked: u32,
    /// The values masked, as they would appear in text.
    pub secrets: Vec<String>,
}

/// The field facts of a frame, completed from the layout snapshot's attributes for fields the capture did not
/// look up.
pub fn complete_field_facts(frame: &FrameCapture, doc: Option<&LayoutDocument>) -> HashMap<u64, FieldFacts> {
    let Some(doc) = doc else { return frame.fields.clone() };
    let mut fields = frame.fields.clone();
    for node in &frame.nodes {
        let Some(id) = node.backend_dom_node_id else { continue };
        if id == 0 || fields.contains_key(&id) {
            continue;
        }
        let role = role_of(node);
        if !(MASKABLE_ROLES.contains(&role) && value_of(node).map_or(false, |v| !v.is_empty())) && role != "listbox"
        {
            continue;
        }
        let Some(el) = doc.by_backend_id.get(&id).and_then(|&i| doc.by_index.get(i)).and_then(Option::as_ref)
        else {
            continue;
        };
        if el.tag == "#text" {
            continue;
        }
        fields.insert(
            id,
            FieldFacts {
                tag: el.tag.clone(),
                field_type: crate::layout::pairs_get(&el.attrs, "type").map(|t| t.to_lowercase()),
                autocomplete: crate::layout::pairs_get(&el.attrs, "autocomplete").map(|a| a.to_lowercase()),
                name: crate::layout::pairs_get(&el.attrs, "name").map(str::to_string),
                id: crate::layout::pairs_get(&el.attrs, "id").map(str::to_string),
            },
        );
    }
    fields
}

struct ConvertCtx<'a> {
    by_id: HashMap<&'a str, &'a AXNode>,
    frame: &'a FrameCapture,
    base: Base,
    fields: &'a HashMap<u64, FieldFacts>,
    secrets: Vec<String>,
}

/// Text of an AX subtree as the page spells it, spaces included.
fn raw_text(ctx: &ConvertCtx, node: &AXNode, depth: usize) -> String {
    if role_of(node) == "StaticText" {
        return name_of(node).to_string();
    }
    if depth > MAX_TREE_DEPTH {
        return String::new();
    }
    node.child_ids
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .map(|id| ctx.by_id.get(id.as_str()).map_or_else(String::new, |c| raw_text(ctx, c, depth + 1)))
        .collect::<Vec<_>>()
        .join("")
}

fn convert(ctx: &mut ConvertCtx, arena: &mut Arena, stats: &mut TreeStats, id: &str, depth: usize) -> Vec<NodeId> {
    let Some(&node) = ctx.by_id.get(id) else { return Vec::new() };
    if depth > MAX_TREE_DEPTH {
        stats.deep_cut += 1;
        return Vec::new();
    }
    let raw = role_of(node);
    if DROPPED.contains(&raw) {
        return Vec::new();
    }
    if node.ignored {
        return node
            .child_ids
            .as_deref()
            .unwrap_or(&[])
            .iter()
            .flat_map(|c| convert(ctx, arena, stats, c, depth + 1))
            .collect();
    }
    if raw == "StaticText" {
        let text = clean_text(name_of(node));
        if text.is_empty() {
            return Vec::new();
        }
        let mut out = ONode::new(Kind::Text, raw, "text", text, &ctx.base.clone());
        out.backend_node_id = node.backend_dom_node_id;
        return vec![arena.add(out)];
    }
    let name = clean_text(name_of(node));
    let actionable = is_actionable(node, raw, &name);
    if raw == "RootWebArea" {
        return node
            .child_ids
            .as_deref()
            .unwrap_or(&[])
            .iter()
            .flat_map(|c| convert(ctx, arena, stats, c, depth + 1))
            .collect();
    }
    if raw == "paragraph" {
        // A paragraph prints as one text line, unless it holds something actionable such as a link.
        let children: Vec<NodeId> = node
            .child_ids
            .as_deref()
            .unwrap_or(&[])
            .iter()
            .flat_map(|c| convert(ctx, arena, stats, c, depth + 1))
            .collect();
        if has_actionable(arena, &children) {
            return children;
        }
        let text = clean_text(&raw_text(ctx, node, 0));
        if text.is_empty() {
            return Vec::new();
        }
        let mut out = ONode::new(Kind::Text, raw, "text", text, &ctx.base.clone());
        out.backend_node_id = node.backend_dom_node_id;
        return vec![arena.add(out)];
    }
    let before = ctx.secrets.len();
    let mut children: Vec<NodeId> = node
        .child_ids
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .flat_map(|c| convert(ctx, arena, stats, c, depth + 1))
        .collect();
    let states = states_of(node, raw);
    let mut out = ONode::new(Kind::Element, raw, &display_role(raw), name, &ctx.base.clone());
    out.actionable = actionable;
    out.backend_node_id = node.backend_dom_node_id;
    out.states = states;
    if let Some(Value::String(url)) = property(node, "url") {
        if raw == "link" {
            out.url = Some(url.clone());
        }
    }
    if VALUE_ROLES.contains(&raw) {
        if let Some(value) = value_of(node) {
            if !value.is_empty() {
                let facts = node.backend_dom_node_id.and_then(|id| ctx.fields.get(&id));
                // A field whose attributes were not read could be a password or a one-time code: masked.
                let unknown = facts.is_none() && MASKABLE_ROLES.contains(&raw);
                if unknown {
                    stats.unknown_masked += 1;
                }
                if unknown || is_sensitive_field(facts, &out.name, &value) {
                    out.value = Some(MASK.to_string());
                    out.masked = true;
                    let cleaned = clean_text(&value);
                    if utf16_len(&cleaned) >= MIN_SECRET_LENGTH {
                        ctx.secrets.push(cleaned.clone());
                    }
                    stats.secrets.push(cleaned);
                } else {
                    out.value = Some(value);
                }
            }
        }
        // The value's own text is not repeated; an expanded combobox keeps its popup's options.
        children = if raw == "combobox" && out.states.iter().any(|s| s == "expanded") {
            children.retain(|&c| arena.get(c).kind == Kind::Element);
            children
        } else {
            Vec::new()
        };
    }
    // Options of a sensitive select, and card numbers in any select, are masked.
    if OPTION_ROLES.contains(&raw) {
        if !out.name.is_empty()
            && is_sensitive_label(&OptionFacts { index: 0, value: "", label: &out.name.clone() }, false)
        {
            out.name = Rc::from(MASK);
            out.masked = true;
            out.note = Some("masked".to_string());
            out.actionable = false;
            children = Vec::new();
        }
    } else if SELECT_ROLES.contains(&raw) {
        let facts = node.backend_dom_node_id.and_then(|id| ctx.fields.get(&id));
        let sensitive = is_sensitive_field(facts, &out.name, "");
        mask_options(arena, &children, sensitive);
    }
    if raw == "row" && out.name.is_empty() {
        out.name = Rc::from(utf16_take(&clean_text(&collect_text(arena, &children)), 120).as_str());
    }
    // A value masked inside this element, or its own, is replaced in its name too.
    let inside: Vec<String> = ctx.secrets[before..].iter().filter(|s| out.name.contains(s.as_str())).cloned().collect();
    if !inside.is_empty() {
        out.raw_name = Some(out.name.to_string());
        for secret in &inside {
            out.name = Rc::from(out.name.split(secret.as_str()).collect::<Vec<_>>().join(MASK).as_str());
        }
    }
    out.children = children;
    let transparent = !out.actionable
        && (ALWAYS_TRANSPARENT.contains(&raw)
            || (TRANSPARENT_UNLESS_NAMED.contains(&raw) && out.name.is_empty() && out.states.is_empty()));
    if transparent {
        return out.children;
    }
    if !out.actionable
        && out.name.is_empty()
        && out.children.is_empty()
        && out.states.is_empty()
        && raw != "Iframe"
    {
        return Vec::new();
    }
    vec![arena.add(out)]
}

fn has_actionable(arena: &Arena, nodes: &[NodeId]) -> bool {
    nodes.iter().any(|&n| arena.get(n).actionable || has_actionable(arena, &arena.get(n).children))
}

/// Text of a subtree in document order: text nodes and element names.
pub fn collect_text(arena: &Arena, nodes: &[NodeId]) -> String {
    let mut parts: Vec<String> = Vec::new();
    fn walk(arena: &Arena, n: NodeId, parts: &mut Vec<String>) {
        let node = arena.get(n);
        if node.kind == Kind::Text {
            parts.push(node.name.to_string());
        } else if !node.children.is_empty() {
            for &c in &node.children {
                walk(arena, c, parts);
            }
        } else if !node.name.is_empty() {
            parts.push(node.name.to_string());
        }
    }
    for &n in nodes {
        walk(arena, n, &mut parts);
    }
    parts.join(" ")
}

fn scrub_names(arena: &mut Arena, nodes: &[NodeId], secrets: &[String]) {
    if secrets.is_empty() {
        return;
    }
    let mut stack: Vec<NodeId> = nodes.to_vec();
    while let Some(n) = stack.pop() {
        for secret in secrets {
            if !arena.get(n).name.contains(secret.as_str()) {
                continue;
            }
            let node = arena.get_mut(n);
            if node.raw_name.is_none() {
                node.raw_name = Some(node.name.to_string());
            }
            node.name = Rc::from(node.name.split(secret.as_str()).collect::<Vec<_>>().join(MASK).as_str());
        }
        stack.extend_from_slice(&arena.get(n).children);
    }
}

/// Converts one frame's AX nodes into outline nodes (the frame's document children).
pub fn build_frame_tree(
    arena: &mut Arena,
    frame: &FrameCapture,
    fields: &HashMap<u64, FieldFacts>,
    stats: &mut TreeStats,
) -> Vec<NodeId> {
    let by_id: HashMap<&str, &AXNode> = frame.nodes.iter().map(|n| (n.node_id.as_str(), n)).collect();
    let mut ctx = ConvertCtx { by_id, frame, base: Base::of(frame), fields, secrets: Vec::new() };
    let root = frame
        .nodes
        .iter()
        .find(|n| n.parent_id.as_deref().map_or(true, str::is_empty))
        .or_else(|| frame.nodes.first());
    let Some(root) = root else { return Vec::new() };
    let root_id = root.node_id.clone();
    let tree = convert(&mut ctx, arena, stats, &root_id, 0);
    // Elsewhere in the frame, only a value with a digit in it is replaced: a card number or a code.
    let with_digit: Vec<String> =
        ctx.secrets.iter().filter(|s| s.chars().any(|c| c.is_ascii_digit())).cloned().collect();
    scrub_names(arena, &tree, &with_digit);
    let mut ancestors: Vec<String> = Vec::new();
    dedupe_text(arena, &tree, &mut ancestors)
}

fn norm(s: &str) -> String {
    let cleaned = clean_text(s);
    let stripped = cleaned.trim_end_matches([':', '*']);
    stripped.trim().to_lowercase()
}

fn has_letter_or_number(s: &str) -> bool {
    s.chars().any(|c| c.is_alphabetic() || c.is_numeric())
}

/// Drops text that only repeats a name. The ancestor name list is pushed and popped in place: cloning it per
/// node made deep trees quadratic.
fn dedupe_text(arena: &mut Arena, nodes: &[NodeId], ancestor_names: &mut Vec<String>) -> Vec<NodeId> {
    let sibling_names: HashSet<String> = nodes
        .iter()
        .filter(|&&n| arena.get(n).kind == Kind::Element && !arena.get(n).name.is_empty())
        .map(|&n| norm(&arena.get(n).name))
        .collect();
    let mut out: Vec<NodeId> = Vec::new();
    for &n in nodes {
        let node = arena.get(n);
        if node.kind == Kind::Text {
            let t = norm(&node.name);
            // A label's text next to the control it names is dropped, also when it is only part of the name.
            let part_of_sibling =
                utf16_len(&t) >= 3 && sibling_names.iter().any(|name| name.contains(t.as_str()));
            // Separators and punctuation alone carry nothing for an agent.
            if !has_letter_or_number(&t) {
                continue;
            }
            if !t.is_empty()
                && !sibling_names.contains(&t)
                && !part_of_sibling
                && !ancestor_names.iter().any(|a| a.contains(t.as_str()))
            {
                out.push(n);
            }
            continue;
        }
        let pushed = !node.name.is_empty();
        if pushed {
            ancestor_names.push(norm(&node.name));
        }
        let node_children = node.children.clone();
        let children = dedupe_text(arena, &node_children, ancestor_names);
        if pushed {
            ancestor_names.pop();
        }
        let copy = arena.copy(n);
        arena.get_mut(copy).children = children;
        out.push(copy);
    }
    out
}

#[derive(Debug, Default)]
pub struct LayoutSummary {
    /// Frames enriched by the layout snapshot.
    pub frames: u32,
    pub added: u32,
    pub promoted: u32,
}

/// Decodes the raw layout snapshots of a capture, by frame ID.
pub fn decode_layout(capture: &Capture) -> HashMap<String, LayoutDocument> {
    let mut out = HashMap::new();
    if let Some(layout) = &capture.layout {
        for raw in layout.values() {
            for doc in decode_snapshot(raw, capture.viewport.as_ref().and_then(|v| v.scale).unwrap_or(1.0)) {
                out.insert(doc.frame_id.clone(), doc);
            }
        }
    }
    out
}

/// An iframe element: the frame it is in and its backend node.
#[derive(Debug, Clone)]
pub struct FrameOwner {
    pub frame_id: String,
    pub backend_node_id: u64,
}

#[derive(Debug, Clone)]
pub struct StitchedFrame {
    pub frame_id: String,
    pub url: String,
    pub status: String,
    pub reason: Option<String>,
}

pub struct Stitched {
    pub roots: Vec<NodeId>,
    /// Frames with no place in the outline.
    pub orphans: Vec<StitchedFrame>,
    /// Iframe elements whose frame could not be placed under them.
    pub unplaced: Vec<FrameOwner>,
    pub layout: LayoutSummary,
    pub docs: HashMap<String, LayoutDocument>,
    pub deep_cut: u32,
    pub unknown_masked: u32,
    pub secrets: Vec<String>,
}

/// Builds every frame and places each child frame's content under its owner iframe.
pub fn stitch_frames(arena: &mut Arena, capture: &Capture) -> Stitched {
    let mut stats = TreeStats::default();
    let mut tree_order: Vec<String> = Vec::new();
    let mut trees: HashMap<String, Vec<NodeId>> = HashMap::new();
    let layout = decode_layout(capture);
    let mut summary = LayoutSummary::default();
    for frame in &capture.frames {
        if frame.status != "captured" {
            continue;
        }
        let doc = layout.get(&frame.frame_id);
        let fields = complete_field_facts(frame, doc);
        let tree = build_frame_tree(arena, frame, &fields, &mut stats);
        let tree = if let Some(doc) = doc {
            let enriched = enrich_frame(arena, tree, doc, frame);
            summary.frames += 1;
            summary.added += enriched.stats.added;
            summary.promoted += enriched.stats.promoted;
            enriched.roots
        } else {
            tree
        };
        tree_order.push(frame.frame_id.clone());
        trees.insert(frame.frame_id.clone(), tree);
    }
    let mut owners: HashMap<String, NodeId> = HashMap::new();
    fn index_owners(arena: &Arena, nodes: &[NodeId], owners: &mut HashMap<String, NodeId>) {
        for &n in nodes {
            let node = arena.get(n);
            if node.raw_role.as_ref() == "Iframe" && node.backend_node_id.map_or(false, |id| id != 0) {
                owners.insert(format!("{}|{}", node.frame_id, node.backend_node_id.unwrap()), n);
            }
            index_owners(arena, &node.children, owners);
        }
    }
    for frame_id in &tree_order {
        if let Some(nodes) = trees.get(frame_id) {
            index_owners(arena, nodes, &mut owners);
        }
    }
    let mut orphans: Vec<StitchedFrame> = Vec::new();
    let mut unplaced: Vec<FrameOwner> = Vec::new();
    let captured: HashSet<&str> =
        capture.frames.iter().filter(|f| f.status == "captured").map(|f| f.frame_id.as_str()).collect();
    let page_site = site_of(capture.frames.first().map_or("", |f| &f.url));
    // Parents come before children in tree order, so owner nodes exist by the time a child is placed.
    for frame in capture.frames.iter().skip(1) {
        let owner = match (&frame.parent_frame_id, frame.owner_backend_node_id) {
            (Some(parent), Some(owner_id)) if owner_id != 0 => owners.get(&format!("{parent}|{owner_id}")).copied(),
            _ => None,
        };
        let Some(owner) = owner else {
            // Inside a frame that was not captured, the outer frame's own iframe is painted over already.
            if let (Some(parent), Some(owner_id)) = (&frame.parent_frame_id, frame.owner_backend_node_id) {
                if captured.contains(parent.as_str()) && owner_id != 0 && !frame.ad_frame {
                    unplaced.push(FrameOwner { frame_id: parent.clone(), backend_node_id: owner_id });
                }
            }
            // A captured frame with content is left out of the outline: the observation reports it.
            if frame.status != "captured" || trees.get(&frame.frame_id).map_or(false, |t| !t.is_empty()) {
                orphans.push(StitchedFrame {
                    frame_id: frame.frame_id.clone(),
                    url: frame.url.clone(),
                    status: frame.status.clone(),
                    reason: frame.reason.clone(),
                });
            }
            continue;
        };
        let frame_site = site_of(&frame.url);
        if !frame_site.is_empty() && frame_site != page_site {
            arena.get_mut(owner).site = Some(frame_site);
        }
        if frame.status == "captured" {
            let children = trees.get(&frame.frame_id).cloned().unwrap_or_default();
            arena.get_mut(owner).children = children;
            let children = arena.get(owner).children.clone();
            index_owners(arena, &children, &mut owners);
        } else {
            let note = format!("not captured: {}", frame.reason.as_deref().unwrap_or(&frame.status));
            let node = arena.get_mut(owner);
            node.note = Some(note);
            node.unseen = !frame.ad_frame;
        }
    }
    let roots = trees.get(capture.frames.first().map_or("", |f| &f.frame_id)).cloned().unwrap_or_default();
    let deep_cut = stats.deep_cut + cut_deeper_than(arena, &roots, MAX_TREE_DEPTH);
    Stitched {
        roots,
        orphans,
        unplaced,
        layout: summary,
        docs: layout,
        deep_cut,
        unknown_masked: stats.unknown_masked,
        secrets: stats.secrets,
    }
}

/// Cuts children deeper than `max` levels of the stitched outline, without recursion.
fn cut_deeper_than(arena: &mut Arena, roots: &[NodeId], max: usize) -> u32 {
    let mut cut = 0;
    let mut stack: Vec<(NodeId, usize)> = roots.iter().map(|&n| (n, 1)).collect();
    while let Some((n, depth)) = stack.pop() {
        if depth >= max {
            if !arena.get(n).children.is_empty() {
                cut += 1;
            }
            arena.get_mut(n).children = Vec::new();
            continue;
        }
        for &c in &arena.get(n).children {
            stack.push((c, depth + 1));
        }
    }
    cut
}

// ---------------------------------------------------------------------------------------------------------------
// Refs

/// Gives every actionable node a ref, in document order. `nth` counts same role and name within a frame.
pub fn assign_refs(
    arena: &mut Arena,
    roots: &[NodeId],
    assign: &mut dyn FnMut(&Arena, NodeId, Option<usize>, &[NodeId]) -> String,
) {
    let key_of = |arena: &Arena, n: NodeId| {
        let node = arena.get(n);
        format!("{}|{}|{}", node.frame_id, node.raw_role, node.name)
    };
    let mut counts: HashMap<String, usize> = HashMap::new();
    fn count(arena: &Arena, n: NodeId, key_of: &dyn Fn(&Arena, NodeId) -> String, counts: &mut HashMap<String, usize>) {
        let node = arena.get(n);
        if node.actionable && node.backend_node_id.map_or(false, |id| id != 0) {
            *counts.entry(key_of(arena, n)).or_insert(0) += 1;
        }
        for &c in &node.children {
            count(arena, c, key_of, counts);
        }
    }
    for &r in roots {
        count(arena, r, &key_of, &mut counts);
    }
    let mut seen: HashMap<String, usize> = HashMap::new();
    fn walk(
        arena: &mut Arena,
        n: NodeId,
        ancestors: &[NodeId],
        key_of: &dyn Fn(&Arena, NodeId) -> String,
        counts: &HashMap<String, usize>,
        seen: &mut HashMap<String, usize>,
        assign: &mut dyn FnMut(&Arena, NodeId, Option<usize>, &[NodeId]) -> String,
    ) {
        let node = arena.get(n);
        if node.actionable && node.backend_node_id.map_or(false, |id| id != 0) {
            let k = key_of(arena, n);
            let index = seen.get(&k).copied().unwrap_or(0);
            seen.insert(k.clone(), index + 1);
            let nth = if counts.get(&k).copied().unwrap_or(0) > 1 { Some(index) } else { None };
            let ref_ = assign(arena, n, nth, ancestors);
            arena.get_mut(n).ref_ = Some(ref_);
        }
        let children = arena.get(n).children.clone();
        let mut next = ancestors.to_vec();
        next.push(n);
        for c in children {
            walk(arena, c, &next, key_of, counts, seen, assign);
        }
    }
    for &r in roots {
        walk(arena, r, &[], &key_of, &counts, &mut seen, assign);
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Rendering

const LANDMARKS: [&str; 28] = [
    "navigation",
    "main",
    "banner",
    "contentinfo",
    "complementary",
    "region",
    "form",
    "search",
    "dialog",
    "alertdialog",
    "table",
    "grid",
    "treegrid",
    "row",
    "list",
    "listbox",
    "menu",
    "menubar",
    "tablist",
    "tabpanel",
    "tree",
    "toolbar",
    "group",
    "article",
    "heading",
    "iframe",
    "alert",
    "status",
];

/// Keeps actionable nodes, headings, and the named or landmark containers around them.
pub fn interactive_only(arena: &mut Arena, nodes: &[NodeId]) -> Vec<NodeId> {
    let mut out: Vec<NodeId> = Vec::new();
    for &n in nodes {
        let node = arena.get(n);
        if node.kind == Kind::Text {
            continue;
        }
        let node_children = node.children.clone();
        let node_actionable = node.actionable;
        let node_role = node.role.clone();
        let node_name = node.name.clone();
        let children = interactive_only(arena, &node_children);
        if node_actionable || node_role.as_ref() == "heading" {
            let copy = arena.copy(n);
            arena.get_mut(copy).children = children;
            out.push(copy);
        } else if !children.is_empty() && (LANDMARKS.contains(&node_role.as_ref()) || !node_name.is_empty()) {
            let copy = arena.copy(n);
            arena.get_mut(copy).children = children;
            out.push(copy);
        } else {
            out.extend(children);
        }
    }
    out
}

const MAX_TEXT: usize = 160;

pub fn quote(s: &str, max: usize) -> String {
    let t = if utf16_len(s) > max { format!("{}…", utf16_take(s, max - 1)) } else { s.to_string() };
    format!("\"{}\"", t.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n"))
}

pub fn render_line(arena: &Arena, n: NodeId) -> String {
    let node = arena.get(n);
    if node.kind == Kind::Text {
        return format!("text {}", quote(&node.name, MAX_TEXT));
    }
    let mut line = match &node.ref_ {
        Some(ref_) => format!("[{ref_}] {}", node.role),
        None => node.role.to_string(),
    };
    if !node.name.is_empty() {
        line.push(' ');
        line.push_str(&quote(&node.name, MAX_TEXT));
    }
    if !node.states.is_empty() {
        line.push_str(&format!(" ({})", node.states.join(", ")));
    }
    if let Some(value) = &node.value {
        line.push_str(" = ");
        line.push_str(&if node.masked { format!("\"{MASK}\" (masked)") } else { quote(value, 200) });
    }
    if let Some(site) = &node.site {
        line.push_str(&format!(" (site {site})"));
    }
    if let Some(note) = &node.note {
        line.push_str(&format!(" ({note})"));
    }
    line
}

#[derive(Debug, Clone)]
pub struct RenderedLine {
    pub text: String,
    pub depth: usize,
    pub ref_: Option<String>,
    pub node: NodeId,
}

pub fn render_lines(arena: &Arena, roots: &[NodeId]) -> Vec<RenderedLine> {
    let mut lines: Vec<RenderedLine> = Vec::new();
    fn walk(arena: &Arena, n: NodeId, depth: usize, lines: &mut Vec<RenderedLine>) {
        let node = arena.get(n);
        lines.push(RenderedLine {
            text: format!("{}{}", "  ".repeat(depth), render_line(arena, n)),
            depth,
            ref_: node.ref_.clone(),
            node: n,
        });
        for &c in &node.children {
            walk(arena, c, depth + 1, lines);
        }
    }
    for &r in roots {
        walk(arena, r, 0, &mut lines);
    }
    lines
}

pub struct Budgeted {
    pub lines: Vec<RenderedLine>,
    pub cut_lines: usize,
    pub cut_refs: usize,
}

/// Applies the character budget before the known set is recorded. Without geometry (tier 1), lines are cut from
/// the end of the document.
pub fn apply_budget(lines: &[RenderedLine], budget: usize) -> Budgeted {
    let mut used = 0;
    let mut i = 0;
    while i < lines.len() {
        used += utf16_len(&lines[i].text) + 1;
        if used > budget {
            break;
        }
        i += 1;
    }
    let cut = &lines[i..];
    Budgeted {
        lines: lines[..i].to_vec(),
        cut_lines: cut.len(),
        cut_refs: cut.iter().filter(|l| l.ref_.is_some()).count(),
    }
}
