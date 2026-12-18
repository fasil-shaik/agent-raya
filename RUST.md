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

Ported and tested (115 `cargo test` tests, all green):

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

- `src/llm_errors.rs` — provider error decisions (unwrapping retries, retryable or not, Retry-After delays,
  origin refusals) from `llm/errors.ts`. The SDK's error classes do not cross WASM, so the glue serializes a
  failure into `LlmError` and the Rust logic decides.
- `src/llm_overflow.rs` — context-overflow detection and stated context limits from `llm/overflow.ts`, same 19
  wordings plus the 413 rule.
- The agent's context machinery, the pure logic of what a request is built from:
  - `src/store_types.rs` — the stored conversation shapes (`Entry`, `MessagePart`, `StoredMessage`, the ledger
    line, usage) with the same JSON field names and `type` tags, from `store/types.ts`.
  - `src/records.rs` — the note label and `open_calls`, plus `stored_result` (from `agent/records.ts`).
  - `src/text.rs` — `quote`, `defuse` and `cut_text` (from `browser-control/core/text.ts`), with JS string
    semantics (UTF-16 lengths and slices) so output is byte-identical.
  - `src/context.rs` — `message_entries`, `group_results`, `to_model_messages`, `context_chars` (from
    `agent/context.ts`): elisions applied, results kept with their reply, one wire message per role, the
    files/screenshots cap and the vision rule.
  - `src/elision.rs` — the request thresholds and step 1 of context management (`plan_elision`, `elide_text`,
    stubs), from `agent/elision.ts`.
  - `src/compaction.rs` — steps 2 and 3's pure parts: units, the action ledger (`ledger_lines`), merging
    (`merge_ledger`), rendering, `apply_compaction`, `plan_compaction`, result cutting, from
    `agent/compaction.ts`. The summary call and the store writes stay in the glue.
  - `src/llm_profile.rs` — the output-limit constants and `request_output_limit` (from `llm/catalogue.ts` and
    `llm/profiles.ts`).
- The model catalogue and profiles, the facts every model decision comes from:
  - `src/catalogue.rs` — all 79 catalogue rows (id, match regex, since ranges, family and per-kind scoping,
    window, vision, reasoning support, effort-to-wire maps) from `llm/catalogue.ts`, generated from the live TS
    table, plus `bare_name`/`clean_name`/`bedrock_name`, `at_least`, `is_cloud_endpoint` (with JS `Number()`
    semantics), `find_row`, `send_rule`, the defaults and the NOT_CHAT / OUTPUT_LIMIT_NAMES patterns.
  - `src/llm_profile.rs` — the full `resolveProfile` (first-source-wins facts, detection only lowers the window),
    `capability_from`, `probe_ask`, `request_output_limit`, `wire_effort`, `make_pair`, from `llm/profiles.ts`.
  The tests translate `catalogue.test.ts` and `profiles.test.ts` case for case: the 138-case lookup/capability/wire
  matrix, the 28 documented window/vision facts, the 83 recorded Bedrock ids (checked against the recorded
  Bedrock payload), the send-rule cases, and the profile-source-ordering, defaults, override and output-cap
  cases.
- `src/prompt.rs` — the system prompts (from `agent/prompt.ts`): the untrusted-content contract, the chat
  prompt, the agent prompt with its tool guide (only the run's tools are described), the language rule and the
  custom-instructions section (JS trim semantics, UTF-16-unit cut at CUSTOM_INSTRUCTIONS_MAX). The tests compare
  full prompt strings against output dumped from the live TypeScript: 19 option combinations, byte-identical.
  The tests translate the TypeScript suites (`context.test.ts`, `elision.test.ts`, `compaction.test.ts`,
  `records.test.ts`) case for case: same scenarios, same expected values. Store I/O (IndexedDB) and the model
  calls in those suites stay TypeScript-side, so the loop-level integration tests are not ported.

- `src/llm_stream.rs` — the retry and fallback decisions of a streaming turn (from `llm/stream.ts`):
  `RetryPolicy`/`DEFAULT_RETRY`, `to_usage`, `backoff_ms` (Retry-After honoured, exponential backoff with
  jitter), `refuses_reasoning`/`refuses_output_limit`/`refuses_images`, `IMAGE_NOT_SENT`, `without_images`
  (over the messages as JSON), the whole fallback chain as `decide_on_failure` (drop or swap reasoning, halve
  the output limit to the floor, strip images, retry with backoff, or give up, in the TypeScript's order), and
  `failure_info` (overflow, stated limit unless a 413, network failures). The streaming itself, the SDK and the
  waiting stay in the glue; the tests translate `stream.test.ts`'s pure-function cases and drive the decision
  chain over the same scenarios as the orchestration tests.
- `src/guards.rs` — the loop guards (from `agent/guards.ts`): call signatures, the repeat nudge (same call and
  outcome 3 times in 6), the no-effect nudge and stop per target, and the 5-errors-in-a-row stop. `GuardState`
  and `DebtItem` move into `store_types.rs` with the same JSON field names.
- `src/completion.rs` — verification debt (from `agent/completion.ts`): `creates_debt`, `clears_debt`,
  `debt_label`, the refusal of done(success) while debt is open, and the unverified lines. Results cross the
  boundary as JSON.
- `src/browser_caps.rs` — browser detection by probed facts (Brave found via `navigator.brave`) and the plan for
  driver, panel host and offscreen use; see BROWSERS.md.

## Speed: Rust vs TypeScript

Benchmarked on the same machine, same fixtures, same work (`cargo run --release --example bench` for Rust; a
vitest script calling the same TS functions with the same loop shape for TypeScript; best of 3 runs after
warmup, per call):

| Fixture | TypeScript | Rust (native) | Verdict |
|---|---|---|---|
| d-clickables | 359 µs | 90 µs | Rust 4.0× faster |
| d-deep (1506 levels) | 981 µs | 1869 µs | TS 1.9× faster |
| d-hidpi | 241 µs | 162 µs | Rust 1.5× faster |
| d-layout-table | 48 µs | 44 µs | Rust 1.1× faster |
| d-long | 1850 µs | 2654 µs | TS 1.4× faster |
| form | 478 µs | 366 µs | Rust 1.3× faster |
| frames-nested | 119 µs | 62 µs | Rust 1.9× faster |
| shadow-closed | 60 µs | 40 µs | Rust 1.5× faster |
| **All 8 fixtures** | **4136 µs** | **5287 µs** | **TS 1.3× faster overall** |
| diff + apply (d-long outline) | 200 µs | 76 µs | Rust 2.6× faster |

Rust wins on 6 of 8 fixtures and on the diff; the two stress fixtures (a 1506-level-deep page and a very long
page) still favor V8. Both are dominated by per-node work where JavaScript shares strings and the Rust port
still allocates; the snapshot decode hotspot was already found and fixed this way (attribute maps are linear
lists now). More tuning (string interning) is possible if these profiles matter. In the extension the code runs
as WASM, where both sides run slower than native; a WASM-vs-TS number comes with the wasm-bindgen exports.

## Not ported yet (the gaps)

- The agent loop's remaining pure logic.
- The JS glue itself: service worker, CDP capture, interaction, panel UI, LLM network calls, IndexedDB. These
  never become Rust; they call the WASM core.

## Build and test

```bash
cd rust
cargo test                                       # native tests
cargo build --release --target wasm32-unknown-unknown   # the browser build
```

Needs a stable Rust toolchain (1.100+) and `rustup target add wasm32-unknown-unknown`.
