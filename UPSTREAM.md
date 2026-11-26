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
