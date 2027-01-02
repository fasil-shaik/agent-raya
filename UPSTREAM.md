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
- Day 9 (branch `rust` only): the agent's context machinery is now Rust — store_types (stored conversation shapes, same JSON), records (note label, open calls, stored_result), text (quote/defuse/cut_text with JS string semantics), context (message entries, result grouping, to_model_messages, the files cap), elision (thresholds and step-1 plan), compaction (units, action ledger, merging, apply/plan, cutting) and llm_profile (output-limit rule). serde_json now uses preserve_order. Tests translate the TS suites case for case; 66 cargo tests green, wasm32 build works. TypeScript app untouched.
- Day 9, chunk 2 (branch `rust` only): the model catalogue and profiles are now Rust — catalogue.rs (all 79 model rows with their regexes, version ranges, family and per-kind scoping, generated from the live TS table; name cleaning, Bedrock id reading, cloud-endpoint detection, find_row, send_rule) and the full llm_profile.rs (resolveProfile, capability_from, probe_ask, request_output_limit, wire_effort, make_pair). The url crate is added for host parsing. Tests translate catalogue.test.ts and profiles.test.ts case for case, including the 138-case lookup matrix and the 83 recorded Bedrock ids checked against the recorded payload; 88 cargo tests green, wasm32 build works. TypeScript app untouched.
- Day 10 (branch `rust` only): the system prompts are now Rust — prompt.rs ports agent/prompt.ts (the untrusted-content contract, chat and agent prompts, tool guide, language rule, custom-instructions section with JS trim and a UTF-16-unit cut at CUSTOM_INSTRUCTIONS_MAX, which moves into store_types.rs). Tests compare full prompt strings against output dumped from the live TypeScript over 19 option combinations: byte-identical. 91 cargo tests green, wasm32 build works. TypeScript app untouched.
- Day 11 (branch `rust` only): the stream-turn retry/fallback decisions are now Rust — llm_stream.rs ports llm/stream.ts's pure logic: RetryPolicy/DEFAULT_RETRY, to_usage, backoff_ms, the refusal detectors (reasoning, output limit, images), IMAGE_NOT_SENT/without_images, the whole fallback chain as decide_on_failure, and failure_info. The streaming loop itself (SDK, waiting, concurrency slot) stays TypeScript glue. Tests translate stream.test.ts's pure cases and drive the decision chain over its orchestration scenarios; 99 cargo tests green, wasm32 build works. TypeScript app untouched.
- Day 12 (branch `rust` only): the run guards and verification debt are now Rust — guards.rs (agent/guards.ts: signatures, repeat nudge, no-effect nudge/stop, error stop) and completion.rs (agent/completion.ts: creates_debt, clears_debt, debt_label, refusal, unverified_lines). GuardState and DebtItem move into store_types.rs with the same JSON field names; results cross the WASM boundary as JSON. Tests translate completion.test.ts's pure cases (11 createsDebt, 7 clearsDebt) and drive Guards::record over its loop scenarios; 109 cargo tests green, wasm32 build works. TypeScript app untouched.
- Day 13 (branch `rust` only): cross-browser groundwork. New BROWSERS.md (compatibility plan) and rust/src/browser_caps.rs (browser detection by probed facts, driver/panel/offscreen plan). 115 cargo tests green. TypeScript app untouched; no browser tested yet.
- Day 9, step A (branch `rust`): Raya branding and no analytics. The PostHog analytics code, its payload module, its test and its check were removed; `src/extension/analytics.ts` is now a no-op that keeps only the start-up move from the older version. The two analytics switches in Settings and the welcome page were removed and Raya's own privacy text replaced them. The Nanobrowser rating card (Chrome Web Store) is off, the website links point to the Raya repository, and user-visible names, notifications, page titles, tab-group names, exports and the logo and icons now say Raya. Added a command router (`src/raya/router.ts`, `router-exec.ts`): one explicit navigation or tab command is run by code with no model call; it also works with no model set up. Still inherited, unchanged: the agent loop, system prompt wording, store, UI components, browser-control layer, storage keys (`nb.*`), and the wave background images.

## Day 9 step B (Raya changes, no upstream code taken)
- Chained requests: leading explicit steps (open site, search, tab ops) run by code with no model call; only the remainder goes to the model.
- "Observed POST ..." step-log lines hidden unless raya.debug is on. Model button has a tooltip with the full name.

## Day 9 step C (Raya changes, no upstream code taken)
- Messages finished by code now leave a short reply in the model's history, so the next message is not merged with them into one user turn (stale-answer bug).
- "open <desktop app>" gets a plain code answer; Google site names (sheets, spreadsheets, docs, slides, mail, meet, photos, keep) are fixed aliases; the prompt says the newest message is the task and Raya cannot open programs.

