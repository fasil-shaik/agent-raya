//! Model catalogue: port of llm/catalogue.ts. Every model fact the extension knows, as data; no model-specific
//! condition lives anywhere else.

use regex::{Regex, RegexBuilder};
use std::sync::OnceLock;

#[path = "catalogue_table.rs"]
mod catalogue_table;
#[cfg(test)]
#[path = "catalogue_test_data.rs"]
mod catalogue_test_data;

/// The kinds of provider the extension talks to (llm/providers.ts).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProviderKind {
    Anthropic,
    OpenAI,
    Gemini,
    OpenAICompatible,
    Ollama,
    LmStudio,
    OpenRouter,
    Bedrock,
}

/// Whether a model reasons, and whether None is accepted on the wire. Absent means unknown.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReasoningSupport {
    None,
    Optional,
    Always,
}

/// The one setting the user sees.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReasoningEffort {
    None,
    Low,
    Medium,
    High,
}

/// The `reasoning` values the extension may send (never the SDK's `max`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WireEffort {
    None,
    Minimal,
    Low,
    Medium,
    High,
    Xhigh,
}

pub const REASONING_EFFORTS: [ReasoningEffort; 4] = [
    ReasoningEffort::None,
    ReasoningEffort::Low,
    ReasoningEffort::Medium,
    ReasoningEffort::High,
];

pub const WIRE_EFFORTS: [WireEffort; 6] = [
    WireEffort::None,
    WireEffort::Minimal,
    WireEffort::Low,
    WireEffort::Medium,
    WireEffort::High,
    WireEffort::Xhigh,
];

/// A catalogue row, as in the TypeScript table. `pattern` is the row's regex source, compiled on use.
pub struct RowDef {
    /// Stable; named by the catalogue's tests and the smoke report.
    pub id: &'static str,
    /// Tested against the model name: an exact row sees `bareName`, a range or family row sees `cleanName`.
    pub pattern: &'static str,
    pub ignore_case: bool,
    /// A range row: the first version it applies to, as `major.minor`.
    pub since: Option<&'static str>,
    /// A family row: the facts of the vendor's newest models; its `reasoning` says only that the model reasons.
    pub family: bool,
    /// The row applies on these kinds only; absent means every kind.
    pub kinds: Option<&'static [ProviderKind]>,
    pub context_window: u32,
    pub vision: bool,
    /// Absent means unknown.
    pub reasoning: Option<ReasoningSupport>,
    /// What an effort becomes on the wire where the vendor's scale differs; applied last.
    pub wire: Option<&'static [(ReasoningEffort, WireEffort)]>,
    /// The day the row was last checked, and against what.
    pub checked: &'static str,
    pub source: &'static str,
}

impl RowDef {
    fn re(&self) -> Regex {
        RegexBuilder::new(self.pattern)
            .case_insensitive(self.ignore_case)
            .build()
            .expect("catalogue pattern")
    }
}

impl std::fmt::Debug for RowDef {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "RowDef({})", self.id)
    }
}

/// The kinds that are always a local server; the OpenAI-compatible card is local or cloud by its host.
pub const LOCAL_KINDS: [ProviderKind; 2] = [ProviderKind::Ollama, ProviderKind::LmStudio];

/// An unknown model's window and vision, by endpoint.
pub struct EndpointDefault {
    pub context_window: u32,
    pub vision: bool,
}

pub const LOCAL_DEFAULT: EndpointDefault = EndpointDefault { context_window: 16_384, vision: false };
/// An unknown name on a cloud endpoint: a new model of a vendor whose models see images.
pub const CLOUD_DEFAULT: EndpointDefault = EndpointDefault { context_window: 128_000, vision: true };

/// Tokens the provider counts per token estimated at 4 characters, by kind.
pub fn count_factor(kind: ProviderKind) -> Option<f64> {
    match kind {
        ProviderKind::Anthropic => Some(1.3),
        _ => None,
    }
}

/// The output limit every request carries at most, for every model: no row states one (`requestOutputLimit`).
pub const OUTPUT_LIMIT: u32 = 16_384;

/// The largest context window taken from a refusal or typed by the user.
pub const MAX_CONTEXT_WINDOW: u32 = 2_000_000;

