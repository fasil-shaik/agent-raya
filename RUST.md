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

Ported and tested (24 `cargo test` tests, all green):

- `src/diff.rs` — `diff_lines`, `compact_ops`, `apply_diff`, `render_diff` (from `perception/diff.ts`), including
  the exactness property (previous outline + diff = new outline).
- `src/tokens.rs` — `estimate_tokens`, `token_savings` (from `perception/tokens.ts`), same rounding.
- `src/outline_stats.rs` — `text_stats`, `diff_savings` (from `src/raya/outline-stats.ts`).
- `src/token_log.rs` — `TokenLog` with totals, sanitize and JSON round-trip (from `src/raya/token-log.ts`).
- `src/skills.rs` — the skill format and `parse_skill`/`parse_skills` validation (from `src/raya/skills.ts`).

Also verified: `cargo build --release --target wasm32-unknown-unknown` produces `raya.wasm`, so the core compiles
for the browser. It has no exported functions yet; real bindings come with `wasm-bindgen` when the JS glue is
written.

## Not ported yet (the gaps)

- The outline builder (`perception/outline.ts`, ~750 lines) and its fixtures — the biggest pure-logic piece left.
- Capture, masking, enrichment and layout decoding (perception).
- The JS glue itself: service worker, CDP capture, interaction, agent loop, LLM clients, panel UI. These never
  become Rust; they call the WASM core.
- The fixture-based diff test from TypeScript (needs the outline builder to generate outlines from captures).

## Build and test

```bash
cd rust
cargo test                                       # native tests
cargo build --release --target wasm32-unknown-unknown   # the browser build
```

Needs a stable Rust toolchain (1.100+) and `rustup target add wasm32-unknown-unknown`.
