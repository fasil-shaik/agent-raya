//! The one door between the extension and this crate.
//!
//! The browser side hands over a JSON request and gets a JSON answer back, so nothing about Rust's types has to be
//! mirrored in JavaScript and no generated glue is needed: one exported function, one allocator pair, and a packed
//! pointer and length. This is the narrow first slice: the run loop's guard decision, which is plain code with no I/O.

use std::alloc::{alloc, dealloc, Layout};

use serde::Deserialize;
use serde_json::Value;

use crate::guards::Guards;
use crate::capture::FrameCapture;
use crate::outline::{apply_budget, assign_refs, build_frame_tree, render_lines, Arena, TreeStats};
use crate::store_types::GuardState;

/// What the extension sends: one call's outcome, and the guard state before it.
#[derive(Deserialize)]
struct GuardRequest {
    state: GuardState,
    tool: String,
    #[serde(default)]
    args: Value,
    #[serde(default)]
    result: Option<Value>,
    #[serde(default, rename = "isError")]
    is_error: bool,
}

/// A buffer the host can read, handed back as one u64: high 32 bits the pointer, low 32 bits the length.
fn hand_back(text: String) -> u64 {
    let bytes = text.into_bytes();
    let len = bytes.len() as u32;
    let layout = Layout::array::<u8>(bytes.len()).expect("layout");
    unsafe {
        let ptr = alloc(layout);
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
        ((ptr as u64) << 32) | len as u64
    }
}

/// The host calls this to hand bytes in; it gets the pointer back and writes at it.
#[no_mangle]
pub extern "C" fn raya_alloc(len: u32) -> *mut u8 {
    unsafe { alloc(Layout::array::<u8>(len as usize).expect("layout")) }
}

/// Frees a buffer this module handed back, after the host has copied it out.
#[no_mangle]
pub extern "C" fn raya_free(ptr: u32, len: u32) {
    unsafe { dealloc(ptr as *mut u8, Layout::array::<u8>(len as usize).expect("layout")) }
}

/// The guard decision for one call: the new state and the verdict, as JSON.
#[no_mangle]
pub extern "C" fn raya_guard_record(ptr: u32, len: u32) -> u64 {
    let input = unsafe { std::slice::from_raw_parts(ptr as *const u8, len as usize) };
    let answer = match serde_json::from_slice::<GuardRequest>(input) {
        Ok(request) => {
            let mut guards = Guards::new(request.state);
            let verdict = guards.record(&request.tool, &request.args, request.result.as_ref(), request.is_error);
            serde_json::json!({ "state": guards.state, "verdict": verdict }).to_string()
        }
        Err(error) => serde_json::json!({ "error": error.to_string() }).to_string(),
    };
    hand_back(answer)
}

/// The page outline for one captured frame: the same tree the TypeScript builder makes, as lines.
#[no_mangle]
pub extern "C" fn raya_outline(ptr: u32, len: u32) -> u64 {
    let input = unsafe { std::slice::from_raw_parts(ptr as *const u8, len as usize) };
    let answer = match serde_json::from_slice::<FrameCapture>(input) {
        Ok(frame) => {
            let mut arena = Arena::default();
            let mut stats = TreeStats::default();
            let fields = std::collections::HashMap::new();
            let roots = build_frame_tree(&mut arena, &frame, &fields, &mut stats);
            let lines = render_lines(&arena, &roots);
            let chars: usize = lines.iter().map(|l| l.text.len()).sum();
            serde_json::json!({ "lines": lines.len(), "chars": chars }).to_string()
        }
        Err(error) => serde_json::json!({ "error": error.to_string() }).to_string(),
    };
    hand_back(answer)
}

/// The whole perception pass in one crossing: tree, refs, lines, budget. The frame goes in once and the text comes
/// back once, so the capture is serialised once instead of at every step.
#[no_mangle]
pub extern "C" fn raya_perceive(ptr: u32, len: u32) -> u64 {
    let input = unsafe { std::slice::from_raw_parts(ptr as *const u8, len as usize) };
    let answer = match serde_json::from_slice::<PerceiveRequest>(input) {
        Ok(request) => {
            let mut arena = Arena::default();
            let mut stats = TreeStats::default();
            let fields = std::collections::HashMap::new();
            let roots = build_frame_tree(&mut arena, &request.frame, &fields, &mut stats);
            let mut n = 0usize;
            assign_refs(&mut arena, &roots, &mut |_, _, _, _| {
                n += 1;
                format!("n{n}")
            });
            let lines = render_lines(&arena, &roots);
            let cut = apply_budget(&lines, request.budget);
            let text: Vec<&str> = cut.lines.iter().map(|l| l.text.as_str()).collect();
            serde_json::json!({
                "text": text.join("\n"),
                "lines": cut.lines.len(),
                "cutLines": cut.cut_lines,
                "cutRefs": cut.cut_refs,
            })
            .to_string()
        }
        Err(error) => serde_json::json!({ "error": error.to_string() }).to_string(),
    };
    hand_back(answer)
}

#[derive(Deserialize)]
struct PerceiveRequest {
    frame: FrameCapture,
    #[serde(default = "default_budget")]
    budget: usize,
}

fn default_budget() -> usize {
    12_000
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Calls the exported function the way the extension does: copy in, call, copy out, free.
    fn call(request: &str) -> String {
        let bytes = request.as_bytes();
        let input = raya_alloc(bytes.len() as u32);
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), input, bytes.len()) };
        let packed = raya_guard_record(input as u32, bytes.len() as u32);
        let out_ptr = (packed >> 32) as u32;
        let out_len = (packed & 0xffff_ffff) as u32;
        let answer = unsafe { std::slice::from_raw_parts(out_ptr as *const u8, out_len as usize) };
        let text = String::from_utf8(answer.to_vec()).expect("utf8");
        raya_free(out_ptr, out_len);
        text
    }

    #[test]
    fn a_repeated_call_is_nudged_and_a_fifth_error_stops_the_run() {
        let mut state = serde_json::to_value(GuardState::default()).unwrap();
        let mut last = String::new();
        for _ in 0..3 {
            let request = serde_json::json!({ "state": state, "tool": "click", "args": { "ref": "n1" }, "result": { "ok": true } }).to_string();
            last = call(&request);
            state = serde_json::from_str::<Value>(&last).unwrap()["state"].clone();
        }
        assert!(last.contains("nudge"), "{last}");

        let mut state = serde_json::to_value(GuardState::default()).unwrap();
        for _ in 0..5 {
            let request = serde_json::json!({ "state": state, "tool": "click", "args": { "ref": "n2" }, "isError": true }).to_string();
            last = call(&request);
            state = serde_json::from_str::<Value>(&last).unwrap()["state"].clone();
        }
        assert!(last.contains("5 calls in a row failed"), "{last}");
    }

    #[test]
    fn bad_json_comes_back_as_an_error_not_a_trap() {
        assert!(call("not json").contains("error"));
    }
}
