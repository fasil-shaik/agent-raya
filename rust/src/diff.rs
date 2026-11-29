//! Snapshot diffs: port of src/browser-control/core/perception/diff.ts.
//!
//! Because refs are durable, the page state after an action can be the changes since the outline the session last
//! saw. The diff is exact: the previous outline with it applied is the fresh outline.

const MAX_LINES: usize = 4_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Keep,
    Add,
    Remove,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiffOp {
    pub op: Op,
    pub line: String,
}

fn keep(line: String) -> DiffOp {
    DiffOp { op: Op::Keep, line }
}

/// A line-level edit script by longest common subsequence. None when either side exceeds MAX_LINES.
pub fn diff_lines(prev: &[String], next: &[String]) -> Option<Vec<DiffOp>> {
    if prev.len() > MAX_LINES || next.len() > MAX_LINES {
        return None;
    }
    // Trim the common head and tail first; most diffs are small changes in a long outline.
    let mut head = 0;
    while head < prev.len() && head < next.len() && prev[head] == next[head] {
        head += 1;
    }
    let mut tail = 0;
    while tail < prev.len() - head
        && tail < next.len() - head
        && prev[prev.len() - 1 - tail] == next[next.len() - 1 - tail]
    {
        tail += 1;
    }
    let a = &prev[head..prev.len() - tail];
    let b = &next[head..next.len() - tail];
    let n = a.len();
    let m = b.len();
    // MAX_LINES fits in u16, so the table stays small.
    let mut lcs = vec![vec![0u16; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            lcs[i][j] = if a[i] == b[j] {
                lcs[i + 1][j + 1] + 1
            } else {
                lcs[i][j + 1].max(lcs[i + 1][j])
            };
        }
    }
    let mut ops: Vec<DiffOp> = prev[..head].iter().cloned().map(keep).collect();
    let mut i = 0;
    let mut j = 0;
    while i < n && j < m {
        if a[i] == b[j] {
            ops.push(keep(a[i].clone()));
            i += 1;
            j += 1;
        } else if lcs[i + 1][j] >= lcs[i][j + 1] {
            ops.push(DiffOp { op: Op::Remove, line: a[i].clone() });
            i += 1;
        } else {
            ops.push(DiffOp { op: Op::Add, line: b[j].clone() });
            j += 1;
        }
    }
    while i < n {
        ops.push(DiffOp { op: Op::Remove, line: a[i].clone() });
        i += 1;
    }
    while j < m {
        ops.push(DiffOp { op: Op::Add, line: b[j].clone() });
        j += 1;
    }
    ops.extend(prev[prev.len() - tail..].iter().cloned().map(keep));
    Some(ops)
}

/// The edit script without the kept lines' text: runs of kept lines become counts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CompactOp {
    Keep(usize),
    Add(String),
    Remove(String),
}

pub fn compact_ops(ops: &[DiffOp]) -> Vec<CompactOp> {
    let mut out: Vec<CompactOp> = Vec::new();
    for DiffOp { op, line } in ops {
        match op {
            Op::Keep => match out.last_mut() {
                Some(CompactOp::Keep(n)) => *n += 1,
                _ => out.push(CompactOp::Keep(1)),
            },
            Op::Add => out.push(CompactOp::Add(line.clone())),
            Op::Remove => out.push(CompactOp::Remove(line.clone())),
        }
    }
    out
}

fn expand(prev: &[String], script: &[CompactOp]) -> Vec<DiffOp> {
    let mut out = Vec::new();
    let mut i = 0;
    for op in script {
        match op {
            CompactOp::Keep(n) => {
                for _ in 0..*n {
                    out.push(keep(prev[i].clone()));
                    i += 1;
                }
            }
            CompactOp::Add(line) => out.push(DiffOp { op: Op::Add, line: line.clone() }),
            CompactOp::Remove(line) => {
                out.push(DiffOp { op: Op::Remove, line: line.clone() });
                i += 1;
            }
        }
    }
    out
}

/// Applies a compact edit script to the previous lines; the result is the next outline.
pub fn apply_diff(prev: &[String], script: &[CompactOp]) -> Result<Vec<String>, String> {
    let ops = expand(prev, script);
    let mut out = Vec::new();
    let mut i = 0;
    for DiffOp { op, line } in &ops {
        if *op == Op::Add {
            out.push(line.clone());
            continue;
        }
        if prev.get(i) != Some(line) {
            return Err(format!("Diff does not apply at line {i}: expected {line:?}"));
        }
        if *op == Op::Keep {
            out.push(line.clone());
        }
        i += 1;
    }
    if i != prev.len() {
        return Err("Diff does not consume the previous outline".to_string());
    }
    Ok(out)
}