/// The smallest window the user may type: the local default, the smallest the agent runs in, since the system
/// prompt and the tools take about 9,000 tokens.
pub const MIN_CONTEXT_WINDOW: u32 = 16_384;

/// The smallest output limit a request carries, and the floor of halving a refused one.
pub const MIN_OUTPUT_LIMIT: u32 = 1024;

/// The names a provider gives the output limit in a refusal. Loose on purpose: a refusal it misses fails every
/// run of the model. Here so the smoke script reads the same pattern.
pub const OUTPUT_LIMIT_NAMES: &str = r"max(?:imum)?[_ ]?(?:output[_ ]?|completion[_ ]?|new[_ ]?)?tokens";

pub fn output_limit_names() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| RegexBuilder::new(OUTPUT_LIMIT_NAMES).case_insensitive(true).build().unwrap())
}

/// Names that never belong to a chat model the agent can use: image, video, music, speech, audio, embedding,
/// robotics and other specialist models.
pub const NOT_CHAT: &str = r"(?:^|[-_./:])(?:embed|embedding|embeddings|rerank|tts|whisper|transcribe|moderation|image|nano-banana|sora|veo|lyria|realtime|live|audio|search|computer-use|deep-research|robotics)(?=$|[-_./:\d])";

pub fn not_chat() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| RegexBuilder::new(NOT_CHAT).case_insensitive(true).build().unwrap())
}

/// The table: in order, the first row that fits is the row.
pub fn rows() -> &'static [RowDef] {
    catalogue_table::ROWS
}

fn compiled_rows() -> &'static Vec<Regex> {
    static RES: OnceLock<Vec<Regex>> = OnceLock::new();
    RES.get_or_init(|| rows().iter().map(|r| r.re()).collect())
}

/// The model name as the exact rows match it: without an OpenRouter-style `vendor/` prefix.
pub fn bare_name(model_name: &str) -> &str {
    match model_name.rfind('/') {
        Some(i) => &model_name[i + 1..],
        None => model_name,
    }
}

fn strip_re(name: &str, pattern: &str) -> String {
    Regex::new(pattern).unwrap().replace(name, "").into_owned()
}

/// The name as the range and family rows match it: without the prefix, an OpenRouter variant such as `:free`, a
/// trailing date, or a trailing `-preview`, `-latest` or `-exp`.
pub fn clean_name(model_name: &str) -> String {
    let mut name = strip_re(bare_name(model_name), r"(?i):[a-z-]+$");
    loop {
        let before = name.clone();
        name = strip_re(&name, r"-(\d{8}|\d{4}-\d{2}-\d{2})$");
        name = strip_re(&name, r"(?i)-(preview|latest|exp)$");
        if name == before {
            return name;
        }
    }
}

/// A Bedrock model or inference profile id as its vendor names the model: without up to two leading parts that
/// hold no digit, and without a version suffix (`-v1:0`, `-v1`, `:0`).
pub fn bedrock_name(id: &str) -> String {
    let mut name = id.to_string();
    for _ in 0..2 {
        match name.find('.') {
            Some(dot) if dot > 0 && !name[..dot].bytes().any(|b| b.is_ascii_digit()) => {
                name = name[dot + 1..].to_string();
            }
            _ => break,
        }
    }
    strip_re(&name, r"(?:-v\d+)?(?::\d+k?)*$")
}