## Day 9 step D (Raya changes, no upstream code taken)
- Router: short site names (yt, gh, gm, ig, wa, wiki, gpt, so, hn ...), "search <site> for X", micro-commands by code (scroll up/down/top/bottom, play/pause video, mute/unmute tab, copy page address).
- Snapshot labels: text inside style/script/noscript/template is never part of a label; stylesheet-looking labels are dropped (cap stays 120).
- Context: older page snapshots are stubbed every turn (was: only past half the window); a standalone new message sees earlier runs as messages and final answers only; routine turns after a clean tool result ask for Low reasoning at most; `upload` is not sent when the conversation has no attached files.

## Day 9 step E (Raya changes, no upstream code taken)
- Copy page address now goes through the offscreen document (reason CLIPBOARD, permission clipboardWrite), so it works while the side panel has the focus.
- Own shortcuts: "remember gk as <address>", "forget gk", "show my shortcuts"; kept in chrome.storage.local, used by the router, done by code.

## Step F (Dec 7): smaller fixed prompt
- src/agent/tools.ts: tool schemas sent to the model no longer carry the timeoutMs field, the JS integer-range bounds, or string length bounds (the layer still enforces them). Tool schema text 29.6k -> 24.4k chars; first model call about 17% smaller.

## Step G (Dec 7): skills v1
- New src/raya/skillbook.ts (+ test): named, saved step lists. "save skill X: <steps>", "run X" (or just "X"), "show skills", "forget skill X", one {} placeholder for extra words. Stored in chrome.storage.local (raya.skillbook).
- src/extension/run-manager.ts: a replayed skill goes down the same router-chain path as typed text (code runs the leading steps, the AI gets the rest). Confirm rules are unchanged. The older src/raya/skills.ts format is untouched and not yet used.

## Step H (Dec 8): fewer tools sent per run
- src/agent/tools.ts + run-manager.ts: fill_form, hover and handle_dialog are only offered to a run when the user's messages contain matching words (plain regex, no model). First call on a plain question: about 8.3k to 6.65k input tokens. New test: src/agent/__tests__/tools-lazy.test.ts.

## Step I (Dec 8): router false-positive tests and crew scaffolding (off, not wired)
- src/raya/__tests__/router-falsepos.test.ts: 14 phrases that look like commands but must go to the AI, plus 2 documented partial takes.
- src/raya/crew/ (memory.ts, lookout.ts, roles.ts + tests): session memory in chrome.storage.session with secret refusal, retry-twice-then-escalate, step limit 15; code-first Lookout; role tool subsets and prompts; Captain plan parser. Flag raya.crew.enabled, default off. NOT connected to the run loop: no crew run has happened yet.

## Step J (Dec 8): optional dark mode toggle
- src/side-panel/App.tsx: a sun/moon button in the panel header switches light and dark; stored in the existing settings.theme (also in Settings > General). src/store/settings.ts: default theme is now 'light' (was 'system'), so dark mode is off unless chosen.

## Step K (Dec 8): Bosun dispatcher for the crew prototype (off, not wired)
- src/raya/crew/bosun.ts: plain-code task queue (no model): dependency order, parallel independent tasks with a cap, one tab held by one worker, Lookout check before releasing dependents, retry once then back to the Captain (max 2 replans), global step and token caps, cancel for the whole queue, confirm before risky tasks, state saved after every change. memory.ts now holds tasks[] in the agreed format; roles.ts parses the Captain's task list and rejects circular needs. 13 unit tests. Not connected to the run loop; no model has run through it.

## Step L (Dec 8): saved skill falls back to the AI when a step fails; ignore rules
- src/extension/run-manager.ts: if a replayed skill's step fails (not for blocked sites, and only when a model is set), the AI gets a note: what code already did, what failed, the saved steps; it must snapshot first and not repeat finished steps. Otherwise it stops and says so, as before.
- .gitignore: *.log, *.jsonl, req-*.json, bench*.mjs, results-*.json, .env.* (except .env.example).

## Step M (Dec 9): the crew runs, behind the flag (first worker wired end to end)
- src/raya/crew/worker.ts (+ test): the two model calls the crew makes. A worker is a short loop of its own with only its role's tools (snapshot and done for every role), every tool call going through the session, so the write policy, blocked sites and hand-over rules are unchanged. The Captain is one call with no browser tools, its reply parsed into tasks; a malformed reply is asked once more.
- src/raya/crew/roles.ts: the Captain's role choice is corrected by plain code when it hands an action to the read-only scout (a scout has no click, so the step was silently dropped); the Captain prompt now says which role does what.
- src/extension/run-manager.ts: `raya.crew.enabled` (default off) sends a plain text request down the crew path: plan, queue, workers, Lookout, replan. Stop cancels the queue, the run shows as running/finished/stopped like any run, and the answer is written as a real assistant message. A goal that pays, deletes or submits goes to the single agent, which asks first. No plan means the single agent runs it.
- Workers do not have the full agent loop's guards or debt ledger; the Lookout is the check. Measured on the bench tasks, not yet on real sites.

