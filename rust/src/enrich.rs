//! Joins tier 2 into one frame's outline: port of enrich.ts.

use std::collections::{HashMap, HashSet};

use crate::capture::FrameCapture;
use crate::layout::{
    children_of, is_native_control, is_rendered, labels_of, layout_hint, layout_role, layout_signal, name_sources,
    pairs_get, LayoutDocument, LayoutNode,
};
use crate::outline::{Arena, Base, Kind, LayoutMark, NodeId, ONode};

#[derive(Debug, Default)]
pub struct EnrichStats {
    pub added: u32,
    pub promoted: u32,
}

pub struct Enriched {
    pub roots: Vec<NodeId>,
    pub stats: EnrichStats,
}

const NO_VALUE_TYPES: [&str; 6] = ["checkbox", "radio", "button", "submit", "reset", "image"];

/// A form control whose value the page shows: a text-like input, a textarea or a select.
fn holds_value(node: &LayoutNode) -> bool {
    if node.tag == "textarea" || node.tag == "select" {
        return true;
    }
    node.tag == "input"
        && !NO_VALUE_TYPES.contains(&pairs_get(&node.attrs, "type").unwrap_or("").to_lowercase().as_str())
}

/// Whether the layout node `inner` is `outer` or inside it, in the light DOM of one document.
fn within(doc: &LayoutDocument, inner: usize, outer: usize) -> bool {
    let mut i = inner as i64;
    while i >= 0 {
        if i as usize == outer {
            return true;
        }
        i = match doc.by_index.get(i as usize) {
            Some(Some(node)) => node.parent,
            _ => -1,
        };
    }
    false
}

fn norm(t: &str) -> String {
    t.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

struct Ctx<'a> {
    doc: &'a LayoutDocument,
    children: Vec<Vec<usize>>,
    by_backend: HashMap<u64, NodeId>,
    actionable: HashSet<usize>,
}

impl<'a> Ctx<'a> {
    fn order_of(&self, arena: &Arena, n: NodeId) -> i64 {
        arena
            .get(n)
            .backend_node_id
            .and_then(|id| self.doc.by_backend_id.get(&id))
            .map_or(-1, |&i| i as i64)
    }

    fn inside_actionable(&self, node: &LayoutNode) -> bool {
        let mut p = node.parent;
        while p >= 0 {
            let Some(Some(layout_node)) = self.doc.by_index.get(p as usize) else { break };
            if self.actionable.contains(&layout_node.index) {
                return true;
            }
            p = layout_node.parent;
        }
        false
    }

    fn nearest_outline_ancestor(&self, arena: &Arena, node: &LayoutNode) -> Option<NodeId> {
        let mut p = node.parent;
        while p >= 0 {
            let Some(Some(layout_node)) = self.doc.by_index.get(p as usize) else { break };
            if let Some(&o) = self.by_backend.get(&layout_node.backend_node_id) {
                if arena.get(o).kind == Kind::Element {
                    return Some(o);
                }
            }
            p = layout_node.parent;
        }
        None
    }
}

fn index_nodes(arena: &Arena, nodes: &[NodeId], into: &mut HashMap<u64, NodeId>) {
    for &n in nodes {
        let node = arena.get(n);
        if let Some(id) = node.backend_node_id {
            into.entry(id).or_insert(n);
        }
        index_nodes(arena, &node.children, into);
    }
}

