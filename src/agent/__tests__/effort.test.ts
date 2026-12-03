import { describe, expect, it } from 'vitest';
import { effortForTurn } from '../effort';
const tool = (value: string, error = false) => [
  { role: 'user', content: [] },
  { role: 'tool', content: [{ type: 'tool-result', output: { type: error ? 'error-text' : 'text', value } }] },
];
describe('effortForTurn', () => {
  it('keeps the chosen effort on the first turn', () => {
    expect(effortForTurn('medium', [{ role: 'user', content: [] }])).toBe('medium');
  });
  it('drops to low after a clean result', () => {
    expect(effortForTurn('medium', tool('click · [a1] ok · effect: changed'))).toBe('low');
    expect(effortForTurn('high', tool('snapshot ok'))).toBe('low');
  });
  it('keeps the chosen effort after an error or a no-effect result', () => {
    expect(effortForTurn('medium', tool('boom', true))).toBe('medium');
    expect(effortForTurn('medium', tool('click · effect: none'))).toBe('medium');
  });
  it('never raises a lower choice', () => {
    expect(effortForTurn('none', tool('ok'))).toBe('none');
    expect(effortForTurn('low', tool('ok'))).toBe('low');
  });
});
