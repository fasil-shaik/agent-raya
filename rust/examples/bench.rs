//! Benchmark: build_observation over the TS fixtures, native. `cargo run --release --example bench`.

use std::time::Instant;

use raya::capture::Capture;
use raya::diff::{apply_diff, compact_ops, diff_lines};
use raya::observe::{build_observation, ObserveOptions};
use raya::outline::Arena;
use raya::refs::RefRegistry;

fn load(name: &str) -> Capture {
    let path =
        format!("{}/../src/browser-control/core/__tests__/payloads/{name}.capture.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn observe_once(capture: &Capture) -> usize {
    let mut arena = Arena::default();
    let mut registry = RefRegistry::new("e");
    let options =
        ObserveOptions { mode: "all".to_string(), window: None, scope: None, budget: 30_000 };
    let out = build_observation(&mut arena, capture, &mut registry, &options);
    out.refs.len() + out.body.len()
}

fn bench<F: FnMut() -> usize>(mut f: F, iters: u32) -> (f64, usize) {
    for _ in 0..20 {
        f();
    }
    let mut best = f64::INFINITY;
    let mut checksum = 0;
    for _ in 0..3 {
        let start = Instant::now();
        for _ in 0..iters {
            checksum += f();
        }
        best = best.min(start.elapsed().as_secs_f64() / iters as f64);
    }
    (best * 1e6, checksum)
}

fn main() {
    let names = [
        "d-clickables",
        "d-deep",
        "d-hidpi",
        "d-layout-table",
        "d-long",
        "form",
        "frames-nested",
        "shadow-closed",
    ];
    let mut total_us = 0.0;
    let mut checksum = 0usize;
    for name in names {
        let capture = load(name);
        let (us, sum) = bench(|| observe_once(&capture), 200);
        checksum += sum;
        total_us += us;
        println!("observe {name}: {us:.1} us/call");
    }
    println!("observe TOTAL (8 fixtures): {total_us:.1} us  (checksum {checksum})");

    // The diff: two long outlines, lines changed throughout.
    let long = include_str!("../../rust/oracles/d-long.default.json");
    let oracle: serde_json::Value = serde_json::from_str(long).unwrap();
    let body_a = oracle["body"].as_str().unwrap();
    let mut body_b = body_a.to_string();
    for i in (0..body_b.len()).step_by(997) {
        if body_b.as_bytes()[i].is_ascii_alphabetic() {
            body_b.replace_range(i..i + 1, "x");
        }
    }
    let a: Vec<String> = body_a.split('\n').map(str::to_string).collect();
    let mut checksum2 = 0usize;
    let (us, _) = bench(
        || {
            let d = diff_lines(&a, &body_b.split('\n').map(str::to_string).collect::<Vec<_>>()).unwrap();
            let script = compact_ops(&d);
            let back = apply_diff(&a, &script).unwrap();
            checksum2 += script.len() + back.len();
            script.len()
        },
        1000,
    );
    println!("diff+apply (d-long body, ~1/3 lines touched): {us:.1} us/call (checksum {checksum2})");
}
