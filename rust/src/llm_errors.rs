//! Errors of provider calls: port of llm/errors.ts.
//!
//! The TypeScript original dispatches on the SDK's error classes (`APICallError`, `RetryError`, `TypeError`...).
//! Classes do not cross the WASM boundary, so the JS glue serializes a failure into `LlmError` and this module
//! holds the decision logic unchanged.

use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LlmErrorKind {
    /// The SDK's APICallError: a response came back.
    ApiCall,
    /// The SDK's LoadAPIKeyError.
    LoadApiKey,
    /// The SDK's RetryError; `last_error` is the last underlying error.
    Retry,
    /// A DOMException-style abort (name "AbortError").
    Abort,
    /// fetch's TypeError on network failures.
    Network,
    /// Anything else.
    Other,
}

#[derive(Debug, Clone)]
pub struct LlmError {
    pub kind: LlmErrorKind,
    pub message: String,
    pub status_code: Option<u32>,
    pub response_body: Option<String>,
    pub response_headers: HashMap<String, String>,
    /// The SDK's own retryable flag, used when no status code came back.
    pub sdk_retryable: bool,
    pub last_error: Option<Box<LlmError>>,
}

use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
struct LlmErrorSerde {
    kind: String,
    message: String,
    status_code: Option<u32>,
    response_body: Option<String>,
    response_headers: HashMap<String, String>,
    sdk_retryable: bool,
    last_error: Option<Box<LlmErrorSerde>>,
}

impl Default for LlmErrorSerde {
    fn default() -> Self {
        LlmErrorSerde {
            kind: "other".to_string(),
            message: String::new(),
            status_code: None,
            response_body: None,
            response_headers: HashMap::new(),
            sdk_retryable: false,
            last_error: None,
        }
    }
}

impl LlmError {
    pub fn new(kind: LlmErrorKind, message: &str) -> Self {
        LlmError {
            kind,
            message: message.to_string(),
            status_code: None,
            response_body: None,
            response_headers: HashMap::new(),
            sdk_retryable: false,
            last_error: None,
        }
    }

    /// Parses the glue's JSON shape.
    pub fn from_json(value: &serde_json::Value) -> Result<Self, serde_json::Error> {
        let raw: LlmErrorSerde = serde_json::from_value(value.clone())?;
        Ok(Self::from_serde(raw))
    }

    fn from_serde(raw: LlmErrorSerde) -> Self {
        let kind = match raw.kind.as_str() {
            "api_call" => LlmErrorKind::ApiCall,
            "load_api_key" => LlmErrorKind::LoadApiKey,
            "retry" => LlmErrorKind::Retry,
            "abort" => LlmErrorKind::Abort,
            "network" => LlmErrorKind::Network,
            _ => LlmErrorKind::Other,
        };
        LlmError {
            kind,
            message: raw.message,
            status_code: raw.status_code,
            response_body: raw.response_body,
            response_headers: raw.response_headers,
            sdk_retryable: raw.sdk_retryable,
            last_error: raw.last_error.map(|e| Box::new(Self::from_serde(*e))),
        }
    }
}

/// The last underlying error of a retry error, or the error itself.
pub fn unwrap_error(error: &LlmError) -> &LlmError {
    if error.kind == LlmErrorKind::Retry {
        if let Some(last) = &error.last_error {
            return last;
        }
    }
    error
}

pub fn get_api_call_status_code(error: &LlmError) -> Option<u32> {
    let unwrapped = unwrap_error(error);
    if unwrapped.kind == LlmErrorKind::ApiCall { unwrapped.status_code } else { None }
}

pub fn get_api_call_response_body(error: &LlmError) -> Option<&str> {
    let unwrapped = unwrap_error(error);
    if unwrapped.kind == LlmErrorKind::ApiCall { unwrapped.response_body.as_deref() } else { None }
}

pub fn is_missing_api_key_error(error: &LlmError) -> bool {
    unwrap_error(error).kind == LlmErrorKind::LoadApiKey
}

/// The error's message with its response body, for overflow matching and for the user.
pub fn error_text(error: &LlmError) -> String {
    let unwrapped = unwrap_error(error);
    let message = &unwrapped.message;
    let body = get_api_call_response_body(unwrapped);
    match body {
        Some(body) if !body.is_empty() && !message.contains(body) && !only_repeats(body, message) => {
            format!("{message} {body}")
        }
        _ => message.clone(),
    }
}

/// Whether a JSON body says nothing but the message: that one field, alone, or with nothing else in an `error`
/// object.
fn only_repeats(body: &str, message: &str) -> bool {
    let Ok(json) = serde_json::from_str::<serde_json::Value>(body) else { return false };
    let Some(fields) = json.as_object() else { return false };
    if fields.len() != 1 {
        return false;
    }
    let (key, value) = fields.iter().next().unwrap();
    if key == "message" || key == "Message" {
        return value.as_str() == Some(message);
    }
    if key == "error" {
        if let Some(inner) = value.as_object() {
            return inner.len() == 1 && inner.get("message").and_then(|m| m.as_str()) == Some(message);
        }
    }
    false
}

/// Rate limits, server errors and network failures are retried; other client errors are not.
pub fn is_retryable(error: &LlmError) -> bool {
    let unwrapped = unwrap_error(error);
    if unwrapped.kind == LlmErrorKind::Abort {
        return false;
    }
    if unwrapped.kind == LlmErrorKind::ApiCall {
        return match unwrapped.status_code {
            None => unwrapped.sdk_retryable,
            Some(status) => status == 408 || status == 409 || status == 429 || status >= 500,
        };
    }
    unwrapped.kind == LlmErrorKind::Network
}

