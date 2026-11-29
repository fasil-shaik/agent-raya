//! Oracle tests: the Rust outline builder must produce byte-identical observations to the TypeScript original.
//! The oracles were dumped from the real TS buildObservation over the TS test fixtures (rust/oracles/*.json);
//! the fixtures themselves are the TS payloads (src/browser-control/core/__tests__/payloads/*.capture.json).

use std::collections::HashMap;
use std::path::PathBuf;

use raya::capture::Capture;
use raya::observe::{build_observation, ObserveOptions};
use raya::outline::Arena;
use raya::refs::RefRegistry;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct Oracle {
    header: String,
    body: String,
    notices: Vec<String>,
    refs: Vec<String>,
    status: String,
    frames: HashMap<String, u32>,
}

fn repo_path(rel: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join(rel)
}

fn load_capture(name: &str) -> Capture {
    let path = repo_path(&format!("src/browser-control/core/__tests__/payloads/{name}.capture.json"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path:?}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {path:?}: {e}"))
}

fn load_oracle(name: &str) -> Oracle {
    let path = repo_path(&format!("rust/oracles/{name}.json"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path:?}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {path:?}: {e}"))
}

fn run(capture: &Capture, mode: &str, window: Option<&str>, budget: usize) -> ObservationOutCmp {
    let mut arena = Arena::default();
    let mut registry = RefRegistry::new("e");
    let options = ObserveOptions {
        mode: mode.to_string(),
        window: window.map(str::to_string),
        scope: None,
        budget,
    };
    let out = build_observation(&mut arena, capture, &mut registry, &options);
    ObservationOutCmp {
        header: out.header,
        body: out.body,
        notices: out.notices,
        refs: out.refs,
        status: out.status.to_string(),
        frames: {
            let mut m = HashMap::new();
            m.insert("captured".to_string(), out.frames.captured);
            m.insert("skipped".to_string(), out.frames.skipped);
            m.insert("failed".to_string(), out.frames.failed);
            m
        },
    }
}

struct ObservationOutCmp {
    header: String,
    body: String,
    notices: Vec<String>,
    refs: Vec<String>,
    status: String,
    frames: HashMap<String, u32>,
}

fn check(oracle_name: &str, capture: &Capture, mode: &str, window: Option<&str>, budget: usize) {
    let oracle = load_oracle(oracle_name);
    let got = run(capture, mode, window, budget);
    assert_eq!(got.header, oracle.header, "{oracle_name}: header");
    assert_eq!(got.body, oracle.body, "{oracle_name}: body");
    assert_eq!(got.notices, oracle.notices, "{oracle_name}: notices");
    assert_eq!(got.refs, oracle.refs, "{oracle_name}: refs");
    assert_eq!(got.status, oracle.status, "{oracle_name}: status");
    assert_eq!(got.frames, oracle.frames, "{oracle_name}: frames");
}

#[test]
fn oracles_match_the_typescript_original() {
    for name in [
        "d-clickables",
        "d-deep",
        "d-hidpi",
        "d-layout-table",
        "d-long",
        "form",
        "frames-nested",
        "shadow-closed",
    ] {
        check(&format!("{name}.default"), &load_capture(name), "all", None, 30_000);
    }
    let form = load_capture("form");
    let bare: Capture = serde_json::from_value({
        let text = std::fs::read_to_string(
            repo_path("src/browser-control/core/__tests__/payloads/form.capture.json"),
        )
        .unwrap();
        let mut v: serde_json::Value = serde_json::from_str(&text).unwrap();
        v.as_object_mut().unwrap().remove("layout");
        v
    })
    .unwrap();
    check("form.bare", &bare, "all", None, 30_000);
    check("form.interactive", &form, "interactive", None, 30_000);
    check("form.viewport", &form, "all", Some("viewport"), 30_000);
    check("form.page", &form, "all", Some("page"), 30_000);
    check("form.budget2000", &form, "all", None, 2_000);
    let long = load_capture("d-long");
    check("d-long.viewport", &long, "all", Some("viewport"), 30_000);
    check("d-long.page", &long, "all", Some("page"), 30_000);
}
