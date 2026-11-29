//! Reusable skills: port of src/raya/skills.ts.
//!
//! A skill is a task saved once ("log in to X", "fill my timesheet") and replayed by name. Skills are plain JSON
//! so they can live in extension storage, and the confirm-before-acting rule is part of the format: every skill
//! carries the actions that always ask first.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Where skills live in extension storage (single key holding a JSON array).
pub const SKILL_STORAGE_KEY: &str = "raya.skills";

/// Action kinds that can ask for the user's confirmation, matching Raya's standing safety gate.
pub const CONFIRMABLE_ACTIONS: [&str; 4] = ["pay", "send", "delete", "submit"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    /// Kebab-case id the skill is replayed by, such as "fill-my-timesheet".
    pub name: String,
    pub title: String,
    /// One line about what the skill does, shown in lists.
    pub description: String,
    /// The instruction the model follows when the skill is replayed.
    pub goal: String,
    /// Host or URL the skill applies to, such as "linkedin.com". Informational for now.
    pub site: Option<String>,
    /// Actions that always ask first while this skill runs. Default: the full standing gate.
    pub confirm: Vec<String>,
    /// When the skill was saved, and last edited (ISO 8601 strings, carried through unchecked).
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
}

const KNOWN_KEYS: [&str; 8] =
    ["name", "title", "description", "goal", "site", "confirm", "createdAt", "updatedAt"];

/// name must be kebab-case: lowercase words of a-z0-9 joined by single dashes.
fn is_kebab_case(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.split('-').all(|part| {
            !part.is_empty() && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        })
}

fn text(value: &Value) -> Option<&str> {
    value.as_str()
}

fn validate(json: &Value) -> Result<Skill, Vec<String>> {
    let mut errors: Vec<String> = Vec::new();
    let Some(obj) = json.as_object() else {
        return Err(vec!["skill must be an object".to_string()]);
    };
    for key in obj.keys() {
        if !KNOWN_KEYS.contains(&key.as_str()) {
            errors.push(format!("{key}: unknown field"));
        }
    }
    let name = text(&json["name"]).unwrap_or_default();
    if !is_kebab_case(name) {
        errors.push("name: name must be kebab-case, such as \"fill-my-timesheet\"".to_string());
    }
    let title = text(&json["title"]).unwrap_or_default();
    if title.is_empty() || title.len() > 100 {
        errors.push("title: required, at most 100 characters".to_string());
    }
    let description = text(&json["description"]).unwrap_or_default();
    if description.len() > 500 {
        errors.push("description: at most 500 characters".to_string());
    }
    let goal = text(&json["goal"]).unwrap_or_default();
    if goal.is_empty() || goal.len() > 4_000 {
        errors.push("goal: required, at most 4000 characters".to_string());
    }
    let site = text(&json["site"]).map(str::to_string);
    if site.as_deref().is_some_and(|s| s.len() > 200) {
        errors.push("site: at most 200 characters".to_string());
    }
    let confirm = match &json["confirm"] {
        Value::Array(items) => {
            let mut list = Vec::new();
            for item in items {
                match item.as_str() {
                    Some(action) if CONFIRMABLE_ACTIONS.contains(&action) => list.push(action.to_string()),
                    _ => errors.push(format!("confirm: unknown action {item}")),
                }
            }
            list
        }
        Value::Null => CONFIRMABLE_ACTIONS.map(str::to_string).to_vec(),
        _ => {
            errors.push("confirm: must be a list of actions".to_string());
            Vec::new()
        }
    };
    if !errors.is_empty() {
        return Err(errors);
    }
    Ok(Skill {
        name: name.to_string(),
        title: title.to_string(),
        description: description.to_string(),
        goal: goal.to_string(),
        site,
        confirm,
        created_at: text(&json["createdAt"]).map(str::to_string),
        updated_at: text(&json["updatedAt"]).map(str::to_string),
    })
}

/// Validates one skill, applying defaults. Bad input yields readable errors, never a panic.
pub fn parse_skill(json: &Value) -> Result<Skill, Vec<String>> {
    validate(json)
}

#[derive(Debug, Default)]
pub struct SkillsFile {
    /// The skills that parsed, in order.
    pub skills: Vec<Skill>,
    /// One readable line per problem: which item and why, plus duplicate names.
    pub errors: Vec<String>,
}

