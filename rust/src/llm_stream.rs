//! The retry and fallback decisions of one streaming turn: port of llm/stream.ts. The streaming itself, the SDK
//! and the waiting stay in the JS glue; every decision about what to send again, and what a failure means, is
//! here.

use serde::Serialize;
use serde_json::Value;

use crate::catalogue::{output_limit_names, MIN_OUTPUT_LIMIT};
use crate::llm_errors::{error_text, get_api_call_status_code, is_retryable, retry_after_ms, unwrap_error, LlmError, LlmErrorKind};
use crate::llm_overflow::{is_context_overflow, stated_context_limit};
use regex::Regex;
use std::sync::OnceLock;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RetryPolicy {
    pub attempts: u32,
    pub base_ms: u64,
    pub max_ms: u64,
}

pub const DEFAULT_RETRY: RetryPolicy = RetryPolicy { attempts: 3, base_ms: 1000, max_ms: 30_000 };

/// The usage a server reported, as the loop stores it. Null in TypeScript is None here.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct TokenUsage {
    pub input: u64,
    pub output: u64,
    #[serde(rename = "cacheRead")]
    pub cache_read: u64,
    #[serde(rename = "cacheWrite")]
    pub cache_write: u64,
    /// Reasoning tokens, counted inside `output` as the providers count them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cost: Option<f64>,
}

/// The SDK's usage object as the loop's TokenUsage, or None when the server reported no usage. Cost only when
/// the provider reports it.
pub fn to_usage(usage: &Value) -> Option<TokenUsage> {
    let input = usage.get("inputTokens").and_then(Value::as_u64);
    let output = usage.get("outputTokens").and_then(Value::as_u64);
    if input.is_none() && output.is_none() {
        return None;
    }
    let details = |key: &str, field: &str| usage.get(key).and_then(|d| d.get(field)).and_then(Value::as_u64);
    // Cost only when the provider reports it: a non-negative number.
    let cost = usage
        .get("raw")
        .and_then(|r| r.get("cost"))
        .and_then(Value::as_f64)
        .filter(|c| *c >= 0.0);
    let reasoning = details("outputTokenDetails", "reasoningTokens").filter(|r| *r > 0);
    Some(TokenUsage {
        input: input.unwrap_or(0),
        output: output.unwrap_or(0),
        cache_read: details("inputTokenDetails", "cacheReadTokens").unwrap_or(0),
        cache_write: details("inputTokenDetails", "cacheWriteTokens").unwrap_or(0),
        reasoning,
        cost,
    })
}

/// The wait before attempt `attempt` + 1: the server's Retry-After, capped, or exponential backoff with jitter.
/// `random` is the glue's Math.random(); `now_ms` reads date-form Retry-After headers.
pub fn backoff_ms(attempt: u32, policy: &RetryPolicy, error: &LlmError, now_ms: i64, random: f64) -> f64 {
    if let Some(asked) = retry_after_ms(error, now_ms) {
        return asked.min(policy.max_ms) as f64;
    }
    let exp = policy.base_ms as f64 * 2f64.powi(attempt as i32 - 1);
    (policy.max_ms as f64).min(exp / 2.0 + random * (exp / 2.0))
}

fn case_insensitive(pattern: &str) -> &'static Regex {
    static REASONING: OnceLock<Regex> = OnceLock::new();
    static IMAGES: OnceLock<Regex> = OnceLock::new();
    let slot = if pattern.contains("reasoning") { &REASONING } else { &IMAGES };
    slot.get_or_init(|| regex::RegexBuilder::new(pattern).case_insensitive(true).build().unwrap())
}

/// A 400 that names the reasoning option: the server did not take it, the field or that value. On every kind,
/// because a first-party model can be guessed too.
pub fn refuses_reasoning(status: Option<u32>, message: &str) -> bool {
    status == Some(400) && case_insensitive(r"reasoning|thinking|effort").is_match(message)
}

