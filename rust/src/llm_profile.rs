//! Port of the request-side constants of src/llm/catalogue.ts and the output-limit rule of src/llm/profiles.ts.
//! The catalogue's model rows and `resolveProfile` are a later chunk; a profile reaches this code already made.

/// The output limit every request carries at most, for every model.
pub const OUTPUT_LIMIT: i64 = 16_384;
/// The smallest output limit a request carries, and the floor of halving a refused one.
pub const MIN_OUTPUT_LIMIT: i64 = 1_024;
/// The largest context window taken from a refusal or typed by the user.
pub const MAX_CONTEXT_WINDOW: i64 = 2_000_000;
/// The smallest window the user may type.
pub const MIN_CONTEXT_WINDOW: i64 = 16_384;

/// Whether a model reasons, and whether None is accepted on the wire. Absent means unknown.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReasoningSupport {
    None,
    Optional,
    Always,
}

/// What the extension knows about a model, resolved from the catalogue, overrides and learnt facts.
#[derive(Clone, Debug, PartialEq)]
pub struct ModelProfile {
    pub context_window: i64,
    pub max_output: i64,
    pub vision: bool,
    /// Whether the model reasons, and whether None is accepted on the wire. Absent when unknown.
    pub reasoning: Option<ReasoningSupport>,
    /// Tokens the provider counts for each token estimated at 4 characters. Unset means 1.
    pub count_factor: Option<f64>,
}

/// The output limit sent with each request: the fixed limit, or less where the model is known to take less,
/// capped so a reply cannot take most of a small window.
pub fn request_output_limit(profile: &ModelProfile) -> i64 {
    MIN_OUTPUT_LIMIT.max(
        profile
            .max_output
            .min(OUTPUT_LIMIT)
            .min(profile.context_window / 4),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_output_limit_caps_at_a_quarter_of_the_window() {
        let small = ModelProfile {
            context_window: 16_384,
            max_output: 16_384,
            vision: false,
            reasoning: None,
            count_factor: None,
        };
        assert_eq!(request_output_limit(&small), 4_096);
        let big = ModelProfile { context_window: 200_000, ..small.clone() };
        assert_eq!(request_output_limit(&big), 16_384);
        let tiny = ModelProfile { context_window: 2_048, max_output: 512, ..small };
        assert_eq!(request_output_limit(&tiny), MIN_OUTPUT_LIMIT);
    }
}
