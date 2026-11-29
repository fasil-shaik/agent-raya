// Agent Raya, milestone 3 (reusable skills).
//
// A skill is a task saved once ("log in to X", "fill my timesheet") and replayed by name. This module defines the
// storage shape and validation; saving skills from a run and replaying them in a conversation come later. Skills
// are plain JSON so they can live in chrome.storage, and the confirm-before-acting rule is part of the format:
// every skill carries the actions that always ask first.
import { z } from 'zod';

/** Where skills will live in chrome.storage (single key holding a JSON array). */
export const SKILL_STORAGE_KEY = 'raya.skills';

/** Action kinds that can ask for the user's confirmation, matching Raya's standing safety gate. */
export const CONFIRMABLE_ACTIONS = ['pay', 'send', 'delete', 'submit'] as const;

export const SkillSchema = z.strictObject({
  /** Kebab-case id the skill is replayed by, such as "fill-my-timesheet". */
  name: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'name must be kebab-case, such as "fill-my-timesheet"')
    .max(64),
  title: z.string().min(1).max(100),
  /** One line about what the skill does, shown in lists. */
  description: z.string().max(500).default(''),
  /** The instruction the model follows when the skill is replayed. */
  goal: z.string().min(1).max(4_000),
  /** Host or URL the skill applies to, such as "linkedin.com". Informational for now. */
  site: z.string().max(200).optional(),
  /** Actions that always ask first while this skill runs. Default: the full standing gate. */
  confirm: z.array(z.enum(CONFIRMABLE_ACTIONS)).default([...CONFIRMABLE_ACTIONS]),
  /** When the skill was saved, and last edited (ISO 8601). */
  createdAt: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime().optional(),
});

export type Skill = z.infer<typeof SkillSchema>;

export type ParseResult = { ok: true; skill: Skill } | { ok: false; errors: string[] };

const formatIssues = (error: z.ZodError): string[] =>
  error.issues.map(issue => {
    const path = issue.path.join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });

/** Validates one skill, applying defaults. Bad input yields readable errors, never a throw. */
export function parseSkill(json: unknown): ParseResult {
  const result = SkillSchema.safeParse(json);
  return result.success ? { ok: true, skill: result.data } : { ok: false, errors: formatIssues(result.error) };
}

export interface SkillsFile {
  /** The skills that parsed, in order. */
  skills: Skill[];
  /** One readable line per problem: which item and why, plus duplicate names. */
  errors: string[];
}

/**
 * Validates a stored list of skills (the SKILL_STORAGE_KEY shape). Valid items survive invalid neighbours, and a
 * name used twice is an error on the later copies.
 */
export function parseSkills(json: unknown): SkillsFile {
  if (!Array.isArray(json)) return { skills: [], errors: json == null ? [] : ['stored skills are not a list'] };
  const skills: Skill[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  json.forEach((item, index) => {
    const parsed = parseSkill(item);
    if (!parsed.ok) {
      errors.push(...parsed.errors.map(message => `skill ${index + 1}: ${message}`));
      return;
    }
    if (seen.has(parsed.skill.name)) {
      errors.push(`skill ${index + 1}: name "${parsed.skill.name}" is already used`);
      return;
    }
    seen.add(parsed.skill.name);
    skills.push(parsed.skill);
  });
  return { skills, errors };
}