/// A 400 or 422 that names the output limit: the server takes fewer output tokens than were asked, unless the
/// message is a refusal for size, which the caller checks first. No number is read from it, since a stated
/// maximum can include a thinking budget the SDK adds.
pub fn refuses_output_limit(status: Option<u32>, message: &str) -> bool {
    (status == Some(400) || status == Some(422)) && output_limit_names().is_match(message)
}

/// A 400 that names an image: the model does not take images.
pub fn refuses_images(status: Option<u32>, message: &str) -> bool {
    status == Some(400) && case_insensitive(r"image|vision|multimodal").is_match(message)
}

/// The note an image is replaced with when the model refused images.
pub const IMAGE_NOT_SENT: &str = "[An image was here; this model does not take images.]";

fn is_image_part(part: &Value) -> bool {
    let ty = part.get("type").and_then(Value::as_str);
    ty == Some("image")
        || (ty == Some("file")
            && part
                .get("mediaType")
                .and_then(Value::as_str)
                .is_some_and(|m| m.starts_with("image/")))
}

/// The messages (a JSON array of the SDK's ModelMessage) with each image replaced by a short note; None when
/// there was none.
pub fn without_images(messages: &Value) -> Option<Value> {
    let list = messages.as_array()?;
    let mut found = false;
    let out: Vec<Value> = list
        .iter()
        .map(|m| {
            let Some(content) = m.get("content").and_then(Value::as_array) else {
                return m.clone();
            };
            let content: Vec<Value> = content
                .iter()
                .map(|part| {
                    if !is_image_part(part) {
                        return part.clone();
                    }
                    found = true;
                    serde_json::json!({ "type": "text", "text": IMAGE_NOT_SENT })
                })
                .collect();
            let mut m = m.clone();
            m.as_object_mut().unwrap()["content"] = Value::Array(content);
            m
        })
        .collect();
    if found {
        Some(Value::Array(out))
    } else {
        None
    }
}

/// What to do after a turn's request failed, in the TypeScript's order: a refused option or limit is sent again
/// without it (not counted as an attempt), then a retryable failure waits and retries, and anything else ends
/// the turn.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Decision {
    /// Send once more without the reasoning option (a value was refused).
    DropReasoning,
    /// Send once more with None's value replaced by Low's (None was refused).
    UseNoneRetry,
    /// Send once more with this output limit, halved from the refused one.
    LowerOutputLimit(u32),
    /// Send once more with each image replaced by a note.
    DropImages,
    /// Wait this many milliseconds, then send again (a counted attempt).
    Retry(f64),
    /// End the turn with the error.
    GiveUp,
}

/// The decision after a failure. Mirrors streamTurn's fallback chain: the caller tracks `reasoning_sent`,
/// `none_retry_available`, `max_output_tokens` and whether the messages hold images (its `withoutImages` call
/// decides `images_present`; when the decision is DropImages the stripped messages it computed are sent).
pub fn decide_on_failure(
    started: bool,
    fallback_enabled: bool,
    attempt: u32,
    policy: &RetryPolicy,
    error: &LlmError,
    now_ms: i64,
    random: f64,
    reasoning_sent: bool,
    none_retry_available: bool,
    max_output_tokens: Option<u32>,
    images_present: bool,
) -> Decision {
    let status = get_api_call_status_code(error);
    let text = error_text(error);
    let fallback = !started && fallback_enabled;
    if fallback && reasoning_sent && refuses_reasoning(status, &text) {
        return if none_retry_available { Decision::UseNoneRetry } else { Decision::DropReasoning };
    }
    if fallback
        && max_output_tokens.is_some_and(|limit| limit > MIN_OUTPUT_LIMIT)
        && refuses_output_limit(status, &text)
        && !is_context_overflow(error)
    {
        let limit = max_output_tokens.unwrap();
        return Decision::LowerOutputLimit(MIN_OUTPUT_LIMIT.max(limit / 2));
    }
    if fallback && images_present && refuses_images(status, &text) {
        return Decision::DropImages;
    }
    if !started && attempt < policy.attempts && is_retryable(error) {
        return Decision::Retry(backoff_ms(attempt, policy, error, now_ms, random));
    }
    Decision::GiveUp
}

