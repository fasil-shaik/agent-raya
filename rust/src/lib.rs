//! Agent Raya core, Rust port.
//!
//! This crate is the Rust rewrite of Raya's pure logic: the snapshot diff machinery, the perception pipeline, the
//! token accounting, the session token log, the skills format, and the agent's context machinery (store types,
//! message building, elision, compaction, the ledger). It is deliberately free of browser APIs so it builds natively (for
//! tests) and to `wasm32-unknown-unknown` (for the extension). The browser-facing parts (capture over
//! chrome.debugger, clicking, the agent loop, LLM clients, the panel UI) are JavaScript glue that calls into this
//! core; see RUST.md at the repo root for the architecture and the porting status.

pub mod ax;
pub mod catalogue;
pub mod browser_caps;
pub mod capture;
pub mod compaction;
pub mod completion;
pub mod context;
pub mod diff;
pub mod elision;
pub mod guards;
pub mod enrich;
pub mod hash;
pub mod layout;
pub mod llm_errors;
pub mod llm_overflow;
pub mod llm_profile;
pub mod llm_stream;
pub mod masking;
pub mod observe;
pub mod outline;
pub mod prompt;
pub mod outline_stats;
pub mod records;
pub mod refs;
pub mod site;
pub mod skills;
pub mod store_types;
pub mod text;
pub mod token_log;
pub mod tokens;
pub mod wasm;
pub mod window;