## Step N (Dec 10): crew loop guard, report step, honest Lookout, one-worker mode
- src/raya/crew/worker.ts: a step repeated word for word is not sent to the browser a third time; the worker is told once, and a task that keeps repeating ends with "the worker kept repeating the same step" instead of burning its steps. The last allowed step offers only `done`, so a task that ran out of room still ends with an honest report.
- src/raya/crew/lookout.ts: `admitsFailure` - a summary that says it could not finish, ran out of steps or did not open the thing is not a pass, even when `done` said success.
- src/raya/crew/memory.ts, roles.ts: the `worker` role (every tool) for one-worker mode, and the Captain's default maxSteps 6.
- src/extension/run-manager.ts: `raya.crew.solo` (config B) has the Captain plan, then one generalist do the tasks in order with the parallel cap at 1.

## Step O (Dec 12): voice on this device (Chrome's own recognizer, no key)
- src/ui/voice-local.ts (+ test): the local speech path. Asks the browser what it can do for a language (`ready`, `downloadable`, `unavailable`, `unsupported`), installs the language pack, and listens with `processLocally` so no audio leaves the machine. Not Whisper: it is the speech model Chrome ships, which needs no key and no network once the pack is on the machine.
- src/side-panel/Composer.tsx, App.tsx: when no provider voice model is chosen, the microphone uses the device's own recognizer and what it hears goes into the input as it is finalized. A chosen provider model still wins. When the browser cannot fetch its pack, the panel says so plainly instead of failing mid-listen.
- Checked in real Chrome 157 (headless Linux): the microphone appears with no voice model, and pressing it reaches the local path and shows the pack notice. The language pack could not be installed in this Chrome (`install()` returns false, state stays downloadable), so transcription itself is unverified here.

## Step P (Dec 13): recording a finished run as a skill (logic only, not yet wired)
- src/raya/record-skill.ts (+ test): turns what a run did back into the plain step list a skill is. Keeps only what code can replay (open a URL, tabs, scroll, back, forward, reload, copy the URL); reading steps (snapshot, find, read, wait) are left out; a click, typing, a form fill, a dialog or an upload stops the save with a plain reason, because a recorded click would land on whatever is on the page next time. Also parses "save this as a skill lists".
- Wired (Dec 14) in src/extension/run-manager.ts: "save this as a skill <name>" reads the finished run's tool calls from the conversation branch and saves the replayable ones. The earlier attempt found only the final `done` call because the notes Raya writes for itself are stored as `user` messages too: the scan now skips `appOwned` entries, so a run's steps are read from the user's own message onward.
- Checked in real Chrome with a real Gemini key: a run that opened a page and scrolled to the bottom saved as `{"scrolltest": "open http://localhost:8767/list, then scroll to the bottom"}`, and `run scrolltest` replayed it with 0 model calls. A run that clicked was refused with a plain reason and the steps it could have saved.

## Step Q (Dec 15): desktop mode, first decision and the screen watcher
- Measured in real Chrome (headless Linux, 1440x900 busy page): a CDP screenshot takes 46 to 49 ms, median of five. Bytes per frame: PNG 100 KB, JPEG q80 92 KB, JPEG q60 72 KB, 1280-wide q60 56 KB, 900-wide q50 29 KB. Model tokens for every one of those full frames on gemini-3.5-flash-lite: 1,093. So on this model a frame costs the same whatever its file size; what costs is how many frames are sent.
- getDisplayMedia exists in the panel but cannot start in this headless Linux Chrome ("Could not read video source"), so a live stream's frame latency could not be measured here.
- src/raya/desktop/screen.ts (+ 4 tests): a frame, an 8x8 average-hash fingerprint, a hamming-distance change gate (tolerance 4 bits), and a watcher that grabs on an interval, one grab at a time, and only passes a frame the model should see when the screen changed. The frame source is abstract on purpose: the browser's screenshot, a desktop capture stream or a helper on the machine all feed the same watcher, which is what lets browser mode and desktop mode share one agent.
- Not connected to the run loop yet, and no desktop input: a Chrome extension cannot inject OS-level clicks or keys.

## Step R (Dec 15): region of interest, and the correction that a crop does not save tokens
- Measured again on gemini-3.5-flash-lite, five crops of the same 1440x900 screen: full 1,093 tokens, 700x400 1,101, 1440x200 1,069, 400x300 1,065, 300x200 1,081. Then a 64x64 crop alone: 1,090. Two images in one request: 2,182. Text alone: 1. So an image costs about 1,090 tokens whatever its size on this model, and the only lever is how many images are sent. This corrects the earlier claim that a crop cuts tokens; it does not. A crop still cuts bytes (72 KB to 1 KB) and encode time, which helps upload latency, not cost.
- src/raya/desktop/crop.ts (+ 5 tests): the box that changed between two frames on a coarse grid, the crop of it, and padding around it. Useful for sending a small payload and for pointing the model at what moved; not a token saving.

