//! The window and the character budget, with tier 2 geometry: port of window.ts.

use std::collections::HashMap;

use crate::capture::Capture;
use crate::layout::{utf16_len, LayoutDocument};
use crate::outline::{Arena, NodeId, RenderedLine};

/// A vertical span in page CSS pixels (the main document's coordinates).
#[derive(Debug, Clone, Copy)]
pub struct Span {
    pub top: f64,
    pub bottom: f64,
}

/// Vertical offset of each captured frame's document origin in the main document, through its owner iframes.
fn frame_offsets(capture: &Capture, docs: &HashMap<String, LayoutDocument>) -> HashMap<String, f64> {
    let mut offsets = HashMap::new();
    if let Some(main) = capture.frames.first() {
        offsets.insert(main.frame_id.clone(), 0.0);
    }
    for frame in capture.frames.iter().skip(1) {
        let parent_offset = frame.parent_frame_id.as_ref().and_then(|id| offsets.get(id)).copied();
        let parent_doc = frame.parent_frame_id.as_ref().and_then(|id| docs.get(id));
        let doc = docs.get(&frame.frame_id);
        let (Some(parent_offset), Some(parent_doc), Some(owner_id)) = (parent_offset, parent_doc, frame.owner_backend_node_id)
        else {
            continue;
        };
        let owner = parent_doc.by_backend_id.get(&owner_id).and_then(|&i| parent_doc.by_index.get(i)).and_then(Option::as_ref);
        let Some(owner) = owner else { continue };
        let Some(bounds) = owner.bounds else { continue };
        // The child document starts at the owner's content box, and is scrolled by its own offset.
        let client_top = owner.client.map_or(0.0, |c| c[1]);
        let scroll_y = doc.map_or(0.0, |d| d.scroll_y);
        offsets.insert(frame.frame_id.clone(), parent_offset + bounds[1] + client_top - scroll_y);
    }
    offsets
}

/// Spans of outline nodes: their own box, else the union of their children's. Unknown geometry stays unset.
pub fn node_spans(
    arena: &Arena,
    roots: &[NodeId],
    capture: &Capture,
    docs: &HashMap<String, LayoutDocument>,
) -> HashMap<NodeId, Span> {
    let offsets = frame_offsets(capture, docs);
    let mut spans: HashMap<NodeId, Span> = HashMap::new();
    fn visit(
        arena: &Arena,
        n: NodeId,
        offsets: &HashMap<String, f64>,
        docs: &HashMap<String, LayoutDocument>,
        spans: &mut HashMap<NodeId, Span>,
    ) -> Option<Span> {
        let node = arena.get(n);
        let mut span: Option<Span> = None;
        let offset = offsets.get(node.frame_id.as_ref()).copied();
        let doc = docs.get(node.frame_id.as_ref());
        let box_ = node
            .backend_node_id
            .and_then(|id| doc?.by_backend_id.get(&id))
            .and_then(|&i| doc?.by_index.get(i))
            .and_then(Option::as_ref)
            .and_then(|layout_node| layout_node.bounds);
        if let (Some(box_), Some(offset)) = (box_, offset) {
            if box_[2] > 0.0 || box_[3] > 0.0 {
                span = Some(Span { top: offset + box_[1], bottom: offset + box_[1] + box_[3] });
            }
        }
        for &c in &node.children {
            let child = visit(arena, c, offsets, docs, spans);
            // An element's own box wins; the children's union is used only when it has none.
            if let (Some(child), true) = (child, box_.is_none()) {
                span = Some(match span {
                    Some(s) => Span { top: s.top.min(child.top), bottom: s.bottom.max(child.bottom) },
                    None => child,
                });
            }
        }
        if let Some(s) = span {
            spans.insert(n, s);
        }
        span
    }
    for &r in roots {
        visit(arena, r, &offsets, docs, &mut spans);
    }
    spans
}

pub fn window_span(mode: &str, scroll_y: f64, height: f64) -> Option<Span> {
    if mode == "page" {
        return None;
    }
    let extra = if mode == "near" { height } else { 0.0 };
    Some(Span { top: scroll_y - extra, bottom: scroll_y + height + extra })
}

