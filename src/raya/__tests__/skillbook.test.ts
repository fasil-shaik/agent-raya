import { describe, expect, it } from 'vitest';
import { expandSkill, parseSkillCommand, planOf } from '../skillbook';

describe('parseSkillCommand', () => {
  it('parses save, list, forget', () => {
    expect(parseSkillCommand('save skill morning: open gmail, then open github')).toEqual({ kind: 'save', name: 'morning', steps: 'open gmail, then open github' });
    expect(parseSkillCommand('Remember skill Price as open amazon.')).toMatchObject({ kind: 'save', name: 'price' });
    expect(parseSkillCommand('show skills')).toEqual({ kind: 'list' });
    expect(parseSkillCommand('forget skill morning')).toEqual({ kind: 'forget', name: 'morning' });
  });
  it('refuses reserved names and two placeholders', () => {
    expect(parseSkillCommand('save skill back: open gmail')).toMatchObject({ kind: 'refused' });
    expect(parseSkillCommand('save skill x: search {} then {}')).toMatchObject({ kind: 'refused' });
  });
  it('replays only known skills', () => {
    const known = { morning: 'open gmail' };
    expect(parseSkillCommand('run morning', known)).toEqual({ kind: 'run', name: 'morning', arg: '' });
    expect(parseSkillCommand('morning', known)).toEqual({ kind: 'run', name: 'morning', arg: '' });
    expect(parseSkillCommand('run price lamp', { price: 'x {}' })).toEqual({ kind: 'run', name: 'price', arg: 'lamp' });
    expect(parseSkillCommand('run nothing', known)).toBeNull();
    expect(parseSkillCommand('open gmail', known)).toBeNull();
  });
});

describe('expandSkill and planOf', () => {
  it('fills the placeholder or asks for words', () => {
    expect(expandSkill('search for {} on amazon', 'lamp')).toEqual({ ok: true, text: 'search for lamp on amazon' });
    expect(expandSkill('search for {} on amazon', '')).toMatchObject({ ok: false });
  });
  it('counts code steps and leaves the AI part', () => {
    expect(planOf('open gmail, then open github')).toEqual({ code: 2, rest: '' });
    const p = planOf('open amazon and find the cheapest lamp');
    expect(p.code).toBe(1);
    expect(p.rest).toContain('cheapest');
    expect(planOf('find the cheapest lamp').code).toBe(0);
  });
});