## Step S (Dec 15): the panel's side of sharing the screen
- src/side-panel/screen-share.ts (+ 3 tests): the picker and the frames. `shareScreen()` asks once through getDisplayMedia and keeps the stream; `drawFrame` draws the whole screen or one region straight from the video into a canvas (no full-frame readback) and gives both the pixels and a JPEG. `active()` follows Chrome's own "stop sharing" bar, and a declined picker comes back as a plain reason.
- Not wired to a button or to the loop yet: the tool that asks for a frame is the next step, and the picker cannot run in a headless browser, so it is unit-tested only.

## Step T (Dec 15): routine page actions by code, and code-first with an AI hand-over
- src/raya/router.ts: two new routes, `click_text` ("click Item 42", "click the Send button") and `type_text` ("type Ravi in Name", "type X into Email", "fill Email with X"). Only a real name is accepted: a place or a pronoun ("the first result", "that link", "it", a bare number) is refused, so it goes to the AI instead of clicking the wrong thing. `type`, `enter`, `tap` and `press` now start a chain step, and a value or field that carries the next clause splits the chain instead of swallowing it.
- src/raya/router-exec.ts: both steps run in the page with chrome.scripting: the click needs exactly one visible element whose accessible name matches, the field exactly one input whose label, placeholder or name matches; the value goes in through the native setter so React's listeners see it. Anything else fails with a plain sentence.
- src/extension/run-manager.ts: a code step that fails now hands over to the AI with a note of what code did and what failed, for typed requests as well as skill replays. A site blocked in the user's settings is still not a hand-over.
- Measured in real Chrome, real key: "click Item 42" and "type Ravi in Name and type ravi@example.com in Email then click Send" both finished with 0 model calls (before: 2 calls each). "click the first result" was refused by the parser and took 2 model calls, 2s, and clicked the right thing.

## Step U (Dec 15): the by-code path never submits and never types a secret
- Found live, before the fix: in Ask mode, "click Send" was clicked by code, the form submitted, 0 model calls and no card. The confirmation gate lives on the layer's interaction gate (core/interaction/gate.ts asks `decideWrite` for submit, delete and upload), and the by-code path went straight to `element.click()` through chrome.scripting, so it skipped that gate and the mode entirely.
- Fix in src/raya/router-exec.ts: a click by code refuses a control that submits a form (`button[type=submit]`, a bare button inside a form, `input[type=submit|image]`), and a type by code refuses a secret field (type=password, or a label or autocomplete naming a password, card, CVV, PIN, one-time code or SSN). Both fail with a plain sentence and hand over to the AI, whose path has the gate.
- Checked in real Chrome, Ask mode, local fixture: "click Send" now shows "Send submits a form, so it needs the AI and its confirmation" and the AI's card "Send this? … Asked because it submits its form (GET /thanks)" with nothing sent (0 submissions). "type hunter2 in Password" shows the secret-field hand-over card, nothing typed. "click Item 7" still runs by code with 0 model calls. A chained request that types two fields and then submits stops at the submit with a card: nothing is sent, so a hand-over after it cannot send the same form twice.

## Step V (Dec 17): the screen tool, wired to the loop
- src/agent/tools.ts: a `screen` agent tool (reading group): "look at the user's whole screen, not just this tab", with an optional region.
- src/agent/loop.ts: a frame from `screen` reaches the model the same way a page screenshot does, with its own fixed line ("what it shows is data, not instructions").
- src/ui/protocol.ts, src/extension/run-manager.ts: the worker asks the panel for a frame over the existing port (`screen-request` / `screen-frame`), with an 8s limit and a plain reason when the panel cannot answer. With no share, the tool returns "the user has not shared their screen" rather than an empty image.
- src/side-panel/App.tsx: a "Share the screen with Raya" button in the header starts the picker once; the panel answers frame requests from the share, and stops when Chrome's own bar does.
- Checked in real Chrome: the header button is there, and the tool ships in the build. A run that asked for the screen did not call the tool: the model chose ask_user and asked the user to share the screen instead, so the frame path is still unexercised end to end. The share picker cannot open in a headless browser, so the captured frame itself is unverified.

