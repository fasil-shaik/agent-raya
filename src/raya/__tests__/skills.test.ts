import { describe, expect, it } from 'vitest';
import { parseSkill, parseSkills, SKILL_STORAGE_KEY } from '../skills';

const timesheet = {
  name: 'fill-my-timesheet',
  title: 'Fill my timesheet',
  goal: "Open the timesheet, copy this week's entries from my calendar, fill each day, and stop before submitting.",
};

describe('parseSkill', () => {
  it('accepts a minimal skill and applies the defaults', () => {
    const parsed = parseSkill(timesheet);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skill.description).toBe('');
    // The standing safety gate is the default: pay, send, delete and submit always ask first.
    expect(parsed.skill.confirm).toEqual(['pay', 'send', 'delete', 'submit']);
  });

  it('keeps an explicit confirm list and optional fields', () => {
    const parsed = parseSkill({
      ...timesheet,
      description: 'Weekly timesheet',
      site: 'timesheets.example.com',
      confirm: ['submit'],
      createdAt: '2026-11-29T11:30:00Z',
    });
    expect(parsed).toMatchObject({ ok: true, skill: { confirm: ['submit'], site: 'timesheets.example.com' } });
  });

  it.each([
    ['spaces', 'fill my timesheet'],
    ['capitals', 'Fill-My-Timesheet'],
    ['a trailing dash', 'timesheet-'],
    ['an empty name', ''],
  ])('rejects %s in the name', (_label, name) => {
    const parsed = parseSkill({ ...timesheet, name });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors[0]).toContain('name');
  });

  it('rejects a missing goal and unknown keys', () => {
    expect(parseSkill({ name: 'x', title: 'X' }).ok).toBe(false);
    const extra = parseSkill({ ...timesheet, runAtMidnight: true });
    expect(extra.ok).toBe(false);
  });
});

describe('parseSkills', () => {
  it('keeps valid skills when neighbours are invalid, with readable errors', () => {
    const { skills, errors } = parseSkills([
      timesheet,
      { name: 'bad name', title: 'Bad', goal: 'x' },
      { name: 'no-goal', title: 'No goal' },
    ]);
    expect(skills.map(s => s.name)).toEqual(['fill-my-timesheet']);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/^skill 2: /);
    expect(errors[1]).toMatch(/^skill 3: /);
  });

  it('rejects a name used twice, keeping the first copy', () => {
    const { skills, errors } = parseSkills([timesheet, { ...timesheet, title: 'Same name again' }]);
    expect(skills).toHaveLength(1);
    expect(skills[0].title).toBe('Fill my timesheet');
    expect(errors).toEqual(['skill 2: name "fill-my-timesheet" is already used']);
  });

  it('treats empty or missing storage as no skills, and garbage as an error', () => {
    expect(parseSkills(undefined)).toEqual({ skills: [], errors: [] });
    expect(parseSkills([])).toEqual({ skills: [], errors: [] });
    expect(parseSkills('oops')).toEqual({ skills: [], errors: ['stored skills are not a list'] });
  });
});

describe('storage key', () => {
  it('is stable, so stored skills keep loading across versions', () => {
    expect(SKILL_STORAGE_KEY).toBe('raya.skills');
  });
});