/// The delay a `Retry-After` (seconds or a date) or `retry-after-ms` header asks for, in milliseconds.
pub fn retry_after_ms(error: &LlmError, now_ms: i64) -> Option<u64> {
    let unwrapped = unwrap_error(error);
    if unwrapped.kind != LlmErrorKind::ApiCall {
        return None;
    }
    let get = |name: &str| unwrapped.response_headers.iter().find(|(k, _)| k.to_lowercase() == name).map(|(_, v)| v);
    if let Some(ms) = get("retry-after-ms") {
        if let Ok(ms) = ms.trim().parse::<f64>() {
            if ms.is_finite() && ms >= 0.0 {
                return Some(ms as u64);
            }
        }
    }
    let value = get("retry-after")?;
    if let Ok(seconds) = value.trim().parse::<f64>() {
        if seconds.is_finite() {
            return Some((seconds * 1000.0).max(0.0) as u64);
        }
    }
    let date = parse_http_date(value)?;
    Some((date - now_ms).max(0) as u64)
}

/// A refused request from a local server's CORS or origin check: no status, or 403 with no body.
pub fn is_origin_refused(error: &LlmError) -> bool {
    let unwrapped = unwrap_error(error);
    if unwrapped.kind == LlmErrorKind::Network {
        return true;
    }
    get_api_call_status_code(unwrapped) == Some(403)
}

/// An HTTP date ("Thu, 01 Jan 1970 00:00:10 GMT") as epoch milliseconds, as `Date.parse` reads it.
fn parse_http_date(value: &str) -> Option<i64> {
    let value = value.trim();
    // RFC 1123: "Sun, 06 Nov 1994 08:49:37 GMT". Also accept the two-letter weekday variants Date.parse takes.
    let comma = value.find(',')?;
    let rest = value[comma + 1..].trim();
    let mut parts = rest.split_whitespace();
    let day: i64 = parts.next()?.parse().ok()?;
    let month = match parts.next()? {
        "Jan" => 1,
        "Feb" => 2,
        "Mar" => 3,
        "Apr" => 4,
        "May" => 5,
        "Jun" => 6,
        "Jul" => 7,
        "Aug" => 8,
        "Sep" => 9,
        "Oct" => 10,
        "Nov" => 11,
        "Dec" => 12,
        _ => return None,
    };
    let year: i64 = parts.next()?.parse().ok()?;
    let time = parts.next()?;
    let mut hms = time.split(':');
    let hour: i64 = hms.next()?.parse().ok()?;
    let minute: i64 = hms.next()?.parse().ok()?;
    let second: i64 = hms.next().unwrap_or("0").parse().ok()?;
    let days = days_from_civil(year, month, day);
    Some((((days * 24 + hour) * 60 + minute) * 60 + second) * 1000)
}

/// Days since 1970-01-01 (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

#[cfg(test)]
mod tests {
    use super::*;

    fn err(status: u32, body: &str) -> LlmError {
        let mut e = LlmError::new(LlmErrorKind::ApiCall, "m");
        e.status_code = Some(status);
        e.response_body = Some(body.to_string());
        e
    }

    fn call(message: &str, body: &str) -> LlmError {
        let mut e = LlmError::new(LlmErrorKind::ApiCall, message);
        e.status_code = Some(400);
        e.response_body = Some(body.to_string());
        e
    }

    #[test]
    fn unwraps_a_retry_error() {
        let mut retry = LlmError::new(LlmErrorKind::Retry, "r");
        retry.last_error = Some(Box::new(err(500, "")));
        assert_eq!(unwrap_error(&retry).status_code, Some(500));
    }

    #[test]
    fn adds_the_response_body_only_when_it_says_more() {
        let aws = "The provided model identifier is invalid.";
        assert_eq!(error_text(&call(aws, "{\"message\":\"The provided model identifier is invalid.\"}")), aws);
        assert_eq!(error_text(&call(aws, "{\"Message\":\"The provided model identifier is invalid.\"}")), aws);
        assert_eq!(error_text(&call(aws, "{\"error\":{\"message\":\"The provided model identifier is invalid.\"}}")), aws);
        let more = "{\"error\":{\"message\":\"The provided model identifier is invalid.\",\"code\":\"context_length_exceeded\"}}";
        assert_eq!(error_text(&call(aws, more)), format!("{aws} {more}"));
        let other = "{\"message\":\"Something else\"}";
        assert_eq!(error_text(&call(aws, other)), format!("{aws} {other}"));
        assert_eq!(error_text(&call("Bad Gateway", "<html>upstream</html>")), "Bad Gateway <html>upstream</html>");
    }

    #[test]
    fn retries_rate_limits_server_errors_and_network_failures_only() {
        assert!(is_retryable(&err(429, "")));
        assert!(is_retryable(&err(503, "")));
        assert!(!is_retryable(&err(400, "")));
        assert!(!is_retryable(&err(401, "")));
        assert!(is_retryable(&LlmError::new(LlmErrorKind::Network, "Failed to fetch")));
        assert!(!is_retryable(&LlmError::new(LlmErrorKind::Abort, "a")));
    }

    #[test]
    fn reads_retry_after_as_seconds_a_date_or_ms() {
        let h = |headers: &[(&str, &str)]| {
            let mut e = LlmError::new(LlmErrorKind::ApiCall, "m");
            e.status_code = Some(429);
            e.response_headers = headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
            e
        };
        assert_eq!(retry_after_ms(&h(&[("retry-after", "3")]), 0), Some(3000));
        assert_eq!(retry_after_ms(&h(&[("retry-after-ms", "250")]), 0), Some(250));
        assert_eq!(retry_after_ms(&h(&[("retry-after", "Thu, 01 Jan 1970 00:00:10 GMT")]), 4000), Some(6000));
        assert_eq!(retry_after_ms(&h(&[]), 0), None);
    }
}