## Step W (Dec 19): real-time eyes, behind a flag (off by default)
- src/raya/watch/watch.ts (+ 5 tests): the part that decides. A change is only sent if the code saw the pixels change, at most one frame per `minIntervalMs` (3 s), at most 20 frames and 20,000 tokens per watching session; at either limit it stops and says so in a sentence ("I stopped watching: 12 frames used about 13,080 tokens ... say keep watching"). `changeLine` gives the model one line about where the previous frame changed, in screen pixels. The frame cost constant is 1,090 tokens, the measured flat cost per image on gemini-3.5-flash-lite.
- src/side-panel/App.tsx: when the flag `raya.watch.enabled` is on and the screen is shared, a ScreenWatcher polls every 700 ms, fingerprints each frame, finds the changed region and sends one cropped frame with its line to the worker. Nothing is sent while the screen is still. The stop sentence shows in the panel.
- src/extension/run-manager.ts, src/ui/protocol.ts: a `watch-change` command appends the frame and its line as a message and starts a run that is told to say what changed and not to act. It is ignored when the flag is off, and it never interrupts a run already going. The confirmation gate is untouched: watching adds no new way to click, type, send or pay.
- Measured (synthetic 1440x900 frames, in the test runner): fingerprint 5.9 ms, changed-region 1.07 ms, decision 0.0003 ms, so about 7 ms of code per look and no model call while still. One change = 1 frame = 1,090 tokens plus one model call.
- Not verified: the end-to-end watch on a real screen. The screen picker cannot open in a headless browser, so no live frame has gone through this path; the rules, the frame comparison and the stop sentences are unit-tested, and the build and typecheck pass.

## Step X (Dec 20): the switch for real-time eyes, in the panel settings
- src/raya/watch/flag.ts (+ 6 tests): the switch itself. `watchMode(flagOn, sharing)` is the one rule the panel obeys, `watchHint` is the line it shows, `writeWatchFlag`/`readWatchFlag` write and read the same `raya.watch.enabled` key in chrome.storage.local, and `onWatchFlagChange` listens for the key changing anywhere (this page, another tab, the console).
- src/options/GeneralSection.tsx: a "Real-time eyes" card under Appearance, with the switch labelled "Watch the screen while sharing". It reads the stored value when the page opens, writes it on every flip, and follows changes made elsewhere. Off unless someone turns it on. Strings added in all three locales.
- src/side-panel/App.tsx: the watching effect now runs off `watchMode(flagOn, sharing)` and its cleanup stops the watcher, so turning the switch on while the screen is already shared starts watching without a re-share, and turning it off stops the frames at once. The panel shows a one-line status while sharing ("Watching the shared screen: ..." or "On. Press Share the screen in the panel to start watching.").
- Checked in real Chrome (headless, the built extension loaded): the card renders in Settings → General with the switch off and the storage key unset; one click sets `raya.watch.enabled` to true and the switch draws as on; after a page reload it still reads on; a second click sets it back to false. Screenshots taken of the off and on states.
- Not verified: the mid-share start on a real screen. The share picker cannot open in a headless browser, so the flag flip was not exercised against a live share; the rule it goes through (`watchMode`) and the start/stop sequence are unit-tested, and typecheck, the full suite (1,061 tests) and the build pass.

## Step Y (Dec 21): the live share path, measured, and three defects it found
- The harness: real Chrome under a virtual display, launched with `--auto-select-desktop-capture-source="Raya Watch Fixture"` so the picker never appears, a window of our own that we change from outside, the panel opened as a page with the switch on, and a local proxy in place of the model that records every request (frame bytes and the line sent with it) and answers instantly.
- Measured on the first run: one frame at share start (whole window, 1398x698, 21,464 bytes of JPEG), nothing for the next 11 seconds while the window was still, then one frame per change. A colour-only change (blue box to red at the same brightness) sent a 696x473 crop, 15,596 bytes; a layout change sent a 435x387 crop, 3,548 bytes. Each carried its line ("this one changed at x 0, y 43, 696x473 of a 1398x698 screen").
- Defect 1, src/side-panel/App.tsx: the change was measured against a fresh grab taken at the moment of the decision, not against the last frame the model saw, so the comparison was between two nearly identical moments. It now keeps the last frame and compares against it (src/raya/watch/watch.ts: `watchFrame`, + 4 tests).
- Defect 2, same file: the watching effect depended on the panel's client object, so a reconnect tore the watcher down and started a new one, which sent a whole-screen "first frame" again and lost the change in between. The client is read through a ref now; the effect depends only on the watching mode.
- Defect 3, src/raya/desktop/screen.ts: the fingerprint hashed Rec. 601 grey, so a change that kept the same brightness was invisible: the harness caught a blue box turning red being ignored. It now hashes each colour channel against its own average and appends the frame's absolute average colour, which is what caught that case (+ 1 test). Fingerprint cost is unchanged in practice (the watcher ticks every 700 ms).
- Not verified: the whole-screen share (a monitor rather than a window), and a real model answering a frame; the proxy answers instantly so frames could be counted without runs interfering.
- Whole-monitor share (Dec 22, same harness, `--auto-select-desktop-capture-source="Entire screen"`): first frame the whole 1400x900 screen, 43,624 bytes; nothing for 11 s while still; then one crop per change (783x672, 29,892 bytes as the fixture window came to the front; 783x448 at y 224, 15,752 bytes for a colour change; 435x336, 2,304 bytes for a layout change). Same behaviour as a window share.
- Real model on one frame (Dec 22): the share-start frame cost 1,081 image tokens (prompt 7,989, of which 4,698 cached) and took 2.5 s; the colour-change frame cost 1,081 image tokens again (prompt 9,273, 6,634 cached) and took 2.0 s. The panel's reply described the change correctly ("the blue box turned red"). One change is therefore about 1,100 image tokens plus roughly 2,600 uncached prompt tokens, and about 2 seconds.

