//! An observation: the stitched outline with refs, cut to the budget, with every omission stated: port of observe.ts.

use std::collections::HashMap;

use crate::capture::Capture;
use crate::hash::fingerprint;
use crate::layout::{children_of, LayoutDocument};
use crate::outline::{
    apply_budget, assign_refs, interactive_only, render_lines, stitch_frames, Arena, NodeId, MAX_TREE_DEPTH,
};
use crate::refs::RefRegistry;
use crate::window::{apply_window, budget_by_distance, node_spans, window_span, Span};

/// Containers whose content identifies a record.
const RECORD_ROLES: [&str; 4] = ["row", "listitem", "article", "treeitem"];
pub const RECORD_DIGEST_CHARS: usize = 2_000;

/// The default budget: 30,000 characters.
pub const DEFAULT_BUDGET: usize = 30_000;

pub struct ObserveOptions {
    pub mode: String,
    pub window: Option<String>,
    pub scope: Option<(String, u64)>,
    pub budget: usize,
}

#[derive(Debug, Default, PartialEq)]
pub struct FrameCounts {
    pub captured: u32,
    pub skipped: u32,
    pub failed: u32,
}

pub struct ObservationOut {
    pub header: String,
    pub body: String,
    pub notices: Vec<String>,
    pub refs: Vec<String>,
    pub status: &'static str,
    pub frames: FrameCounts,
    /// The values this observation masks; never printed.
    pub secrets: Vec<String>,
}

