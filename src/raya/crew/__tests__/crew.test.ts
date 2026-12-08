import { describe, expect, it } from 'vitest';
import { type CrewMemory, emptyMemory, looksSecret, overLimit, putFact, recordFailure, sliceFor, STEP_LIMIT } from '../memory';
import { lookout } from '../lookout';
import { needsConfirm, parsePlan, ROLE_TOOLS } from '../roles';

describe('session memory', () => {
  it('refuses secrets', () => {
    expect(looksSecret('my password is hunter2')).toBe(true);
    expect(looksSecret('AIzaSyA1234567890123456789012345')).toBe(true);
    expect(() => putFact(emptyMemory('g'), 'k', 'Bearer abc')).toThrow();
    expect(putFact(emptyMemory('g'), 'price', '$34').facts.price).toBe('$34');
  });
  it('gives each role only its slice', () => {
    const m = { ...emptyMemory('g'), plan: [{ id: 1, role: 'scout' as const, step: 'a', status: 'todo' as const, tries: 0 }, { id: 2, role: 'scribe' as const, step: 'b', status: 'todo' as const, tries: 0 }] };
    expect(sliceFor(m, 'scribe').steps.map(s => s.id)).toEqual([2]);
  });
  it('retries twice, then escalates; limit is 15', () => {
    let m: CrewMemory = { ...emptyMemory('g'), plan: [{ id: 1, role: 'navigator', step: 'a', status: 'todo', tries: 0 }] };
    const r1 = recordFailure(m, 1, 'x'); m = r1.memory; expect(r1.escalate).toBe(false);
    const r2 = recordFailure(m, 1, 'x'); m = r2.memory; expect(r2.escalate).toBe(false);
    expect(recordFailure(m, 1, 'x').escalate).toBe(true);
    expect(overLimit({ ...m, stepCount: STEP_LIMIT })).toBe(true);
  });
});

describe('lookout', () => {
  it('decides by code', () => {
    expect(lookout({ urlIncludes: '/cart' }, { url: 'http://x/cart', text: '' }).verdict).toBe('pass');
    expect(lookout({ urlIncludes: '/cart' }, { url: 'http://x/shop', text: '' }).verdict).toBe('fail');
    expect(lookout({ textPresent: 'thanks' }, { url: '', text: 'Thanks!' }).verdict).toBe('pass');
    expect(lookout({}, { url: '', text: '' }).verdict).toBe('unsure');
    expect(lookout({ elementExists: true }, { url: '', text: '' }).verdict).toBe('unsure');
  });
});

describe('roles', () => {
  it('captain has no browser tools; confirm words are caught', () => {
    expect(ROLE_TOOLS.captain).toEqual([]);
    expect(needsConfirm('delete the draft')).toBe(true);
    expect(needsConfirm('read the price')).toBe(false);
  });
  it('parses a good plan and rejects bad ones', () => {
    expect(parsePlan('{"plan":[{"id":1,"role":"scout","step":"read price"}]}')?.plan).toHaveLength(1);
    expect(parsePlan('nope')).toBeNull();
    expect(parsePlan('{"plan":[{"id":1,"role":"boss","step":"x"}]}')).toBeNull();
  });
});