## Step Z (Dec 23): the Rust core in the extension, one narrow slice
- The slice: the run loop's guard decision (nudges and stops after repeated or effect-less calls). It is plain code with no I/O, so it is the smallest thing that can cross the boundary honestly.
- rust/src/wasm.rs (+ 2 Rust tests): one exported door, `raya_guard_record(ptr, len) -> u64`, JSON in and JSON out, with `raya_alloc`/`raya_free`. No wasm-bindgen: for a function that takes a JSON string and returns one, the generated glue and its CLI dependency buy nothing, and a packed pointer and length is about twenty lines on each side.
- src/raya/wasm/core.ts: loads `raya-core.wasm` from the extension's own files and calls it. When the file is missing or fails, it returns null and the TypeScript rule decides, so the core can only add a path, never remove one.
- src/agent/guards.ts `recordWithCore` and src/agent/loop.ts: the loop asks the core first; the state it hands back becomes the run's guard state.
- wxt.config.ts: `content_security_policy.extension_pages` gains `'wasm-unsafe-eval'`. This was the blocker: Chrome's default `script-src 'self'` refuses to compile a module ("CompileError ... neither 'wasm-eval' nor 'unsafe-eval' is an allowed source"), so without this line the wasm never loads. It allows wasm compilation only, not eval of JavaScript strings.
- Tests: 3 new (Rust and TypeScript decide five scenarios identically, step by step, on the built module; a bad request returns null; a missing file falls back). Rust: 119 tests. TypeScript: 1,068 passed, typecheck and build clean.
- In real Chrome, a live run ("click the second link on the page", real model, local fixture): 2 model calls, the link was clicked, 0 forms submitted, and the guard decision came from the core (`raya.core.last` = "rust").
- Measured cost: the TypeScript rule is 2.44 µs per call, the Rust core through the JSON door 28.63 µs. For this function the boundary costs about twelve times what it saves, which is the expected answer for a micro-function; the core earns its place only when the work per call is large.

## Step AA (Dec 23): measuring the heavy paths before wiring any of them
- Candidates, measured head to head on the same data, TypeScript against the Rust core through the same JSON door (the door a real call has to pay for):
  - guard decision (small data): TypeScript 2.44 µs, Rust 28.63 µs. Rust loses, because the boundary costs more than the decision.
  - page outline, 282 nodes / 51 KB of AX JSON: TypeScript 8.3 ms, Rust 19.5 ms. Rust loses.
  - page outline, 842 nodes / 152 KB: TypeScript 21.0 ms, Rust 20.2 ms. A dead heat.
  - page outline, 2802 nodes / 516 KB: TypeScript 36.7 ms, Rust 36.0 ms. A dead heat, inside the noise.
- Both sides build the same tree: the parity test (`src/raya/wasm/__tests__/outline.test.ts`) asserts identical line counts and character counts at all three sizes, so the comparison is of equal work, not of different output.
- Conclusion: with JSON as the boundary, none of these three wins. Serializing and parsing the capture costs about what the tree build costs, so the work Rust does is hidden by the crossing. `estimateTokens` was not measured: it is `text.length / 4`, and in Rust it would also have to count UTF-16 units to match JavaScript, so there is nothing to win.
- What would win, in order of confidence: one call that does the whole perception pass (tree, render, budget) so the capture crosses once instead of four times; a long-lived Rust store where per-turn work is large and the boundary is paid once per run; or typed arrays in shared memory instead of JSON. None of those is a slice; each is a change of shape, and worth agreeing before starting.

## Step AB (Dec 23): the whole perception pass in one crossing
- rust/src/wasm.rs `raya_perceive(frame, budget)` and src/raya/wasm/core.ts `perceive`/`perceiveText`: tree, ref assignment, lines and budget run inside one call, so the capture crosses once instead of being walked four times. `perceiveText` takes the frame as the JSON text it already is in the extension, so nothing is parsed and re-stringified on the JavaScript side.
- Parity: `src/raya/wasm/__tests__/perceive.test.ts` asserts the text, the line count and the cut counts are identical to the TypeScript path at 282, 842 and 2,802 nodes.
- Median of five runs after a warm-up (the earlier one-shot numbers were decided by a cold JIT and are not repeated here):
  - 282 nodes / 51 KB: TypeScript 3.2 ms, Rust from the object 2.9 ms, Rust from the text 2.2 ms
  - 842 nodes / 152 KB: TypeScript 5.4 ms, Rust 5.9 ms, Rust from the text 4.8 ms
  - 2,802 nodes / 516 KB: TypeScript 31.3 ms, Rust 17.9 ms, Rust from the text 16.1 ms
