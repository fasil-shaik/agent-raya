//! Model profiles: port of llm/profiles.ts. Each fact comes from the first source that states it: the overrides
//! stored on the model entry, what a test or a run learnt (`tested`), what the model's API said (`from_api`),
//! the catalogue's row, then the endpoint's defaults. The output limit has no row: it is the fixed limit unless
//! a source above states less. A local server's loaded window is then the window; a number it would load only
//! lowers it.

use crate::catalogue::{
    count_factor, find_row, is_cloud_endpoint, send_rule, ProviderKind, ReasoningEffort, ReasoningSupport,
    RowDef, WireEffort, MIN_OUTPUT_LIMIT, OUTPUT_LIMIT,
};

#[derive(Clone, Debug)]
pub struct ModelProfile {
    pub context_window: u32,
    pub max_output: u32,
    pub vision: bool,
    /// Whether the model reasons, and whether None is accepted on the wire. Absent when unknown.
    pub reasoning: Option<ReasoningSupport>,
    /// The row's map of efforts to wire values.
    pub wire: Option<&'static [(ReasoningEffort, WireEffort)]>,
    /// Tokens the provider counts for each token estimated at 4 characters. Unset means 1.
    pub count_factor: Option<f64>,
}

/// Facts learnt about a model at its server: from its API, or from a probe or a run.
#[derive(Clone, Copy, Debug, Default)]
pub struct LearntFacts<'a> {
    pub context_window: Option<u32>,
    pub max_output: Option<u32>,
    pub vision: Option<bool>,
    /// Whether the model takes an effort at all.
    pub reasons: Option<bool>,
    /// Whether None is accepted; absent when this source does not say.
    pub accepts_none: Option<bool>,
    /// When this record was last written.
    pub at: &'a str,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Overrides {
    pub context_window: Option<u32>,
    pub max_output: Option<u32>,
    pub vision: Option<bool>,
}

#[derive(Clone, Debug)]
pub struct ProfileInput<'a> {
    pub kind: ProviderKind,
    pub model_name: &'a str,
    /// The provider's base URL: the OpenAI-compatible card is a cloud endpoint only at a public host.
    pub base_url: Option<&'a str>,
    pub overrides: Option<Overrides>,
    /// The window a local server reported for the model.
    pub detected_context: Option<u32>,
    /// Whether that is the window the server has loaded, which is the window, or only what it would load.
    pub detected_loaded: bool,
    /// What the model's API said at the last test.
    pub from_api: Option<LearntFacts<'a>>,
    /// What a probe or a run's fallback found; taken over `from_api`.
    pub tested: Option<LearntFacts<'a>>,
}

impl<'a> Default for ProfileInput<'a> {
    fn default() -> Self {
        ProfileInput {
            kind: ProviderKind::Ollama,
            model_name: "",
            base_url: None,
            overrides: None,
            detected_context: None,
            detected_loaded: false,
            from_api: None,
            tested: None,
        }
    }
}

/// The capability made from two facts: "reasons: no" is `none`; "reasons" with None accepted is `optional`;
/// "reasons" with None refused or unknown is `always`; nothing about "reasons" is unknown.
pub fn capability_from(reasons: Option<bool>, accepts_none: Option<bool>) -> Option<ReasoningSupport> {
    let reasons = reasons?;
    if !reasons {
        return Some(ReasoningSupport::None);
    }
    Some(if accepts_none == Some(true) { ReasoningSupport::Optional } else { ReasoningSupport::Always })
}

struct ReasoningFacts<'t> {
    cloud: bool,
    row: Option<&'t RowDef>,
    reasons: Option<bool>,
    accepts_none: Option<bool>,
    vision_stated: bool,
}

/// Each reasoning fact from the first source that states it, and whether vision was stated.
fn reasoning_facts<'t>(input: &ProfileInput) -> ReasoningFacts<'t> {
    let cloud = is_cloud_endpoint(input.kind, input.base_url);
    let row = find_row(input.kind, input.model_name, None, Some(cloud));
    // A row states both facts; a family row only that the model reasons.
    let row_reasons = row.and_then(|r| r.reasoning).map(|r| r != ReasoningSupport::None);
    let row_none = match row {
        Some(r) if !r.family && r.reasoning.is_some() && r.reasoning != Some(ReasoningSupport::None) => {
            Some(r.reasoning == Some(ReasoningSupport::Optional))
        }
        _ => None,
    };
    let tested = input.tested;
    let from_api = input.from_api;
    ReasoningFacts {
        cloud,
        row,
        reasons: tested.and_then(|t| t.reasons).or(from_api.and_then(|f| f.reasons)).or(row_reasons),
        accepts_none: tested
            .and_then(|t| t.accepts_none)
            .or(from_api.and_then(|f| f.accepts_none))
            .or(row_none),
        vision_stated: input
            .overrides
            .and_then(|o| o.vision)
            .or(tested.and_then(|t| t.vision))
            .or(from_api.and_then(|f| f.vision))
            .is_some()
            || matches!(row, Some(r) if !r.family),
    }
}

/// JS `a || b` over optional numbers: 0 falls through like undefined.
fn or_num(first: Option<u32>, second: Option<u32>) -> Option<u32> {
    match first {
        Some(0) | None => second,
        x => x,
    }
}