/// A number as `toLocaleString('en')` prints it: thousands separated by commas.
fn locale_number(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// JS `Math.round` for non-negative numbers (half up).
fn js_round(v: f64) -> i64 {
    v.round() as i64
}

fn find_scope(arena: &Arena, nodes: &[NodeId], frame_id: &str, backend_node_id: u64) -> Option<NodeId> {
    for &n in nodes {
        let node = arena.get(n);
        if node.frame_id.as_ref() == frame_id && node.backend_node_id == Some(backend_node_id) {
            return Some(n);
        }
        if let Some(inner) = find_scope(arena, &node.children, frame_id, backend_node_id) {
            return Some(inner);
        }
    }
    None
}

pub fn build_observation(
    arena: &mut Arena,
    capture: &Capture,
    registry: &mut RefRegistry,
    options: &ObserveOptions,
) -> ObservationOut {
    let stitched = stitch_frames(arena, capture);
    let roots = stitched.roots.clone();
    let docs: &HashMap<String, LayoutDocument> = &stitched.docs;

    // The record context: the enclosing row, list item, article or tree item, and a fingerprint of its content.
    let mut context_missing = false;
    assign_refs(arena, &roots, &mut |arena: &Arena, node, _nth, ancestors| {
        let n = arena.get(node);
        let container = ancestors.iter().rev().find(|&&a| {
            let an = arena.get(a);
            RECORD_ROLES.contains(&an.role.as_ref())
                && an.backend_node_id.is_some()
                && an.frame_id == n.frame_id
        });
        if let Some(&container) = container {
            let doc = docs.get(n.frame_id.as_ref());
            let layout_node = doc
                .and_then(|d| d.by_backend_id.get(&container_backend(arena, container)))
                .and_then(|&i| doc?.by_index.get(i))
                .and_then(Option::as_ref);
            match (doc, layout_node) {
                (Some(doc), Some(layout_node)) => {
                    let children = children_of(doc);
                    let _digest = fingerprint(&doc.digest(layout_node.index, RECORD_DIGEST_CHARS, &children));
                }
                _ => context_missing = true,
            }
        }
        registry.assign(
            capture.tab_id,
            n.session_id.as_deref(),
            n.frame_id.as_ref(),
            n.loader_id.as_ref(),
            n.backend_node_id.unwrap_or(0),
        )
    });

    fn container_backend(arena: &Arena, n: NodeId) -> u64 {
        arena.get(n).backend_node_id.unwrap_or(0)
    }

    let mut notices: Vec<String> = Vec::new();
    if context_missing {
        notices.push(
            "… some refs inside rows or list items have no record context: their frame has no layout snapshot."
                .to_string(),
        );
    }
    let mut selected = roots.clone();
    if let Some((frame_id, backend)) = &options.scope {
        let node = find_scope(arena, &roots, frame_id, *backend);
        selected = node.map_or(Vec::new(), |n| vec![n]);
        if node.is_none() {
            notices.push("The scope element is not in the current page.".to_string());
        }
    }
    // The window: needs layout geometry; a scoped snapshot is printed whole.
    let v = &capture.viewport;
    let spans = if capture.layout.is_some() && v.is_some() {
        Some(node_spans(arena, &roots, capture, docs))
    } else {
        None
    };
    let viewport_span = v.as_ref().map(|v| Span { top: v.scroll_y, bottom: v.scroll_y + v.height });
    let window_mode = options.window.as_deref().unwrap_or("near");
    let view = match (&spans, v, &options.scope) {
        (Some(_), Some(v), None) => window_span(window_mode, v.scroll_y, v.height),
        _ => None,
    };
    if let (Some(view), Some(spans)) = (view, &spans) {
        let windowed = apply_window(arena, &selected, spans, view);
        selected = windowed.roots;
        let where_ = if window_mode == "viewport" { "the viewport" } else { "the window" };
        if windowed.above > 0 {
            notices.push(format!(
                "… {} more actionable elements above {}. Scroll up, or use window \"page\" or find.",
                windowed.above, where_
            ));
        }
        if windowed.below > 0 {
            notices.push(format!(
                "… {} more actionable elements below {}. Scroll down, or use window \"page\" or find.",
                windowed.below, where_
            ));
        }
    }
    if options.mode == "interactive" {
        selected = interactive_only(arena, &selected);
    }

    let all = render_lines(arena, &selected);
    let lines;
    if let (Some(spans), Some(viewport_span)) = (&spans, viewport_span) {
        // Lines farthest from the viewport are cut first.
        let cut = budget_by_distance(&all, spans, viewport_span, options.budget);
        if cut.cut_lines > 0 {
            notices.push(format!(
                "… outline cut at {} characters, farthest from the viewport first: {} lines, {} actionable elements above and {} below not shown. Use scope, mode \"interactive\" or find to see them.",
                locale_number(options.budget),
                cut.cut_lines,
                cut.cut_above,
                cut.cut_below
            ));
        }
        lines = cut.lines;
    } else {
        let cut = apply_budget(&all, options.budget);
        if cut.cut_lines > 0 {
            notices.push(format!(
                "… outline cut at {} characters: {} more lines, {} actionable elements not shown. Use scope, mode \"interactive\" or find to see them.",
                locale_number(options.budget),
                cut.cut_lines,
                cut.cut_refs
            ));
        }
        lines = cut.lines;
    }
    let cut_lines = all.len() - lines.len();

    let mut counts = FrameCounts::default();
    let mut by_reason: Vec<(String, Vec<String>)> = Vec::new();
    for frame in &capture.frames {
        match frame.status.as_str() {
            "captured" => counts.captured += 1,
            "skipped" => counts.skipped += 1,
            "failed" => counts.failed += 1,
            _ => {}
        }
        if frame.status == "captured" {
            continue;
        }
        let reason = if frame.status == "failed" {
            format!("capture failed ({})", frame.reason.as_deref().unwrap_or(""))
        } else {
            frame.reason.clone().unwrap_or_else(|| "skipped".to_string())
        };
        if let Some(entry) = by_reason.iter_mut().find(|(r, _)| *r == reason) {
            entry.1.push(frame.url.clone());
        } else {
            by_reason.push((reason, vec![frame.url.clone()]));
        }
    }
    for (reason, urls) in &by_reason {
        notices.push(format!(
            "… {} frame{} not captured: {}.",
            urls.len(),
            if urls.len() > 1 { "s" } else { "" },
            reason
        ));
    }
    // Captured content left out because its iframe is not in the outline.
    let lost = stitched.orphans.iter().filter(|o| o.status == "captured").count();
    if lost > 0 {
        notices.push(if lost > 1 {
            format!(
                "… {lost} captured frames could not be placed under their iframes (not in the accessibility tree, for example inside aria-hidden) and are not shown; a screenshot paints over them."
            )
        } else {
            "… 1 captured frame could not be placed under its iframe (not in the accessibility tree, for example inside aria-hidden) and is not shown; a screenshot paints over it.".to_string()
        });
    }
    if capture.frames.first().map_or(true, |f| f.status != "captured") {
        notices.push("The main frame could not be captured.".to_string());
    }
    if stitched.deep_cut > 0 {
        let deep_cut = stitched.deep_cut;
        notices.push(format!(
            "… {} part{} of the page {} nested deeper than {} levels: only controls the layout snapshot finds there are listed, under the deepest element shown.",
            deep_cut,
            if deep_cut > 1 { "s" } else { "" },
            if deep_cut > 1 { "are" } else { "is" },
            MAX_TREE_DEPTH
        ));
    }
    if stitched.unknown_masked > 0 {
        let unknown_masked = stitched.unknown_masked;
        notices.push(format!(
            "… {} field value{} masked because the field's attributes could not be read.",
            unknown_masked,
            if unknown_masked > 1 { "s are" } else { " is" }
        ));
    }
    if capture.layout.is_none() {
        notices.push(format!(
            "Layout was not captured{}: the outline is built from the accessibility tree alone, the whole page is printed, and elements without an accessibility role are not listed.",
            capture.layout_error.as_ref().map_or(String::new(), |e| format!(" ({e})"))
        ));
    } else if stitched.layout.frames < counts.captured {
        notices.push(format!(
            "… layout is missing for {} captured frame(s); their elements without an accessibility role are not listed.",
            counts.captured - stitched.layout.frames
        ));
    }

    let header = [
        if capture.title.is_empty() { "(untitled)".to_string() } else { capture.title.clone() },
        capture.url.clone(),
        v.as_ref().map_or(String::new(), |v| {
            format!(
                "viewport {}–{} of {} px",
                js_round(v.scroll_y),
                js_round(v.scroll_y + v.height),
                js_round(v.content_height)
            )
        }),
    ]
    .iter()
    .filter(|s| !s.is_empty())
    .cloned()
    .collect::<Vec<_>>()
    .join(" · ");

    let partial = counts.failed > 0 || counts.skipped > 0 || cut_lines > 0 || lost > 0;
    ObservationOut {
        header,
        body: lines.iter().map(|l| l.text.clone()).collect::<Vec<_>>().join("\n"),
        notices,
        refs: lines.iter().filter_map(|l| l.ref_.clone()).collect(),
        status: if partial { "partial" } else { "complete" },
        frames: counts,
        secrets: stitched.secrets,
    }
}