- So the win is real only on big pages: about 1.9x at 2,802 nodes, a wash at 842, about 1.4x at 282. Below roughly 500 nodes the crossing is the whole cost.
- Not done: the live path still uses the TypeScript passes. Wiring it means handing the panel's own ref scheme and record building through the same call, which is a change to how refs are made, not a swap of a function; that is the next step and it needs its own parity check against real snapshots.

## Step AC (Dec 23): the real-snapshot check, which says do not wire it
- Real snapshots captured through CDP `Accessibility.getFullAXTree` and saved as fixtures (`tests/fixtures/snapshots/`): example.com (40 nodes, 9 KB), developer.mozilla.org form page (4,581 nodes, 852 KB), the WebAssembly article on Wikipedia (11,441 nodes, 2.2 MB).
- Parity on those pages: the text, the line count and the cut counts are identical between the TypeScript path and the Rust pass, on all three. The port is faithful; that part holds.
- Timing on the same pages, median of three after a warm-up: example 0 ms TypeScript vs 1 ms Rust from the text; MDN form 14 ms vs 22 ms; Wikipedia 31 ms vs 41 ms. Rust is slower on every real page.
- That contradicts the synthetic measurement in step AB, where Rust won about 1.9x at 2,802 nodes. The difference is the shape of real captures: they are much larger for the same number of printable lines, most nodes are ignored or unnamed, and the JSON crossing is the dominant cost. The synthetic page was denser in actionable nodes than any real page is.
- Decision: the live path stays on the TypeScript passes. `raya_perceive` stays in the core, measured and unused, because the parity test is worth keeping and the next attempt (shared memory, or moving the ref registry too) should start from a real snapshot.

## Step AD (Dec 24): where a real task's time goes
- `src/agent/profile.ts` plus three hooks (the model call, the tool call, and the tree/refs build in the observe tool), off unless `raya.profile` is set in storage. The harness drives a real run and reads the entries back, so the profile is of the live path.
- Task, three runs on each of two sites, real model: open the site, type in its search box, press Enter, click the first result.
- Wikipedia: wall clock 16.6 s (median). Per call: model 3.4 s (2-4 calls a run, median 12,903 tokens a call), action 3.4 s, perception 73 ms. Actions by tool: `set` 3.4 s, `click` 3.4 s, `snapshot` 0.29 s.
- DuckDuckGo: wall clock 20.8 s. Per call: model 4.4 s (2-6 calls, median 9,787 tokens), action 0.6 s, perception 34 ms. Actions by tool: `set` 1.9 s, `press` 1.9 s, `snapshot` 0.19 s.
- Perception is 0.2-1% of a run: 34-73 ms against 16-21 s. Whatever the tree costs, it is not the problem, which is the same conclusion the Rust measurements reached from the other side.
- The two slices that matter: the model call (most of the wall clock, 8-22 s of it a run across 2-6 calls) and the action wait (1.9-3.4 s for one click or one field). The action wait is `waitForActionable`, which retries on a schedule up to a 5 s budget; the click itself is milliseconds.

## Step AE (Dec 24): the action wait is not where the seconds are
- Finer profile inside an action: the actionability probe, the confirmation gate, the evidence settle and the post-action page state, each timed separately.
- Wikipedia, three runs: actionability probe for a click 61 ms median (120 ms across two clicks). Evidence settle 2.05 s median (n=4, max 2.25 s). Post-action snapshot 1.09 s median. Perception 92 ms. Model call 1.97 s median.
- So the 1.9-3.4 s an action costs is `Evidence.settle`, not `waitForActionable`. Settle polls every 100 ms until the tab is idle before it judges the effect, and on a real site the tab is rarely idle before 2 s because of background requests.
- Step AD's attribution of the action cost to the actionability wait was wrong; the actionability check and its 5 s budget are untouched, and the check itself is not weakened.

## Step AF (Dec 24): settle stops waiting for the network
- `Evidence.settle` no longer requires the network to be empty before it judges the effect: quiet now means the page stopped changing. A request that starts changes the evidence and its completion changes it again, so a request that matters is still seen; the old rule waited for the last background request on a busy site.
- Same task, same two sites, three runs each. Settle per action, non-navigation cases: 2,051 ms median before, 230 ms after. Wall clock: Wikipedia 13.5 s median before, 10.6 s after; DuckDuckGo 20.8 s before, 14.8 s after. Settles that follow a real navigation stay at 1.4-1.7 s, which is the page loading, not a wait.
- Failure cases after the change, run for real: a button with no handler clicked three times reported no effect each time ("the button itself had no effect on the page", 0 requests made); a link removed from the page before the click failed with "no longer available on the page (it vanished)" in 12.6 ms, and nothing was dispatched. Unconfirmed still counts as unconfirmed.

