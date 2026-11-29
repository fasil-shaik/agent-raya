# Upstream attribution

Agent Raya is built on Nanobrowser.

- Source: https://github.com/nanobrowser/nanobrowser
- Imported commit: 291d5f3927ee4c4795b0ea4588f2b404838b3ff6 (2026-11-17, "Say which Bedrock models can subscribe the account in AWS Marketplace")
- License: Apache License 2.0, see LICENSE (unchanged copy from upstream). Upstream has no NOTICE file at this commit.
- Upstream README kept as NANOBROWSER_README.md. Raya's own README.md is unchanged.
- Not imported: upstream .github folder (CI workflows, funding and issue templates).
- Files changed by Raya after this import are changed from the upstream version; changes are tracked in this repo's git history.

## Changes from upstream (Apache 2.0 section 4b)

- Day 1: public/_locales/{en,zh_CN,zh_TW}/messages.json: extension name and Chrome-shown labels changed from "Nanobrowser" to "Agent Raya".
- Day 3: added RAYA_ROADMAP.md (new file, Raya only; no upstream code changed).
- Day 4: milestone 2 groundwork. New files src/raya/outline-stats.ts and src/raya/__tests__/outline-stats.test.ts (Raya only): rough token accounting that measures what the snapshot diff saves per step. One upstream file touched: src/browser-control/index.ts now also exports diffLines, renderDiff, buildObservation and RefRegistry (exports only, no behaviour change), because the layer's eslint rules allow importing it only through that entry.
- Day 5: milestone 2 wiring. The snapshot tool now reports per-step token savings: new SnapshotData.tokens field ({sent, full, saved, savedPct}) in src/browser-control/protocol/results.ts, computed by the new src/browser-control/core/perception/tokens.ts and filled in by src/browser-control/core/tools/observe.ts; the diff summary line now ends with "saved ~N tokens (P%)". src/browser-control/index.ts also exports estimateTokens and tokenSavings, and src/raya/outline-stats.ts re-exports them so Raya's reporting and the layer agree. Behaviour change is additive only: one new data field and extra text at the end of one log line.
- Day 6: milestone 2 reporting. New files src/raya/token-log.ts and src/raya/__tests__/token-log.test.ts (Raya only; no upstream code changed): TokenLog accumulates each step's SnapshotData.tokens into per-session totals, with JSON round-trip for later chrome.storage persistence. Not wired to the side panel yet.
- Day 7: milestone 3 groundwork. New files src/raya/skills.ts and src/raya/__tests__/skills.test.ts (Raya only; no upstream code changed): the skill storage format (zod schema, plain JSON for chrome.storage) with parseSkill/parseSkills validation; the confirm-before-acting gate (pay, send, delete, submit) is part of every skill. Saving and replaying skills is not wired yet.
- Day 8 (branch `rust` only): Rust rewrite started. New rust/ cargo crate ports the pure logic (perception diff, tokens, outline stats, token log, skills) with tests; RUST.md documents the WASM-plus-JS-glue architecture and status. The TypeScript app is untouched on main and backed up at tag backup/typescript-day7.
- Day 8, chunk 2 (branch `rust` only): the whole perception pipeline is now Rust — ax, capture, hash, site, masking, layout (DOMSnapshot decoding), outline (the ~750-line outline builder), enrich, window, refs, observe — and rust/tests/oracle.rs proves it byte-identical to the TypeScript original: 15 oracles dumped from the real TS buildObservation over the TS fixtures (default, bare, interactive, viewport, page and small-budget variants) compare equal on header, body, notices, refs, status and frame counts. TypeScript app untouched (960 vitest tests still green).
- Day 8, chunk 3 (branch `rust` only): LLM error and overflow logic ported (llm_errors.rs, llm_overflow.rs over a serialized LlmError; regex crate added). Speed comparison added (rust/examples/bench.rs, table in RUST.md): Rust native is faster on 6 of 8 fixtures and 2.6x faster on the diff; the deep/long stress fixtures still favor V8. Internal layout-node attributes changed to linear lists after profiling (decode was the hotspot); oracle tests still byte-identical, 40 cargo tests green.