/// What the turn's error says, for the loop: the message, the status, whether it is a context overflow, the
/// limit a refusal for size stated, and whether the network failed.
#[derive(Clone, Debug, PartialEq)]
pub struct FailureInfo {
    pub message: String,
    pub status: Option<u32>,
    pub overflow: bool,
    /// The context limit a refusal for size stated, when it stated one. A 413 is the server's own request size,
    /// not the model's window.
    pub limit: Option<u64>,
    pub network: bool,
}

pub fn failure_info(error: &LlmError) -> FailureInfo {
    let status = get_api_call_status_code(error);
    let text = error_text(error);
    let overflow = is_context_overflow(error);
    let limit = if overflow && status != Some(413) { stated_context_limit(&text) } else { None };
    FailureInfo {
        message: text,
        status,
        overflow,
        limit,
        // fetch rejects with a TypeError when the network fails.
        network: unwrap_error(error).kind == LlmErrorKind::Network,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::llm_profile::{request_output_limit, ModelProfile};
    use serde_json::json;
    use std::collections::HashMap;

    fn api_error(status: u32, body: &str, headers: &[(&str, &str)]) -> LlmError {
        LlmError {
            kind: LlmErrorKind::ApiCall,
            message: format!("HTTP {status}"),
            status_code: Some(status),
            response_body: Some(body.to_string()),
            response_headers: headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect::<HashMap<_, _>>(),
            sdk_retryable: false,
            last_error: None,
        }
    }

    #[test]
    fn backoff_honours_retry_after_and_grows_with_jitter() {
        assert_eq!(backoff_ms(1, &DEFAULT_RETRY, &api_error(429, "", &[("retry-after", "2")]), 0, 0.5), 2000.0);
        assert_eq!(backoff_ms(1, &DEFAULT_RETRY, &api_error(429, "", &[("Retry-After", "120")]), 0, 0.5), 30_000.0);
        assert_eq!(backoff_ms(1, &DEFAULT_RETRY, &api_error(500, "", &[]), 0, 0.0), 500.0);
        assert_eq!(backoff_ms(2, &DEFAULT_RETRY, &api_error(500, "", &[]), 0, 1.0), 2000.0);
    }

    #[test]
    fn output_limit_refusal_wordings() {
        for (status, message) in [
            (400, "max_tokens is too large: 20000. This model supports at most 16384 completion tokens, whereas you provided 20000."),
            (400, "max_tokens: 20000 > 8192, which is the maximum allowed number of output tokens for claude-3-haiku-20240307"),
            (400, "Invalid max_tokens value, the valid range of max_tokens is [1, 8192]"),
            (400, "The requested maxOutputTokens exceeds the maximum allowed for this model"),
            (400, "Malformed input request: #/maxTokens: 20000 is not less or equal to 8192"),
            (422, "max_new_tokens must be <= 4096"),
            (400, "Unsupported value: 'max_output_tokens' must be at most 4096"),
            (400, "`max_tokens` must be less than or equal to `8192`, the maximum value for `max_tokens` is less than the `context_window` for this model"),
        ] {
            assert!(refuses_output_limit(Some(status), message), "{message}");
        }
        for (status, message) in [
            (400, "This model's maximum context length is 8192 tokens. However, you requested 20000 tokens"),
            (429, "Rate limit reached: max tokens per minute 30000"),
            (500, "max_tokens is too large"),
            (400, "prompt is too long: 210000 tokens > 200000 maximum"),
        ] {
            assert!(!refuses_output_limit(Some(status), message), "{message}");
        }
        assert!(is_context_overflow(&api_error(400, "{\"message\":\"max_tokens and prompt exceed context limit\"}", &[])));
        assert!(!is_context_overflow(&api_error(
            400,
            "{\"error\":{\"message\":\"`max_tokens` must be less than or equal to `8192`, the maximum value for `max_tokens` is less than the `context_window` for this model\"}}",
            &[],
        )));
    }

    #[test]
    fn request_output_limit_bounds() {
        let profile = |context_window: u32, max_output: u32| ModelProfile {
            context_window,
            max_output,
            vision: false,
            reasoning: None,
            wire: None,
            count_factor: None,
        };
        assert_eq!(request_output_limit(&profile(1_000_000, crate::catalogue::OUTPUT_LIMIT)), 16_384);
        assert_eq!(request_output_limit(&profile(16_384, crate::catalogue::OUTPUT_LIMIT)), 4096);
        assert_eq!(request_output_limit(&profile(1_000_000, 2048)), 2048);
        assert_eq!(request_output_limit(&profile(2000, 500)), 1024);
    }

    #[test]
    fn usage_reads_what_the_server_reported() {
        assert_eq!(to_usage(&json!({})), None);
        assert_eq!(to_usage(&json!({"inputTokens": 3})), Some(TokenUsage { input: 3, output: 0, cache_read: 0, cache_write: 0, reasoning: None, cost: None }));
        let full = to_usage(&json!({
            "inputTokens": 10,
            "outputTokens": 5,
            "inputTokenDetails": {"cacheReadTokens": 7, "cacheWriteTokens": 2},
            "outputTokenDetails": {"reasoningTokens": 4},
            "raw": {"cost": 0.01},
        }))
        .unwrap();
        assert_eq!(full, TokenUsage { input: 10, output: 5, cache_read: 7, cache_write: 2, reasoning: Some(4), cost: Some(0.01) });
        // A negative cost is not a cost; a zero reasoning count is left out.
        let u = to_usage(&json!({"outputTokens": 1, "outputTokenDetails": {"reasoningTokens": 0}, "raw": {"cost": -1}})).unwrap();
        assert_eq!(u.reasoning, None);
        assert_eq!(u.cost, None);
        assert_eq!(serde_json::to_value(full).unwrap(), json!({"input": 10, "output": 5, "cacheRead": 7, "cacheWrite": 2, "reasoning": 4, "cost": 0.01}));
    }

    #[test]
    fn refuses_reasoning_and_images_by_status_and_message() {
        assert!(refuses_reasoning(Some(400), "reasoning is not supported"));
        assert!(refuses_reasoning(Some(400), "Unknown parameter: thinking"));
        assert!(refuses_reasoning(Some(400), "effort value refused"));
        assert!(!refuses_reasoning(Some(422), "reasoning is not supported"));
        assert!(!refuses_reasoning(Some(400), "some other problem"));
        assert!(refuses_images(Some(400), "this model does not support image input"));
        assert!(refuses_images(Some(400), "not a vision model"));
        assert!(!refuses_images(Some(400), "bad request"));
    }

    #[test]
    fn without_images_replaces_each_image_with_a_note() {
        let messages = json!([
            {"role": "user", "content": "plain text"},
            {"role": "user", "content": [
                {"type": "text", "text": "look"},
                {"type": "image", "image": "data:..."},
                {"type": "file", "mediaType": "image/png", "data": "..."},
                {"type": "file", "mediaType": "application/pdf", "data": "..."},
            ]},
        ]);
        let stripped = without_images(&messages).unwrap();
        assert_eq!(stripped[0], messages[0]);
        let content = stripped[1]["content"].as_array().unwrap();
        assert_eq!(content[0], json!({"type": "text", "text": "look"}));
        assert_eq!(content[1], json!({"type": "text", "text": IMAGE_NOT_SENT}));
        assert_eq!(content[2], json!({"type": "text", "text": IMAGE_NOT_SENT}));
        assert_eq!(content[3], json!({"type": "file", "mediaType": "application/pdf", "data": "..."}));
        assert_eq!(without_images(&json!([{"role": "user", "content": "no images"}])), None);
    }

    #[test]
    fn failure_decisions_follow_the_fallback_chain() {
        let rate_limited = api_error(429, "", &[]);
        let reasoning_refused = api_error(400, "reasoning_effort is not supported", &[]);
        let limit_refused = api_error(400, "max_tokens is too large", &[]);
        let images_refused = api_error(400, "this model does not support image input", &[]);
        // A refused reasoning value: None's retry first, then drop.
        assert_eq!(
            decide_on_failure(false, true, 1, &DEFAULT_RETRY, &reasoning_refused, 0, 0.5, true, true, None, false),
            Decision::UseNoneRetry
        );
        assert_eq!(
            decide_on_failure(false, true, 1, &DEFAULT_RETRY, &reasoning_refused, 0, 0.5, true, false, None, false),
            Decision::DropReasoning
        );
        // A refused output limit halves to the floor, never below it.
        assert_eq!(
            decide_on_failure(false, true, 1, &DEFAULT_RETRY, &limit_refused, 0, 0.5, false, false, Some(16_384), false),
            Decision::LowerOutputLimit(8192)
        );
        assert_eq!(
            decide_on_failure(false, true, 1, &DEFAULT_RETRY, &limit_refused, 0, 0.5, false, false, Some(1500), false),
            Decision::LowerOutputLimit(1024)
        );
        assert_eq!(
            decide_on_failure(false, true, 1, &DEFAULT_RETRY, &limit_refused, 0, 0.5, false, false, Some(1024), false),
            Decision::GiveUp
        );
        // A refusal for size is not a refused output limit.
        let overflow = api_error(400, "prompt is too long: 210000 tokens > 200000 maximum", &[]);
        assert_eq!(
            decide_on_failure(false, true, 1, &DEFAULT_RETRY, &overflow, 0, 0.5, false, false, Some(16_384), false),
            Decision::GiveUp
        );
        // Refused images strip them; with none present there is nothing to strip.
        assert_eq!(
            decide_on_failure(false, true, 1, &DEFAULT_RETRY, &images_refused, 0, 0.5, false, false, None, true),
            Decision::DropImages
        );
        assert_eq!(
            decide_on_failure(false, true, 1, &DEFAULT_RETRY, &images_refused, 0, 0.5, false, false, None, false),
            Decision::GiveUp
        );
        // A retryable failure waits; the last attempt gives up; once text streamed nothing is retried.
        assert_eq!(
            decide_on_failure(false, true, 1, &DEFAULT_RETRY, &rate_limited, 0, 0.5, false, false, None, false),
            Decision::Retry(750.0)
        );
        assert_eq!(
            decide_on_failure(false, true, 3, &DEFAULT_RETRY, &rate_limited, 0, 0.5, false, false, None, false),
            Decision::GiveUp
        );
        assert_eq!(
            decide_on_failure(true, true, 1, &DEFAULT_RETRY, &rate_limited, 0, 0.5, false, false, None, false),
            Decision::GiveUp
        );
        // Probes disable the fallback chain: a refusal comes back as the error.
        assert_eq!(
            decide_on_failure(false, false, 1, &DEFAULT_RETRY, &reasoning_refused, 0, 0.5, true, true, None, false),
            Decision::GiveUp
        );
    }

    #[test]
    fn failure_info_reads_the_error() {
        let overflow = api_error(400, "", &[("x", "y")]);
        let overflow = LlmError { response_body: Some("{\"message\":\"maximum context length is 128000 tokens\"}".to_string()), ..overflow };
        let info = failure_info(&overflow);
        assert!(info.overflow);
        assert_eq!(info.status, Some(400));
        assert_eq!(info.limit, Some(128_000));
        assert!(!info.network);
        // A 413 is the server's own request size, not the model's window.
        let big = api_error(413, "maximum context length is 128000", &[]);
        let info = failure_info(&big);
        assert!(info.overflow);
        assert_eq!(info.limit, None);
        // fetch rejects with a TypeError when the network fails.
        let net = LlmError::new(LlmErrorKind::Network, "fetch failed");
        assert!(failure_info(&net).network);
    }
}