/// Validates a stored list of skills (the SKILL_STORAGE_KEY shape). Valid items survive invalid neighbours, and a
/// name used twice is an error on the later copies.
pub fn parse_skills(json: &Value) -> SkillsFile {
    let Value::Array(items) = json else {
        return SkillsFile {
            skills: Vec::new(),
            errors: if json.is_null() { Vec::new() } else { vec!["stored skills are not a list".to_string()] },
        };
    };
    let mut file = SkillsFile::default();
    let mut seen: Vec<String> = Vec::new();
    for (index, item) in items.iter().enumerate() {
        match parse_skill(item) {
            Err(errors) => file.errors.extend(errors.into_iter().map(|e| format!("skill {}: {e}", index + 1))),
            Ok(skill) => {
                if seen.contains(&skill.name) {
                    file.errors
                        .push(format!("skill {}: name \"{}\" is already used", index + 1, skill.name));
                } else {
                    seen.push(skill.name.clone());
                    file.skills.push(skill);
                }
            }
        }
    }
    file
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn timesheet() -> Value {
        json!({
            "name": "fill-my-timesheet",
            "title": "Fill my timesheet",
            "goal": "Open the timesheet, copy this week's entries from my calendar, fill each day, and stop before submitting.",
        })
    }

    #[test]
    fn accepts_a_minimal_skill_and_applies_the_defaults() {
        let skill = parse_skill(&timesheet()).unwrap();
        assert_eq!(skill.description, "");
        // The standing safety gate is the default: pay, send, delete and submit always ask first.
        assert_eq!(skill.confirm, vec!["pay", "send", "delete", "submit"]);
    }

    #[test]
    fn keeps_an_explicit_confirm_list_and_optional_fields() {
        let skill = parse_skill(&json!({
            "name": "fill-my-timesheet",
            "title": "Fill my timesheet",
            "goal": "x",
            "description": "Weekly timesheet",
            "site": "timesheets.example.com",
            "confirm": ["submit"],
            "createdAt": "2026-11-29T11:30:00Z",
        }))
        .unwrap();
        assert_eq!(skill.confirm, vec!["submit"]);
        assert_eq!(skill.site.as_deref(), Some("timesheets.example.com"));
    }

    #[test]
    fn rejects_bad_names() {
        for name in ["fill my timesheet", "Fill-My-Timesheet", "timesheet-", ""] {
            let mut skill = timesheet();
            skill["name"] = json!(name);
            let errors = parse_skill(&skill).unwrap_err();
            assert!(errors[0].contains("name"), "{name}: {errors:?}");
        }
    }

    #[test]
    fn rejects_a_missing_goal_and_unknown_keys() {
        assert!(parse_skill(&json!({"name": "x", "title": "X"})).is_err());
        let mut skill = timesheet();
        skill["runAtMidnight"] = json!(true);
        assert!(parse_skill(&skill).is_err());
    }

    #[test]
    fn keeps_valid_skills_when_neighbours_are_invalid_with_readable_errors() {
        let file = parse_skills(&json!([
            timesheet(),
            {"name": "bad name", "title": "Bad", "goal": "x"},
            {"name": "no-goal", "title": "No goal"},
        ]));
        assert_eq!(file.skills.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["fill-my-timesheet"]);
        assert_eq!(file.errors.len(), 2);
        assert!(file.errors[0].starts_with("skill 2: "), "{}", file.errors[0]);
        assert!(file.errors[1].starts_with("skill 3: "), "{}", file.errors[1]);
    }

    #[test]
    fn rejects_a_name_used_twice_keeping_the_first_copy() {
        let mut again = timesheet();
        again["title"] = json!("Same name again");
        let file = parse_skills(&json!([timesheet(), again]));
        assert_eq!(file.skills.len(), 1);
        assert_eq!(file.skills[0].title, "Fill my timesheet");
        assert_eq!(file.errors, ["skill 2: name \"fill-my-timesheet\" is already used"]);
    }

    #[test]
    fn treats_empty_or_missing_storage_as_no_skills_and_garbage_as_an_error() {
        assert_eq!(parse_skills(&Value::Null).errors.len(), 0);
        assert_eq!(parse_skills(&json!([])).errors.len(), 0);
        assert_eq!(parse_skills(&json!("oops")).errors, ["stored skills are not a list"]);
    }

    #[test]
    fn storage_key_is_stable() {
        assert_eq!(SKILL_STORAGE_KEY, "raya.skills");
    }
}
