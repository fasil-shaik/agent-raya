//! Agent Raya core, Rust port.
//!
//! This crate is the Rust rewrite of Raya's pure logic: the snapshot diff machinery, the token accounting, the
//! session token log and the skills format. It is deliberately free of browser APIs so it builds natively (for
//! tests) and to `wasm32-unknown-unknown` (for the extension). The browser-facing parts (capture over
//! chrome.debugger, clicking, the agent loop, LLM clients, the panel UI) are JavaScript glue that calls into this
//! core; see RUST.md at the repo root for the architecture and the porting status.

pub mod ax;
pub mod capture;
pub mod diff;
pub mod enrich;
pub mod hash;
pub mod layout;
pub mod llm_errors;
pub mod llm_overflow;
pub mod masking;
pub mod observe;
pub mod outline;
pub mod outline_stats;
pub mod refs;
pub mod site;
pub mod skills;
pub mod token_log;
pub mod tokens;
pub mod window;
