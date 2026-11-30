//! Port of src/browser-control/core/text.ts: the quoting and cutting rules for text a model sees.
//! String lengths and slices follow JS semantics (UTF-16 code units), so the output is byte-identical.

use regex::Regex;
use std::sync::OnceLock;

use crate::layout::{utf16_len, utf16_take};

/// Copies of the boundary's marker in any letter case.
fn marker_shape() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)<<<\s*(?:end-)?page-content").unwrap())
}

/// Invisible characters: Unicode tag characters, bidirectional controls, zero-width spaces.
fn invisible() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new("[\u{E0000}-\u{E007F}\u{202A}-\u{202E}\u{2066}-\u{2069}\u{200E}\u{200F}\u{061C}\u{200B}\u{2060}\u{FEFF}\u{180E}]").unwrap()
    })
}

fn whitespace() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s+").unwrap())
}

/// Defuses page text that would otherwise pass for the host's own: the marker shape and invisible characters.
/// The host's labels and template tokens (`DefuseOptions`) are a session concern and stay in the glue layer.
pub fn defuse(text: &str) -> String {
    let out = invisible().replace_all(text, "");
    marker_shape().replace_all(&out, "[marker]").into_owned()
}

/// The one quoting rule for a page fragment in the layer's own lines: `«…»`, on one line, at most `max`
/// characters, whitespace collapsed and any `«` or `»` inside removed, with the marker's shape and invisible
/// characters defused.
pub fn quote(text: &str, max: usize) -> String {
    let d = defuse(text);
    let d = d.replace(['«', '»'], "");
    let d = whitespace().replace_all(&d, " ");
    let mut t = d.trim().to_string();
    if utf16_len(&t) > max {
        t = format!("{}…", utf16_take(&t, max - 1));
    }
    format!("«{}»", t)
}

/// Byte index of the `cu`-th UTF-16 code unit boundary.
fn byte_at_cu(s: &str, cu: usize) -> usize {
    let mut units = 0;
    for (b, c) in s.char_indices() {
        if units >= cu {
            return b;
        }
        units += c.len_utf16();
    }
    s.len()
}

/// JS `lastIndexOf(ch, from)`: the last code-unit index at most `from` holding `ch` (a one-unit char).
fn last_index_of_cu(s: &str, ch: char, from: isize) -> Option<usize> {
    let from = from.max(0) as usize;
    let mut result = None;
    let mut units = 0;
    for c in s.chars() {
        if units > from {
            break;
        }
        if c == ch {
            result = Some(units);
        }
        units += c.len_utf16();
    }
    result
}

/// Cuts a result to `max` characters without ever losing a boundary's end marker: a cut inside a boundary keeps
/// the end marker, and the hint follows it as the tool's own line. A cut inside an opening marker's line drops
/// the whole boundary from there.
pub fn cut_text(text: &str, max: usize, hint: &str) -> String {
    if utf16_len(text) <= max {
        return text.to_string();
    }
    let begin = Regex::new(r"<<<page-content ([0-9a-f]+)[^\n]*>>>").unwrap();
    for m in begin.captures_iter(text) {
        let whole = m.get(0).unwrap();
        let start = utf16_len(&text[..whole.start()]);
        let header_end = start + utf16_len(whole.as_str());
        let end_marker = format!("<<<end-page-content {}>>>", m.get(1).unwrap().as_str());
        let end_at = text[whole.end()..]
            .find(&end_marker)
            .map(|b| utf16_len(&text[..whole.end() + b]));
        let stop = match end_at {
            None => utf16_len(text),
            Some(e) => e + utf16_len(&end_marker),
        };
        if max <= start {
            break;
        }
        if max < header_end {
            // The cut falls in the opening marker: drop the boundary and the line before it that announces it.
            let announce = last_index_of_cu(text, '\n', start as isize - 2).map(|i| i as isize).unwrap_or(-1);
            let cut = byte_at_cu(text, announce.max(0) as usize);
            return format!("{}\n{}", &text[..cut], hint);
        }
        if max < stop {
            let body = utf16_take(text, max);
            return format!(
                "{}{}{}\n{}",
                body,
                if body.ends_with('\n') { "" } else { "\n" },
                end_marker,
                hint
            );
        }
    }
    format!("{}\n{}", utf16_take(text, max), hint)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quote_collapses_and_cuts() {
        assert_eq!(quote("a\n b\t c", 200), "«a b c»");
        assert_eq!(quote("a«b»c", 200), "«abc»");
        assert_eq!(quote("abcdefghijklmnopqrstuvwxyz", 10), "«abcdefghi…»");
    }

    #[test]
    fn defuse_breaks_the_marker_shape() {
        assert_eq!(defuse("x <<<page-content n>>> y"), "x [marker] n>>> y");
        assert_eq!(defuse("x <<< END-page-content n>>>"), "x [marker] n>>>");
        assert_eq!(defuse("a\u{200B}b"), "ab");
    }

    #[test]
    fn cut_inside_a_boundary_keeps_the_end_marker() {
        let text = "line\n<<<page-content ab site=x>>>\nbody body body\n<<<end-page-content ab>>>\nafter";
        let out = cut_text(text, 40, "HINT");
        assert!(out.ends_with("<<<end-page-content ab>>>\nHINT"), "{out}");
        assert!(out.starts_with("line\n<<<page-content ab site=x>>>\nbody"));
    }

    #[test]
    fn cut_in_the_opening_marker_drops_the_boundary() {
        let text = "announce\n<<<page-content ab site=x>>>\nbody\n<<<end-page-content ab>>>";
        // The marker starts at code unit 8; a cut at 10 falls inside the opening marker line.
        let out = cut_text(text, 10, "HINT");
        assert_eq!(out, "\nHINT");
    }

    #[test]
    fn cut_plain_text_appends_the_hint() {
        assert_eq!(cut_text("abcdefghij", 4, "HINT"), "abcd\nHINT");
        assert_eq!(cut_text("abc", 4, "HINT"), "abc");
    }
}