/// JS `Number()` on a string, as close as the catalogue needs it: trimmed, empty is 0, non-numeric is NaN.
fn js_number(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// Whether `version` (`5.4`, `4-6`) is at least `since` (`5.4`), part by part.
pub fn at_least(version: &str, since: &str) -> bool {
    let v: Vec<f64> = version.split(['.', '-']).map(js_number).collect();
    let s: Vec<f64> = since.split('.').map(js_number).collect();
    let a = v.first().copied().unwrap_or(0.0);
    let b = v.get(1).copied().unwrap_or(0.0);
    let c = s.first().copied().unwrap_or(0.0);
    let d = s.get(1).copied().unwrap_or(0.0);
    if a != c {
        a > c
    } else {
        b >= d
    }
}

/// Whether a provider is a cloud endpoint: every kind but Ollama and LM Studio, and the OpenAI-compatible card
/// only at a public host, not at localhost, a private network address or a `.local` name.
pub fn is_cloud_endpoint(kind: ProviderKind, base_url: Option<&str>) -> bool {
    if LOCAL_KINDS.contains(&kind) {
        return false;
    }
    if kind != ProviderKind::OpenAICompatible {
        return true;
    }
    let parsed = match url::Url::parse(base_url.unwrap_or("")) {
        Ok(u) => u,
        Err(_) => return false,
    };
    let host = parsed.host_str().unwrap_or("").to_lowercase();
    let host = host.strip_prefix('[').unwrap_or(&host);
    let host = host.strip_suffix(']').unwrap_or(host);
    if !host.contains('.') || host.ends_with(".local") || host.ends_with(".localhost") {
        return false;
    }
    let ip: Vec<f64> = host.split('.').map(js_number).collect();
    if ip.len() == 4 && ip.iter().all(|n| n.fract() == 0.0 && *n >= 0.0 && *n < 256.0) {
        let a = ip[0] as u32;
        let b = ip[1] as u32;
        return !(a == 10
            || a == 127
            || a == 0
            || (a == 169 && b == 254)
            || (a == 172 && (16..32).contains(&b))
            || (a == 192 && b == 168));
    }
    true
}

/// The row for a model on a kind of provider: the first that fits, or None. Family rows apply on a cloud endpoint
/// only. On Bedrock the id is read as its vendor names the model, and only a model's own row or its version range
/// is taken, never a family row.
pub fn find_row<'t>(
    kind: ProviderKind,
    model_name: &str,
    table: Option<&'t [RowDef]>,
    cloud: Option<bool>,
) -> Option<&'t RowDef> {
    let cloud = cloud.unwrap_or(!LOCAL_KINDS.contains(&kind));
    let name = if kind == ProviderKind::Bedrock {
        bedrock_name(model_name)
    } else {
        model_name.to_string()
    };
    let bare = bare_name(&name);
    let clean = clean_name(&name);
    let (table, compiled): (&[RowDef], Option<&Vec<Regex>>) = match table {
        Some(t) => (t, None),
        None => (rows(), Some(compiled_rows())),
    };
    table.iter().enumerate().find(|(i, r)| {
        let re = match compiled {
            Some(res) => &res[*i],
            None => return find_row_matches(r, &r.re(), kind, cloud, bare, &clean),
        };
        find_row_matches(r, re, kind, cloud, bare, &clean)
    }).map(|(_, r)| r)
}

fn find_row_matches(
    r: &RowDef,
    re: &Regex,
    kind: ProviderKind,
    cloud: bool,
    bare: &str,
    clean: &str,
) -> bool {
    if let Some(kinds) = r.kinds {
        if !kinds.contains(&kind) {
            return false;
        }
    }
    if r.family {
        return cloud && kind != ProviderKind::Bedrock && re.is_match(clean);
    }
    match r.since {
        None => re.is_match(bare),
        Some(since) => {
            let v = re.captures(clean).and_then(|c| c.name("v").map(|m| m.as_str().to_string()));
            match v {
                Some(v) => at_least(&v, since),
                None => false,
            }
        }
    }
}