/// The element ref a line starts with, such as `  [e7] textbox ...` -> "e7".
fn ref_of(line: &str) -> Option<&str> {
    let trimmed = line.trim_start();
    let inner = trimmed.strip_prefix('[')?;
    let end = inner.find(']')?;
    let candidate = &inner[..end];
    if !candidate.is_empty() && candidate.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        Some(candidate)
    } else {
        None
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenderedDiff {
    pub text: String,
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub changed: usize,
}

/// Renders the changes for a model: `+` added, `-` removed, and `~` for a ref whose line changed (a state or
/// value), shown with what it was. Indentation is kept, so added structure reads as in the outline.
pub fn render_diff(ops: &[DiffOp], since_rev: u64) -> RenderedDiff {
    let mut removed_by_ref: Vec<(&str, &str)> = Vec::new();
    let mut added_refs: Vec<&str> = Vec::new();
    for DiffOp { op, line } in ops {
        let Some(r) = ref_of(line) else { continue };
        match op {
            Op::Remove => removed_by_ref.push((r, line)),
            Op::Add => added_refs.push(r),
            Op::Keep => {}
        }
    }
    let mut lines: Vec<String> = Vec::new();
    let mut added: Vec<String> = Vec::new();
    let mut removed: Vec<String> = Vec::new();
    let mut changed = 0;
    for DiffOp { op, line } in ops {
        let r = ref_of(line);
        match op {
            Op::Keep => {}
            Op::Remove => {
                if let Some(r) = r {
                    if added_refs.contains(&r) {
                        continue; // shown as ~ with the new line
                    }
                    removed.push(r.to_string());
                }
                lines.push(format!("- {line}"));
            }
            Op::Add => {
                let old = r.and_then(|r| removed_by_ref.iter().find(|(k, _)| *k == r).map(|(_, v)| *v));
                match old {
                    Some(old) => {
                        changed += 1;
                        lines.push(format!("~ {line}   (was: {})", old.trim()));
                    }
                    None => {
                        lines.push(format!("+ {line}"));
                        if let Some(r) = r {
                            added.push(r.to_string());
                        }
                    }
                }
            }
        }
    }
    let text = if lines.is_empty() {
        format!("no changes since rev {since_rev}")
    } else {
        let mut all = vec![format!("changes since rev {since_rev}")];
        all.extend(lines);
        all.join("\n")
    };
    RenderedDiff { text, added, removed, changed }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    fn before() -> Vec<String> {
        lines(&[
            "main",
            "  [e7] textbox \"Search\" = \"acme\"",
            "  [e9] checkbox \"Overdue only\" (checked)",
            "  [e22] button \"Delete\"",
        ])
    }

    fn after() -> Vec<String> {
        lines(&[
            "main",
            "  [e7] textbox \"Search\" = \"acme\"",
            "  [e9] checkbox \"Overdue only\" (unchecked)",
            "  dialog \"Delete invoice INV-1042?\"",
            "    [e57] button \"Cancel\" (focused)",
            "    [e58] button \"Delete\"",
        ])
    }

    #[test]
    fn is_exact() {
        // The previous outline with the diff applied is the new one.
        let ops = diff_lines(&before(), &after()).unwrap();
        assert_eq!(apply_diff(&before(), &compact_ops(&ops)).unwrap(), after());
    }

    #[test]
    fn renders_added_removed_and_changed_lines() {
        let ops = diff_lines(&before(), &after()).unwrap();
        let rendered = render_diff(&ops, 14);
        let expected = lines(&[
            "changes since rev 14",
            "-   [e22] button \"Delete\"",
            "~   [e9] checkbox \"Overdue only\" (unchecked)   (was: [e9] checkbox \"Overdue only\" (checked))",
            "+   dialog \"Delete invoice INV-1042?\"",
            "+     [e57] button \"Cancel\" (focused)",
            "+     [e58] button \"Delete\"",
        ]);
        assert_eq!(rendered.text.split('\n').collect::<Vec<_>>(), expected);
        assert_eq!(rendered.added, lines(&["e57", "e58"]));
        assert_eq!(rendered.removed, lines(&["e22"]));
        assert_eq!(rendered.changed, 1);
    }

    #[test]
    fn says_when_nothing_changed() {
        let ops = diff_lines(&before(), &before()).unwrap();
        assert_eq!(render_diff(&ops, 3).text, "no changes since rev 3");
    }

    #[test]
    fn rejects_a_script_that_does_not_apply() {
        let script = vec![CompactOp::Remove("not in the outline".to_string())];
        assert!(apply_diff(&before(), &script).is_err());
    }
}