fn count_refs(arena: &Arena, n: NodeId) -> usize {
    let node = arena.get(n);
    (node.ref_.is_some() as usize) + node.children.iter().map(|&c| count_refs(arena, c)).sum::<usize>()
}

pub struct Windowed {
    pub roots: Vec<NodeId>,
    pub above: usize,
    pub below: usize,
}

/// Keeps the nodes whose span meets the window, with the containers around them. Nodes without geometry are kept.
pub fn apply_window(
    arena: &mut Arena,
    roots: &[NodeId],
    spans: &HashMap<NodeId, Span>,
    window: Span,
) -> Windowed {
    let mut above = 0;
    let mut below = 0;
    fn filter(
        arena: &mut Arena,
        nodes: &[NodeId],
        spans: &HashMap<NodeId, Span>,
        window: Span,
        above: &mut usize,
        below: &mut usize,
    ) -> Vec<NodeId> {
        let mut out: Vec<NodeId> = Vec::new();
        for &n in nodes {
            let span = spans.get(&n).copied();
            if let Some(span) = span {
                if span.bottom < window.top {
                    *above += count_refs(arena, n);
                    continue;
                }
                if span.top > window.bottom {
                    *below += count_refs(arena, n);
                    continue;
                }
            }
            if arena.get(n).children.is_empty() {
                out.push(n);
            } else {
                let kids = arena.get(n).children.clone();
                let children = filter(arena, &kids, spans, window, above, below);
                let copy = arena.copy(n);
                arena.get_mut(copy).children = children;
                out.push(copy);
            }
        }
        out
    }
    let roots = filter(arena, roots, spans, window, &mut above, &mut below);
    Windowed { roots, above, below }
}

/// Distance of a span from the viewport: 0 when it overlaps.
pub fn distance(span: Option<&Span>, viewport: &Span) -> f64 {
    let Some(span) = span else { return 0.0 };
    if span.bottom < viewport.top {
        return viewport.top - span.bottom;
    }
    if span.top > viewport.bottom {
        return span.top - viewport.bottom;
    }
    0.0
}

pub struct DistanceBudgeted {
    pub lines: Vec<RenderedLine>,
    pub cut_lines: usize,
    pub cut_above: usize,
    pub cut_below: usize,
}

/// Cuts lines until the text fits, farthest from the viewport first and a child before its container, so the
/// outline stays a tree.
pub fn budget_by_distance(
    lines: &[RenderedLine],
    spans: &HashMap<NodeId, Span>,
    viewport: Span,
    budget: usize,
) -> DistanceBudgeted {
    let mut total: usize = lines.iter().map(|l| utf16_len(&l.text) + 1).sum();
    if total <= budget {
        return DistanceBudgeted { lines: lines.to_vec(), cut_lines: 0, cut_above: 0, cut_below: 0 };
    }
    // A container is as close as its closest descendant line.
    let mut dist: Vec<f64> = lines.iter().map(|l| distance(spans.get(&l.node), &viewport)).collect();
    for i in (0..lines.len()).rev() {
        let mut j = i + 1;
        while j < lines.len() && lines[j].depth > lines[i].depth {
            if dist[j] < dist[i] {
                dist[i] = dist[j];
            }
            j += 1;
        }
    }
    let mut order: Vec<usize> = (0..lines.len()).collect();
    order.sort_by(|&a, &b| {
        dist[b]
            .partial_cmp(&dist[a])
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(lines[b].depth.cmp(&lines[a].depth))
            .then(b.cmp(&a))
    });
    let mut cut: Vec<bool> = vec![false; lines.len()];
    let mut cut_count = 0;
    let mut cut_above = 0;
    let mut cut_below = 0;
    for &i in &order {
        if total <= budget {
            break;
        }
        cut[i] = true;
        cut_count += 1;
        total -= utf16_len(&lines[i].text) + 1;
        if lines[i].ref_.is_some() {
            let span = spans.get(&lines[i].node);
            if let Some(span) = span {
                if span.bottom < viewport.top {
                    cut_above += 1;
                    continue;
                }
            }
            cut_below += 1;
        }
    }
    let lines: Vec<RenderedLine> =
        lines.iter().enumerate().filter(|(i, _)| !cut[*i]).map(|(_, l)| l.clone()).collect();
    DistanceBudgeted { lines, cut_lines: cut_count, cut_above, cut_below }
}