pub fn resolve_profile(input: &ProfileInput) -> ModelProfile {
    let ReasoningFacts { cloud, row, reasons, accepts_none, .. } = reasoning_facts(input);
    let (base_window, base_vision) = match row {
        Some(r) => (r.context_window, r.vision),
        None if cloud => (crate::catalogue::CLOUD_DEFAULT.context_window, crate::catalogue::CLOUD_DEFAULT.vision),
        None => (crate::catalogue::LOCAL_DEFAULT.context_window, crate::catalogue::LOCAL_DEFAULT.vision),
    };
    let tested = input.tested;
    let from_api = input.from_api;
    let overrides = input.overrides;
    let mut context_window = or_num(
        overrides.and_then(|o| o.context_window),
        or_num(tested.and_then(|t| t.context_window), from_api.and_then(|f| f.context_window)),
    )
    .unwrap_or(base_window);
    let mut max_output = or_num(
        overrides.and_then(|o| o.max_output),
        or_num(tested.and_then(|t| t.max_output), from_api.and_then(|f| f.max_output)),
    )
    .unwrap_or(OUTPUT_LIMIT);
    let vision = overrides
        .and_then(|o| o.vision)
        .or(tested.and_then(|t| t.vision))
        .or(from_api.and_then(|f| f.vision))
        .unwrap_or(base_vision);
    let reasoning = capability_from(reasons, accepts_none);
    // A window the server has loaded is the window, the user's number capped by it; any other detected number
    // only lowers the window.
    if let Some(detected) = input.detected_context {
        if detected > 0 {
            let no_override = !matches!(overrides.and_then(|o| o.context_window), Some(v) if v != 0);
            context_window = if input.detected_loaded && no_override {
                detected
            } else {
                context_window.min(detected)
            };
        }
    }
    max_output = max_output.min(context_window);
    ModelProfile {
        context_window,
        max_output,
        vision,
        reasoning,
        wire: row.and_then(|r| r.wire),
        count_factor: count_factor(input.kind),
    }
}

/// What Test models's probes still need to find out: whether None is accepted, for a model that reasons or may,
/// with None's value through the row's map; and whether the model sees images, when that is a guess.
pub struct ProbeAsk {
    pub reasons: Option<bool>,
    pub none: bool,
    pub none_wire: Option<WireEffort>,
    pub image: bool,
}

pub fn probe_ask(input: &ProfileInput) -> ProbeAsk {
    let ReasoningFacts { row, reasons, accepts_none, vision_stated, .. } = reasoning_facts(input);
    ProbeAsk {
        reasons,
        none: reasons != Some(false) && accepts_none.is_none(),
        none_wire: row
            .and_then(|r| r.wire)
            .and_then(|w| w.iter().find(|(e, _)| *e == ReasoningEffort::None).map(|(_, v)| *v)),
        image: !vision_stated,
    }
}

/// The output limit sent with each request: the fixed limit, or less where the model is known to take less,
/// capped so a reply cannot take most of a small window.
pub fn request_output_limit(profile: &ModelProfile) -> u32 {
    MIN_OUTPUT_LIMIT.max(profile.max_output.min(OUTPUT_LIMIT).min(profile.context_window / 4))
}

/// What the SDK's `reasoning` option gets for an effort on this model, or None for nothing.
pub fn wire_effort(profile: &ModelProfile, effort: ReasoningEffort) -> Option<WireEffort> {
    send_rule(profile.reasoning, effort, profile.wire)
}

/// A live conversation's model and effort, made when none exists: the default model, with the setting's effort
/// for a model known to reason, or None for one that does not or whose capability is unknown.
pub fn make_pair<M>(
    model: M,
    setting: ReasoningEffort,
    capability: Option<ReasoningSupport>,
) -> (M, ReasoningEffort) {
    let reasoning = match capability {
        Some(ReasoningSupport::Optional) | Some(ReasoningSupport::Always) => setting,
        _ => ReasoningEffort::None,
    };
    (model, reasoning)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_catalogue_also_behind_a_vendor_prefix() {
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::Anthropic, model_name: "claude-sonnet-5-5", ..Default::default() });
        assert_eq!(p.context_window, 1_000_000);
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::OpenRouter, model_name: "anthropic/claude-sonnet-5-5", ..Default::default() });
        assert!(p.vision);
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::Ollama, model_name: "qwen3:8b", ..Default::default() });
        assert_eq!(p.context_window, 32_768);
    }

    #[test]
    fn falls_back_to_a_cautious_default() {
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::Ollama, model_name: "mystery", ..Default::default() });
        assert_eq!(p.context_window, 16_384);
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::OpenAI, model_name: "mystery", ..Default::default() });
        assert_eq!(p.context_window, 128_000);
    }

    #[test]
    fn applies_the_user_overrides_and_detection_only_lowers_the_window() {
        let base = ProfileInput { kind: ProviderKind::Ollama, model_name: "qwen3:8b", ..Default::default() };
        let p = resolve_profile(&ProfileInput {
            overrides: Some(Overrides { context_window: Some(65_536), vision: Some(true), ..Default::default() }),
            ..base.clone()
        });
        assert_eq!(p.context_window, 65_536);
        assert!(p.vision);
        let p = resolve_profile(&ProfileInput {
            overrides: Some(Overrides { context_window: Some(65_536), ..Default::default() }),
            detected_context: Some(8192),
            ..base.clone()
        });
        assert_eq!(p.context_window, 8192);
        let p = resolve_profile(&ProfileInput {
            overrides: Some(Overrides { context_window: Some(4096), ..Default::default() }),
            detected_context: Some(8192),
            ..base
        });
        assert_eq!(p.context_window, 4096);
    }

    #[test]
    fn caps_the_output_limit_of_a_request_to_a_quarter_of_the_window() {
        let p = resolve_profile(&ProfileInput {
            kind: ProviderKind::Ollama,
            model_name: "x",
            overrides: Some(Overrides { context_window: Some(8192), ..Default::default() }),
            ..Default::default()
        });
        assert_eq!(request_output_limit(&p), 2048);
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::Anthropic, model_name: "claude-sonnet-5-5", ..Default::default() });
        assert_eq!(request_output_limit(&p), 16_384);
    }
}