/// The send rule: what the SDK's `reasoning` option is given for an effort, or None when nothing is sent. In
/// this order: a model that takes no effort gets nothing; an unknown model at None gets nothing; an `always`
/// model's None becomes Low; then the row's map, if any.
pub fn send_rule(
    capability: Option<ReasoningSupport>,
    effort: ReasoningEffort,
    wire: Option<&[(ReasoningEffort, WireEffort)]>,
) -> Option<WireEffort> {
    if capability == Some(ReasoningSupport::None) {
        return None;
    }
    if capability.is_none() && effort == ReasoningEffort::None {
        return None;
    }
    let level = if capability == Some(ReasoningSupport::Always) && effort == ReasoningEffort::None {
        ReasoningEffort::Low
    } else {
        effort
    };
    let as_wire = |e: ReasoningEffort| match e {
        ReasoningEffort::None => WireEffort::None,
        ReasoningEffort::Low => WireEffort::Low,
        ReasoningEffort::Medium => WireEffort::Medium,
        ReasoningEffort::High => WireEffort::High,
    };
    Some(
        wire.and_then(|w| w.iter().find(|(e, _)| *e == level).map(|(_, v)| *v))
            .unwrap_or(as_wire(level)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::catalogue_test_data::{EXPECTED_BEDROCK, FACTS, MATRIX};
    use crate::llm_profile::{make_pair, resolve_profile, wire_effort, ProfileInput};

    const CLOUD_URL: &str = "https://api.example.com/v1";
    const LOCAL_URL: &str = "http://localhost:8000/v1";

    #[test]
    fn matrix_lookup_capability_and_wire() {
        for (kind, name, id, capability, wire, url) in MATRIX {
            let base_url = url.or(if *kind == ProviderKind::OpenAICompatible { Some(CLOUD_URL) } else { None });
            let row = find_row(*kind, name, None, Some(is_cloud_endpoint(*kind, base_url)));
            assert_eq!(row.map(|r| r.id), *id, "find_row({}, {})", name, id.unwrap_or("null"));
            let profile = resolve_profile(&ProfileInput { kind: *kind, model_name: name, base_url, ..Default::default() });
            assert_eq!(profile.reasoning, *capability, "capability of {}", name);
            let got: Vec<Option<WireEffort>> =
                REASONING_EFFORTS.iter().map(|e| wire_effort(&profile, *e)).collect();
            assert_eq!(got.as_slice(), wire.as_slice(), "wire of {}", name);
        }
    }

    #[test]
    fn every_row_is_named_at_least_once() {
        let named: std::collections::HashSet<Option<&str>> = MATRIX.iter().map(|m| m.2).collect();
        let unnamed: Vec<&str> = rows().iter().map(|r| r.id).filter(|id| !named.contains(&Some(*id))).collect();
        assert_eq!(unnamed, Vec::<&str>::new());
    }

    #[test]
    fn rows_have_unique_ids_a_date_a_source_and_a_version_group_on_ranges() {
        let ids: std::collections::HashSet<&str> = rows().iter().map(|r| r.id).collect();
        assert_eq!(ids.len(), rows().len());
        let date = Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap();
        for r in rows() {
            assert!(date.is_match(r.checked), "{} checked", r.id);
            assert!(!r.source.is_empty(), "{} source", r.id);
            if r.since.is_some() {
                assert!(r.pattern.contains("?<v>"), "{} version group", r.id);
            }
        }
    }

    #[test]
    fn cleans_a_name_for_the_ranges_and_families() {
        assert_eq!(clean_name("google/gemini-3.1-pro-preview"), "gemini-3.1-pro");
        assert_eq!(clean_name("claude-sonnet-4-5-20250929"), "claude-sonnet-4-5");
        assert_eq!(clean_name("gpt-6-sol-2026-10-01"), "gpt-6-sol");
        assert_eq!(clean_name("gemini-3-flash-preview-latest"), "gemini-3-flash");
        assert_eq!(clean_name("deepseek/deepseek-r1:free"), "deepseek-r1");
    }

    #[test]
    fn compares_versions_part_by_part() {
        assert!(at_least("5.10", "5.4"));
        assert!(!at_least("5.3", "5.4"));
        assert!(at_least("4-6", "4.6"));
        assert!(at_least("6", "5.4"));
        assert!(at_least("5", "5"));
    }

    #[test]
    fn tells_a_cloud_endpoint_from_a_local_one() {
        assert!(is_cloud_endpoint(ProviderKind::Anthropic, None));
        assert!(is_cloud_endpoint(ProviderKind::OpenRouter, None));
        assert!(!is_cloud_endpoint(ProviderKind::Ollama, Some("https://ollama.example.com")));
        assert!(!is_cloud_endpoint(ProviderKind::LmStudio, None));
        assert!(is_cloud_endpoint(ProviderKind::OpenAICompatible, Some("https://api.deepseek.com/v1")));
        assert!(is_cloud_endpoint(ProviderKind::OpenAICompatible, Some("http://172.32.0.1:8000/v1")));
        for url in [
            Some("http://localhost:8000/v1"),
            Some("http://127.0.0.1:8000"),
            Some("http://10.0.0.2/v1"),
            Some("http://172.20.1.1/v1"),
            Some("http://192.168.1.5:8000"),
            Some("http://gpu-box:8000/v1"),
            Some("http://studio.local:1234/v1"),
            Some("http://[::1]:8000"),
            Some(""),
            None,
        ] {
            assert!(!is_cloud_endpoint(ProviderKind::OpenAICompatible, url), "{:?}", url);
        }
    }

    #[test]
    fn documented_model_windows_and_vision() {
        for (kind, name, context_window, vision) in FACTS {
            let base_url = if *kind == ProviderKind::OpenAICompatible { Some(CLOUD_URL) } else { None };
            let profile = resolve_profile(&ProfileInput { kind: *kind, model_name: name, base_url, ..Default::default() });
            assert_eq!(profile.context_window, *context_window, "window of {}", name);
            assert_eq!(profile.max_output, OUTPUT_LIMIT, "output of {}", name);
            assert_eq!(profile.vision, *vision, "vision of {}", name);
        }
    }

    #[test]
    fn gives_a_family_row_vision() {
        for (kind, name) in [
            (ProviderKind::Anthropic, "claude-mystery-9"),
            (ProviderKind::Gemini, "gemini-9-ultra"),
            (ProviderKind::OpenAICompatible, "kimi-k4"),
        ] {
            let profile = resolve_profile(&ProfileInput { kind, model_name: name, base_url: Some(CLOUD_URL), ..Default::default() });
            assert!(profile.vision, "vision of {}", name);
        }
    }

    #[test]
    fn send_rule_sends_nothing_for_no_effort_or_unknown_at_none() {
        for e in REASONING_EFFORTS {
            assert_eq!(send_rule(Some(ReasoningSupport::None), e, None), Option::None);
        }
        assert_eq!(send_rule(Option::None, ReasoningEffort::None, None), Option::None);
        assert_eq!(send_rule(Option::None, ReasoningEffort::Low, None), Some(WireEffort::Low));
    }

    #[test]
    fn send_rule_raises_an_always_models_none_to_low_and_applies_the_map_last() {
        assert_eq!(send_rule(Some(ReasoningSupport::Always), ReasoningEffort::None, None), Some(WireEffort::Low));
        static SYNTHETIC_WIRE: &[(ReasoningEffort, WireEffort)] = &[(ReasoningEffort::Low, WireEffort::Minimal)];
        let cap = Some(ReasoningSupport::Always);
        assert_eq!(send_rule(cap, ReasoningEffort::None, Some(SYNTHETIC_WIRE)), Some(WireEffort::Minimal));
        assert_eq!(send_rule(cap, ReasoningEffort::Low, Some(SYNTHETIC_WIRE)), Some(WireEffort::Minimal));
        assert_eq!(send_rule(cap, ReasoningEffort::High, Some(SYNTHETIC_WIRE)), Some(WireEffort::High));
        assert_eq!(send_rule(Some(ReasoningSupport::Optional), ReasoningEffort::None, None), Some(WireEffort::None));
    }

    #[test]
    fn send_rule_applies_every_row_that_has_a_map() {
        for r in rows().iter().filter(|r| r.wire.is_some()) {
            for e in REASONING_EFFORTS {
                let level = if r.reasoning == Some(ReasoningSupport::Always) && e == ReasoningEffort::None {
                    ReasoningEffort::Low
                } else {
                    e
                };
                let want = r
                    .wire
                    .and_then(|w| w.iter().find(|(le, _)| *le == level).map(|(_, v)| *v))
                    .unwrap_or(match level {
                        ReasoningEffort::None => WireEffort::None,
                        ReasoningEffort::Low => WireEffort::Low,
                        ReasoningEffort::Medium => WireEffort::Medium,
                        ReasoningEffort::High => WireEffort::High,
                    });
                assert_eq!(send_rule(r.reasoning, e, r.wire), Some(want), "{} {:?}", r.id, e);
            }
        }
    }

    #[test]
    fn profile_takes_each_fact_from_the_first_source_that_states_it() {
        let at = "";
        let p = resolve_profile(&ProfileInput {
            kind: ProviderKind::Ollama,
            model_name: "qwen3:8b",
            tested: Some(crate::llm_profile::LearntFacts { reasons: Some(false), at, ..Default::default() }),
            ..Default::default()
        });
        assert_eq!(p.reasoning, Some(ReasoningSupport::None));
        let p = resolve_profile(&ProfileInput {
            kind: ProviderKind::Ollama,
            model_name: "mystery",
            from_api: Some(crate::llm_profile::LearntFacts { reasons: Some(true), accepts_none: Some(false), at, ..Default::default() }),
            tested: Some(crate::llm_profile::LearntFacts { accepts_none: Some(true), at, ..Default::default() }),
            ..Default::default()
        });
        assert_eq!(p.reasoning, Some(ReasoningSupport::Optional));
        // A bare "reasons" leaves None to the row: Gemini 2.5 Flash stays optional.
        let p = resolve_profile(&ProfileInput {
            kind: ProviderKind::Gemini,
            model_name: "gemini-2.5-flash",
            from_api: Some(crate::llm_profile::LearntFacts { reasons: Some(true), at, ..Default::default() }),
            ..Default::default()
        });
        assert_eq!(p.reasoning, Some(ReasoningSupport::Optional));
        // "Reasons" with None unknown is always; a family row states "reasons" only.
        let p = resolve_profile(&ProfileInput {
            kind: ProviderKind::Ollama,
            model_name: "mystery",
            from_api: Some(crate::llm_profile::LearntFacts { reasons: Some(true), at, ..Default::default() }),
            ..Default::default()
        });
        assert_eq!(p.reasoning, Some(ReasoningSupport::Always));
        let p = resolve_profile(&ProfileInput {
            kind: ProviderKind::Anthropic,
            model_name: "claude-mystery-9",
            from_api: Some(crate::llm_profile::LearntFacts { accepts_none: Some(true), at, ..Default::default() }),
            ..Default::default()
        });
        assert_eq!(p.reasoning, Some(ReasoningSupport::Optional));
        // Window, output and vision: overrides, then tested, then fromApi, then the row.
        let p = resolve_profile(&ProfileInput {
            kind: ProviderKind::Anthropic,
            model_name: "claude-mystery-9",
            from_api: Some(crate::llm_profile::LearntFacts {
                context_window: Some(500_000),
                max_output: Some(32_000),
                vision: Some(true),
                at,
                ..Default::default()
            }),
            tested: Some(crate::llm_profile::LearntFacts { vision: Some(false), at, ..Default::default() }),
            overrides: Some(crate::llm_profile::Overrides { max_output: Some(8000), ..Default::default() }),
            ..Default::default()
        });
        assert_eq!(p.context_window, 500_000);
        assert_eq!(p.max_output, 8000);
        assert!(!p.vision);
    }

    #[test]
    fn profile_gives_defaults_by_endpoint_and_the_count_factor_by_kind() {
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::LmStudio, model_name: "x", ..Default::default() });
        assert_eq!(p.context_window, 16_384);
        assert!(!p.vision);
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::OpenRouter, model_name: "x", ..Default::default() });
        assert_eq!(p.context_window, 128_000);
        assert!(p.vision);
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::OpenAICompatible, model_name: "x", base_url: Some(LOCAL_URL), ..Default::default() });
        assert_eq!(p.context_window, 16_384);
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::OpenAICompatible, model_name: "x", base_url: Some(CLOUD_URL), ..Default::default() });
        assert_eq!(p.context_window, 128_000);
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::Anthropic, model_name: "claude-mystery", ..Default::default() });
        assert_eq!(p.count_factor, Some(1.3));
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::Anthropic, model_name: "not-claude", ..Default::default() });
        assert_eq!(p.count_factor, Some(1.3));
    }

    #[test]
    fn makes_a_pair() {
        assert_eq!(make_pair("m", ReasoningEffort::Low, Some(ReasoningSupport::Optional)), ("m", ReasoningEffort::Low));
        assert_eq!(make_pair("m", ReasoningEffort::High, Some(ReasoningSupport::Always)), ("m", ReasoningEffort::High));
        assert_eq!(make_pair("m", ReasoningEffort::Low, Some(ReasoningSupport::None)), ("m", ReasoningEffort::None));
        assert_eq!(make_pair("m", ReasoningEffort::Low, Option::None), ("m", ReasoningEffort::None));
    }

    #[test]
    fn bedrock_ids_find_their_row() {
        for (id, row) in EXPECTED_BEDROCK {
            assert_eq!(find_row(ProviderKind::Bedrock, id, None, None).map(|r| r.id), *row, "bedrock {}", id);
        }
    }

    #[test]
    fn bedrock_expected_covers_every_id_of_the_recording() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/llm/__tests__/payloads/bedrock-ap-southeast-1-2026-11-10.json");
        let recorded: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let mut ids = std::collections::HashSet::new();
        for m in recorded["foundationModels"]["modelSummaries"].as_array().unwrap() {
            let input = m["inputModalities"].as_array().unwrap();
            let output = m["outputModalities"].as_array().unwrap();
            let text = |v: &serde_json::Value| v.as_str() == Some("TEXT");
            if input.iter().any(text) && output.iter().any(text) {
                ids.insert(m["modelId"].as_str().unwrap().to_string());
            }
        }
        for p in recorded["inferenceProfiles"]["inferenceProfileSummaries"].as_array().unwrap() {
            ids.insert(p["inferenceProfileId"].as_str().unwrap().to_string());
        }
        let expected: std::collections::HashSet<String> =
            EXPECTED_BEDROCK.iter().map(|(id, _)| id.to_string()).collect();
        assert_eq!(expected, ids);
    }

    #[test]
    fn bedrock_name_reads_an_id_as_its_vendor_names_the_model() {
        assert_eq!(bedrock_name("global.anthropic.claude-sonnet-4-6"), "claude-sonnet-4-6");
        assert_eq!(bedrock_name("apac.amazon.nova-micro-v1:0"), "nova-micro");
        assert_eq!(bedrock_name("anthropic.claude-3-sonnet-20240229-v1:0:200k"), "claude-3-sonnet-20240229");
        assert_eq!(bedrock_name("anthropic.claude-opus-4-6-v1"), "claude-opus-4-6");
        // A leading part with a digit is the model's: its dot stays.
        assert_eq!(bedrock_name("openai.gpt-5.4"), "gpt-5.4");
        assert_eq!(bedrock_name("global.openai.gpt-5.4"), "gpt-5.4");
    }

    #[test]
    fn bedrock_takes_no_family_row() {
        for id in ["openai.gpt-oss-120b-1:0", "qwen.qwen3-coder-480b-a35b-v1:0", "deepseek.r2-v1:0"] {
            assert_eq!(find_row(ProviderKind::Bedrock, id, None, None).map(|r| r.id), Option::None);
            let p = resolve_profile(&ProfileInput { kind: ProviderKind::Bedrock, model_name: id, ..Default::default() });
            assert_eq!(p.context_window, CLOUD_DEFAULT.context_window);
            assert!(p.vision);
        }
        // On another kind the same names keep their rows, and an id with Bedrock's shape is not read as one.
        assert_eq!(find_row(ProviderKind::OpenRouter, "qwen/qwen3-coder", None, None).map(|r| r.id), Some("qwen-family"));
        assert_eq!(find_row(ProviderKind::Anthropic, "anthropic.claude-sonnet-4-6", None, None).map(|r| r.id), Option::None);
    }

    #[test]
    fn bedrock_gives_a_claude_profile_its_window() {
        let a = resolve_profile(&ProfileInput { kind: ProviderKind::Bedrock, model_name: "global.anthropic.claude-sonnet-4-6", ..Default::default() });
        let b = resolve_profile(&ProfileInput { kind: ProviderKind::Anthropic, model_name: "claude-sonnet-4-6", ..Default::default() });
        assert_eq!(a.context_window, b.context_window);
        let p = resolve_profile(&ProfileInput { kind: ProviderKind::Bedrock, model_name: "global.moonshotai.kimi-k3", ..Default::default() });
        assert_eq!(p.context_window, 1_000_000);
    }
}
