# Browser compatibility plan

Requirement (Fasil, Dec 3): Raya should work in every major browser, Brave included.

## What the code uses today (counted from src/, Dec 3)
- `chrome.debugger` (CDP): the perception pipeline (DOMSnapshot, AX tree) and input dispatch depend on it.
- `chrome.sidePanel`, `chrome.offscreen`, `chrome.scripting`, `chrome.tabs.captureVisibleTab`, `chrome.downloads`, `chrome.storage.local/session`.
- Manifest: MV3, `minimum_chrome_version` 125.

## Priority (Fasil, Dec 3)
Chrome, Edge and Brave first. Firefox and Safari later, accepting reduced fidelity (no CDP).

## Status per browser
- Chrome, Edge: Chromium, same API surface. Expected to work. Edge is not tested yet.
- Brave: Chromium. Not tested yet. Items to check on a real Brave: whether `chrome.sidePanel` and `chrome.debugger` behave as in Chrome; Shields blocking requests to model APIs or the extension's own fetches; fingerprint randomizing (canvas/audio) in captured pages; storage clearing on exit. Rust side: `browser_caps.rs` detects Brave by `navigator.brave`, since its user agent says Chrome.
- Firefox: no `chrome.debugger`, no `sidePanel` (has `sidebarAction`), no offscreen API. The CDP capture path cannot run. Needs a content-script capture driver (reduced fidelity) and a WXT Firefox build target.
- Safari: same gaps as Firefox, plus the Xcode wrapper/App Store route. Not started.

## Done
- `browser_caps.rs`: detects the browser from probed facts and picks driver (CDP or content-script), panel host (side panel, sidebar action, tab) and offscreen use. 6 tests.

## Next (Chromium and Brave first)
0. Brave checklist on a real Brave: sidePanel open, debugger attach, Shields on vs off for model API calls, canvas/audio fingerprint randomizing vs screenshots, storage after restart.
1. Glue: probe the APIs, pass `Probe` to WASM, route by the plan, feature-detect every `chrome.*` call.
2. Content-script capture driver for browsers without CDP (builds the same capture payload for the Rust outline builder).
3. WXT Firefox target; Safari later.
4. Test on real Chrome, Edge, Brave, Firefox; Playwright can cover Chrome and Firefox in CI.
