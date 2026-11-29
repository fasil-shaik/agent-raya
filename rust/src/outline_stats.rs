//! Outline stats helpers: port of src/raya/outline-stats.ts (the parts that were not the shared estimator).

use crate::tokens::estimate_tokens;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TextStats {
    pub lines: u64,
    pub chars: u64,
    pub estimated_tokens: u64,
}

pub fn text_stats(text: &str) -> TextStats {
    TextStats {
        lines: if text.is_empty() { 0 } else { text.split('\n').count() as u64 },
        chars: text.len() as u64,
        estimated_tokens: estimate_tokens(text),
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DiffSavings {
    /// Resending the whole outline after the action.
    pub full: TextStats,
    /// Sending only the rendered changes since the last outline.
    pub changes: TextStats,
    /// Estimated tokens saved on the step, and the same saving as a share of the full outline.
    pub saved_tokens: u64,
    pub saved_fraction: f64,
}

/// Compares resending a full outline with sending only the changes rendered from a snapshot diff.
pub fn diff_savings(full_outline: &str, rendered_changes: &str) -> DiffSavings {
    let full = text_stats(full_outline);
    let changes = text_stats(rendered_changes);
    let saved_tokens = full.estimated_tokens - changes.estimated_tokens;
    DiffSavings {
        full,
        changes,
        saved_tokens,
        saved_fraction: if full.estimated_tokens == 0 {
            0.0
        } else {
            saved_tokens as f64 / full.estimated_tokens as f64
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::diff::{apply_diff, compact_ops, diff_lines, render_diff};

    #[test]
    fn counts_lines_characters_and_estimated_tokens() {
        assert_eq!(text_stats("one\ntwo"), TextStats { lines: 2, chars: 7, estimated_tokens: 2 });
        assert_eq!(text_stats(""), TextStats { lines: 0, chars: 0, estimated_tokens: 0 });
    }

    #[test]
    fn shows_most_of_a_pages_tokens_are_saved_when_a_step_changes_little() {
        let before: Vec<String> = (1..=40).map(|i| format!("  [e{i}] button \"Button {i}\"")).collect();
        // One ordinary step: a button's state flips and a dialog opens.
        let mut after: Vec<String> =
            before.iter().map(|l| l.replace("[e10]", "[e10] (focused)")).collect();
        after.push("    dialog \"Save changes?\"".to_string());
        after.push("      [e41] button \"Cancel\"".to_string());
        after.push("      [e42] button \"Save\"".to_string());

        let ops = diff_lines(&before, &after).unwrap();
        assert_eq!(apply_diff(&before, &compact_ops(&ops)).unwrap(), after);

        let rendered = render_diff(&ops, 1);
        let savings = diff_savings(&after.join("\n"), &rendered.text);
        assert!(savings.saved_tokens > 0);
        assert!(savings.saved_fraction > 0.8);
        assert!(savings.changes.lines < savings.full.lines / 4);
    }

    #[test]
    fn is_zero_for_an_empty_outline() {
        let savings = diff_savings("", "");
        assert_eq!(savings.saved_tokens, 0);
        assert_eq!(savings.saved_fraction, 0.0);
    }
}
