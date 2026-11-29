# Raya in Rust (test environment)

This branch is the Rust rewrite of Agent Raya. It runs alongside the TypeScript version, which is untouched on
`main` and backed up at the tag `backup/typescript-day7`.

## What "Rust" means for a Chrome extension

Chrome extensions must run JavaScript. Rust cannot call Chrome APIs or run as the extension itself; it runs as a
WebAssembly (WASM) module that thin JavaScript glue calls into. So the end state of this rewrite is:

- **Rust core (this crate, `rust/`)**: everything that is pure logic — the snapshot diff machinery, token
  accounting, the session token log, the skills format, and later the outline builder and perception cleaning.
  Built once to native (for fast tests) and to `wasm32-unknown-unknown` (for the extension).
- **JavaScript glue (to be written)**: the extension shell that owns Chrome APIs — the service worker,
  chrome.debugger capture, clicking and typing, the panel UI, and LLM network calls. It passes plain JSON in and
  out of the WASM core.

Anything that touches Chrome, the network or the DOM stays in the glue. Everything else moves to Rust.

## Status

Ported and tested (31 `cargo test` tests, all green):

- `src/diff.rs` — `diff_lines`, `compact_ops`, `apply_diff`, `render_diff` (from `perception/diff.ts`), including
  the exactness property (previous outline + diff = new outline).
- `src/tokens.rs` — `estimate_tokens`, `token_savings` (from `perception/tokens.ts`), same rounding.
- `src/outline_stats.rs` — `text_stats`, `diff_savings` (from `src/raya/outline-stats.ts`).
- `src/token_log.rs` — `TokenLog` with totals, sanitize and JSON round-trip (from `src/raya/token-log.ts`).
- `src/skills.rs` — the skill format and `parse_skill`/`parse_skills` validation (from `src/raya/skills.ts`).
- The perception pipeline, end to end: `src/ax.rs` (AX tree types and cleaning), `src/capture.rs` (capture payload
  types), `src/hash.rs` (FNV-1a fingerprints over UTF-16 units), `src/site.rs` (`site_of`), `src/masking.rs`
  (sensitive-field detection and masking), `src/layout.rs` (DOMSnapshot decoding, text digests, layout signals),
  `src/outline.rs` (the outline builder itself: frame trees, stitching, refs, rendering, budgets),
  `src/enrich.rs` (tier-2 layout enrichment), `src/window.rs` (the viewport window and the distance budget),
  `src/refs.rs` (ref assignment), `src/observe.rs` (`build_observation`).

The outline builder is verified **byte-identical to the TypeScript original**: `rust/tests/oracle.rs` runs the
Rust `build_observation` over the TypeScript test fixtures (`src/browser-control/core/__tests__/payloads/`) and
compares header, body, notices, refs, status and frame counts against oracles dumped from the real TS
implementation (`rust/oracles/*.json`) — 8 fixtures under the default options plus the bare (no layout),
interactive, viewport, page and small-budget variants, 15 oracle comparisons in one test.

Also verified: `cargo build --release --target wasm32-unknown-unknown` produces `raya.wasm`, so the core compiles
for the browser. It has no exported functions yet; real bindings come with `wasm-bindgen` when the JS glue is
written.

## Not ported yet (the gaps)

- The agent loop logic, LLM request/response handling, prompts and state (next: as WASM logic).
- The JS glue itself: service worker, CDP capture, interaction, panel UI. These never become Rust; they call the
  WASM core.

## Build and test

```bash
cd rust
cargo test                                       # native tests
cargo build --release --target wasm32-unknown-unknown   # the browser build
```

Needs a stable Rust toolchain (1.100+) and `rustup target add wasm32-unknown-unknown`.
