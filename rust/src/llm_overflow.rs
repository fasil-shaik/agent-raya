//! Context-overflow detection: port of llm/overflow.ts. The patterns follow pi-ai's `isContextOverflow`.

use regex::Regex;

use crate::llm_errors::{error_text, get_api_call_status_code, LlmError};

/// From llm/catalogue.ts: the largest window any known model has.
pub const MAX_CONTEXT_WINDOW: u64 = 2_000_000;

fn overflow_patterns() -> Vec<Regex> {
    [
        r"prompt is too long",
        r"input is too long",
        r"exceeds the context window",
        r"maximum context length is \d+",
        r"context[_ ]length[_ ]exceeded",
        r"input token count.*exceeds the maximum",
        r"exceeds the maximum number of tokens",
        r"maximum prompt length is \d+",
        r"reduce the length of the messages",
        r"exceeds the available context size",
        r"greater than the context length",
        r"context (window|length) (exceeds|exceeded)",
        r"prompt too long",
        r"exceeded max context length",
        r"too many tokens",
        r"token limit (exceeded|reached)",
        r"request too large",
        r"exceeds the limit of \d+ tokens",
        r"exceeds? (the )?context limit",
    ]
    .iter()
    .map(|p| Regex::new(&format!("(?i){p}")).unwrap())
    .collect()
}

/// Whether a provider's error says the request was too large for the model's context.
pub fn is_context_overflow(error: &LlmError) -> bool {
    if get_api_call_status_code(error) == Some(413) {
        return true;
    }
    let text = error_text(error);
    overflow_patterns().iter().any(|p| p.is_match(&text))
}

/// A silent overflow: the server reported more input than the window holds, and truncated it.
pub fn is_silent_overflow(reported_input: Option<u64>, context_window: u64) -> bool {
    matches!(reported_input, Some(input) if context_window > 0 && input > context_window)
}

/// The context limit a refusal for size states, when it is one of the recorded wordings and a plausible window.
pub fn stated_context_limit(text: &str) -> Option<u64> {
    let patterns = [r"maximum context length is (\d+)", r"maximum prompt length is (\d+)"];
    for pattern in patterns {
        let re = Regex::new(&format!("(?i){pattern}")).unwrap();
        if let Some(caps) = re.captures(text) {
            if let Ok(n) = caps[1].parse::<u64>() {
                if (1000..=MAX_CONTEXT_WINDOW).contains(&n) {
                    return Some(n);
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::llm_errors::{LlmError, LlmErrorKind};

    fn err(status: u32, body: &str) -> LlmError {
        let mut e = LlmError::new(LlmErrorKind::ApiCall, "m");
        e.status_code = Some(status);
        e.response_body = Some(body.to_string());
        e
    }

    #[test]
    fn recognises_the_recorded_wordings() {
        for body in [
            "prompt is too long: 213456 tokens > 200000 maximum",
            "This model's maximum context length is 128000 tokens. However, your messages resulted in 130000 tokens.",
            "context_length_exceeded",
            "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).",
            "the request exceeds the available context size, try increasing it",
            "Trying to keep the first 5000 tokens when context the overflows. However, the model is loaded with context length of 4096 which is greater than the context length",
            "prompt too long; exceeded max context length by 100 tokens",
        ] {
            assert!(is_context_overflow(&err(400, body)), "{body}");
        }
    }

    #[test]
    fn ignores_other_errors_and_recognises_413() {
        assert!(!is_context_overflow(&err(400, "invalid api key")));
        assert!(is_context_overflow(&err(413, "")));
    }

    #[test]
    fn detects_a_silent_overflow_from_reported_usage() {
        assert!(is_silent_overflow(Some(40_000), 32_768));
        assert!(!is_silent_overflow(Some(30_000), 32_768));
        assert!(!is_silent_overflow(None, 32_768));
    }

    #[test]
    fn reads_the_limit_from_the_recorded_wordings() {
        assert_eq!(
            stated_context_limit(
                "This model's maximum context length is 131072 tokens. However, you requested 140000 tokens (139000 in the messages, 1000 in the completion)."
            ),
            Some(131_072)
        );
        assert_eq!(
            stated_context_limit("This model's maximum prompt length is 256000 but the request contains 300000 tokens."),
            Some(256_000)
        );
    }

    #[test]
    fn reads_nothing_from_another_wording_a_rate_limit_or_out_of_range() {
        assert_eq!(stated_context_limit("Your input exceeds the context window of this model."), None);
        assert_eq!(stated_context_limit("prompt is too long: 210000 tokens > 200000 maximum"), None);
        assert_eq!(stated_context_limit("Rate limit reached: limit 30000 tokens per minute"), None);
        assert_eq!(stated_context_limit("maximum context length is 512 tokens"), None);
        assert_eq!(stated_context_limit("maximum context length is 3000000 tokens"), None);
    }
}