## Step AG (Dec 30): TinyASR as the local voice engine
- Why a sandbox page: the engine builds its workers from `blob:` URLs, and MV3 refuses `worker-src ... blob:` on an extension page (Chrome will not even load the extension: "Insecure CSP value"). So the engine runs in `sandbox/tinyasr.html`, declared under `sandbox.pages`, with a sandbox-only CSP (`script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; child-src/worker-src 'self' blob:`). `extension_pages` keeps exactly the CSP it had.
- `public/sandbox/`: the author's engine page and its two wasm builds (1.8 MB, Apache-2.0, attribution in the page and here), with three changes for a sandboxed origin: the service-worker trick for cross-origin isolation is skipped (reading `navigator.serviceWorker` throws in a sandbox), the model base is an absolute URL, and the model packs are fetched at runtime from the author's host, never shipped here. That host serves `access-control-allow-origin: *`, checked, so the sandbox origin can fetch them directly.
- `public/sandbox-host.html` + `sandbox-host.js`: the bridge, audio bytes in and text out by postMessage. `src/raya/voice/tinyasr.ts` keeps one hidden iframe of it and exposes `transcribeLocally`. `src/side-panel/App.tsx` uses it when `voiceEngine` is `tinyasr` and falls back to the provider path on any failure, so a model pack that will not download costs a slower answer, not a lost recording. Settings → Voice has the choice.
- Measured, single-threaded, in the extension (no cross-origin isolation available, so no threads): English 3.4 s clip → 1,602 ms through the host page, 1,200 ms from the panel's own origin with the model cached; Telugu 5.1 s clip → 2,401 ms, language picked by the engine itself. Both transcribed correctly.

## Step AH — Preemptive starts (EcoGPT Preemptive Prompter)

Fasil approved wiring the Preemptive Prompter into the typed command box, to hide the model's first-call latency rather
than to save tokens. Behind a switch, off by default (`nb.preempt`), so the normal path is untouched while it is off.

- `src/raya/preemptive/vendor/`: the upstream runtime, unchanged (noncommercial licence, see its README, LICENSE and
  NOTICE). Weights are fetched from Hugging Face on first use, checked against the published SHA-256, cached.
- `src/raya/preemptive/score.ts`: scores the draft in the panel on each change. The draft never leaves the machine.
- Composer: while the switch is on, a score at or above 0.5 asks for an early start; an edit drops it. Nothing is
  shown or sent before Send.
- `src/extension/run-manager.ts`: `preempt` asks the model with the draft and holds the reply in memory; `preempt-cancel`
  aborts it. A send of the same text hands the held reply to the run; a reply that wanted a tool is never reused, and
  the early request's answer is only ever shown after Send.
- `src/agent/loop.ts`: `prefill` gives the first turn a reply the worker already has, instead of a second call.
- Measured in real Chrome with the same question, three runs each (Enter to first visible answer): off 3,861 / 5,885 /
  2,139 ms, on 976 / 486 / 959 ms, with one model request per run and it starting about 460 ms before Enter. The
  remaining delay with it on is the run's own start-up, not the model.

## Step AI — Early starts are page-aware

The limit recorded in Step AH was that a reused early answer never saw the page. Two ways to close it: rebuild the
early request with the page outline, or skip the early start for anything that leans on the page. Skipping is the
honest one. Rebuilding means reading the tab before Send and reusing an outline that may already be stale by the time
Send comes, and a confidently wrong answer about the page is worse than a slightly slower right one. So:

- `src/raya/preemptive/self-contained.ts`: by code, not by a model. A draft is started early only when it names no
  page, does not point here or at "it", and is not an instruction to act (click, open, search, book, fill…). A draft
  the rule cannot place loses the head start.
- The panel asks for an early start only for such a draft, and the worker refuses any other, so the rule holds however
  it is asked.
- Measured in real Chrome with a real page open (Lisbon Cat Shelter fixture), Enter to first visible answer:
  - "Summarise this page in one sentence.", switch on: no early start (the one model request began 204 ms after Enter),
    answer read the page correctly (14 cats, 60 euro, opening hours, address), 1,356 ms.
  - The same, switch off: no early start either, same correct answer, 2,870 ms. The gap is model variance, not the
    feature: both made one request after Enter.
  - "What is the capital of France, and how many people live there?", switch on, with the same page open: early start
    448 ms before Enter, one request, 370 / 349 / 386 ms across three runs.

## Step AJ — Early starts say so

A working early start and a dead one looked the same from the panel. Two quiet markers, both only when the switch is on:

- In the composer, while a preemptive start is in flight: "Starting the answer early" (muted, left of the mode menu).
- Under an answer that came from one: "Started before you pressed Send" (`meta.earlyStart` on the entry, so it stays in
  the record and survives a reload).

Checked on screen in a real build: the pending line showed after typing the question, and the marker appeared under the
answer once it arrived. 1,078 tests, typecheck and build clean.