pub fn enrich_frame(
    arena: &mut Arena,
    roots: Vec<NodeId>,
    doc: &LayoutDocument,
    frame: &FrameCapture,
) -> Enriched {
    let mut stats = EnrichStats::default();
    let mut by_backend: HashMap<u64, NodeId> = HashMap::new();
    index_nodes(arena, &roots, &mut by_backend);
    let children = children_of(doc);

    // Whether an element (or an ancestor) is already actionable: AX refs first, then layout refs as they are added.
    let mut actionable: HashSet<usize> = HashSet::new();
    for (&backend_id, &n) in &by_backend {
        if arena.get(n).actionable {
            if let Some(&i) = doc.by_backend_id.get(&backend_id) {
                actionable.insert(i);
            }
        }
    }
    let mut ctx = Ctx { doc, children, by_backend, actionable };
    let base = Base::of(frame);
    let mut roots = roots;

    // The children list of a parent: the roots list for the virtual top node.
    fn children_list<'b>(
        arena: &'b mut Arena,
        roots: &'b mut Vec<NodeId>,
        parent: Option<NodeId>,
    ) -> &'b mut Vec<NodeId> {
        match parent {
            Some(id) => &mut arena.get_mut(id).children,
            None => roots,
        }
    }

    // `splice` from the original: place the created node under its nearest accessibility ancestor, moving outline
    // nodes that are inside the new element under it, in document order among its siblings.
    fn splice(
        arena: &mut Arena,
        ctx: &mut Ctx,
        roots: &mut Vec<NodeId>,
        node: &LayoutNode,
        created: NodeId,
        register_as: u64,
    ) {
        let parent = ctx.nearest_outline_ancestor(arena, node);
        // Outline nodes that are inside the new element in the DOM move under it.
        let siblings: Vec<NodeId> = children_list(arena, roots, parent).clone();
        let mut moved: Vec<NodeId> = Vec::new();
        let mut kept: Vec<NodeId> = Vec::new();
        for child in siblings {
            let child_index = arena
                .get(child)
                .backend_node_id
                .and_then(|id| ctx.doc.by_backend_id.get(&id))
                .copied();
            match child_index {
                Some(ci) if within(ctx.doc, ci, node.index) => moved.push(child),
                _ => kept.push(child),
            }
        }
        // Text that only repeats the new node's name is dropped, as for nodes from the accessibility tree.
        let created_name = norm(&arena.get(created).name);
        for i in (0..kept.len()).rev() {
            let c = kept[i];
            let cnode = arena.get(c);
            let c_index = if cnode.kind == Kind::Text {
                cnode.backend_node_id.and_then(|id| ctx.doc.by_backend_id.get(&id)).copied()
            } else {
                None
            };
            if let Some(ci) = c_index {
                let cn = &ctx.doc.by_index[ci];
                if let Some(cn) = cn {
                    if cn.tag != "#text"
                        && within(ctx.doc, node.index, ci)
                        && created_name.contains(norm(&arena.get(c).name).as_str())
                    {
                        kept.remove(i);
                    }
                }
            }
        }
        let moved: Vec<NodeId> = moved
            .into_iter()
            .filter(|&c| {
                let cn = arena.get(c);
                !(cn.kind == Kind::Text
                    && !arena.get(created).name.is_empty()
                    && created_name.contains(norm(&cn.name).as_str()))
            })
            .collect();
        arena.get_mut(created).children = moved;
        let position = node.index as i64;
        let at = kept.iter().position(|&c| ctx.order_of(arena, c) > position).unwrap_or(kept.len());
        kept.insert(at, created);
        *children_list(arena, roots, parent) = kept;
        ctx.by_backend.insert(register_as, created);
    }

    for node in doc.by_index.iter().flatten() {
        if node.tag == "#text" {
            continue;
        }
        // A native checkbox or radio that is not rendered (display: none): promoted onto its visible label.
        if node.tag == "input"
            && (pairs_get(&node.attrs, "type").unwrap_or("") == "checkbox"
                || pairs_get(&node.attrs, "type").unwrap_or("") == "radio")
            && node.bounds.is_none()
            && !ctx.by_backend.contains_key(&node.backend_node_id)
        {
            let label = labels_of(doc, node).into_iter().find(|l| is_rendered(l));
            let Some(label) = label else { continue };
            let name = doc.text(label.index, 120, &ctx.children);
            let mut created = ONode::new(
                Kind::Element,
                pairs_get(&node.attrs, "type").unwrap_or(""),
                pairs_get(&node.attrs, "type").unwrap_or(""),
                name,
                &base,
            );
            created.states = vec![if node.checked { "checked" } else { "unchecked" }.to_string()];
            created.actionable = true;
            created.backend_node_id = Some(node.backend_node_id);
            created.layout = Some(LayoutMark {
                tag: node.tag.clone(),
                digest: String::new(),
                names: name_sources(doc, node, &ctx.children),
            });
            created.note = Some("hidden input, acted on through its label".to_string());
            let created = arena.add(created);
            splice(arena, &mut ctx, &mut roots, label, created, label.backend_node_id);
            // The label's own outline lines are now this node's name.
            arena.get_mut(created).children = Vec::new();
            ctx.actionable.insert(node.index);
            ctx.actionable.insert(label.index);
            stats.promoted += 1;
            continue;
        }
        let existing = ctx.by_backend.get(&node.backend_node_id).copied();
        if existing.map_or(false, |e| arena.get(e).actionable) {
            continue;
        }
        if !is_rendered(node) {
            continue;
        }
        let parent = node.parent;
        let parent_node = if parent >= 0 { doc.by_index.get(parent as usize).and_then(Option::as_ref) } else { None };
        let Some(signal) = layout_signal(node, parent_node) else { continue };
        if ctx.inside_actionable(node)
            && !is_native_control(node)
            && !existing.map_or(false, |e| !arena.get(e).name.is_empty())
        {
            continue;
        }
        let digest = doc.digest(node.index, 80, &ctx.children);
        // A field is named by its aria-label, labels or title, never by what it holds.
        let name = if holds_value(node) {
            let labelled = labels_of(doc, node)
                .iter()
                .map(|l| doc.text(l.index, 120, &ctx.children))
                .collect::<Vec<_>>()
                .join(" ")
                .trim()
                .to_string();
            first_non_empty(&[
                pairs_get(&node.attrs, "aria-label").map(str::to_string),
                Some(labelled),
                pairs_get(&node.attrs, "title").map(str::to_string),
            ])
        } else {
            first_non_empty(&[
                Some(doc.text(node.index, 120, &ctx.children)),
                pairs_get(&node.attrs, "aria-label").map(str::to_string),
                pairs_get(&node.attrs, "title").map(str::to_string),
            ])
        };
        if let Some(e) = existing {
            if arena.get(e).kind == Kind::Element {
                // An outline node without a ref (for example a named group) becomes actionable in place.
                let node_mut = arena.get_mut(e);
                node_mut.actionable = true;
                node_mut.layout = Some(LayoutMark {
                    tag: node.tag.clone(),
                    digest: digest.clone(),
                    names: name_sources(doc, node, &ctx.children),
                });
                if node_mut.name.is_empty() {
                    node_mut.name = std::rc::Rc::from(name.as_str());
                }
                ctx.actionable.insert(node.index);
                stats.added += 1;
                continue;
            }
        }
        let mut created = ONode::new(Kind::Element, &format!("layout:{}", node.tag), layout_role(node, signal), name, &base);
        created.actionable = true;
        created.backend_node_id = Some(node.backend_node_id);
        created.layout =
            Some(LayoutMark { tag: node.tag.clone(), digest, names: name_sources(doc, node, &ctx.children) });
        if created.name.is_empty() {
            created.note = Some(layout_hint(node));
        }
        // Its value is not read (the accessibility tree has no node for it): a screenshot blanks it.
        created.masked = holds_value(node);
        let created = arena.add(created);
        splice(arena, &mut ctx, &mut roots, node, created, node.backend_node_id);
        ctx.actionable.insert(node.index);
        stats.added += 1;
    }
    Enriched { roots, stats: EnrichStats { added: stats.added, promoted: stats.promoted } }
}

/// The first non-empty string, as JavaScript's `a || b || c || ''`.
fn first_non_empty(options: &[Option<String>]) -> String {
    for o in options {
        if let Some(s) = o {
            if !s.is_empty() {
                return s.clone();
            }
        }
    }
    String::new()
}
