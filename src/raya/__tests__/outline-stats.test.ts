import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyDiff, buildObservation, diffLines, RefRegistry, renderDiff, type Capture } from '@src/browser-control';
import { diffSavings, estimateTokens, textStats, tokenSavings } from '../outline-stats';

const fixtureOutline = (name: string): string => {
  const capture = JSON.parse(
    readFileSync(`${__dirname}/../../browser-control/core/__tests__/payloads/${name}.capture.json`, 'utf8'),
  ) as Capture;
  return buildObservation(capture, new RefRegistry('e'), { mode: 'all', budget: 30_000 }).body;
};

describe('estimateTokens', () => {
  it('estimates about 4 characters per token, rounding up', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });
});

describe('textStats', () => {
  it('counts lines, characters and estimated tokens', () => {
    expect(textStats('one\ntwo')).toEqual({ lines: 2, chars: 7, estimatedTokens: 2 });
    expect(textStats('')).toEqual({ lines: 0, chars: 0, estimatedTokens: 0 });
  });
});

describe('tokenSavings', () => {
  it('reports sent, full and the saving as a whole percent', () => {
    expect(tokenSavings('a'.repeat(400), 'a'.repeat(40))).toEqual({ sent: 10, full: 100, saved: 90, savedPct: 90 });
  });

  it('is zero percent for an empty outline', () => {
    expect(tokenSavings('', '')).toEqual({ sent: 0, full: 0, saved: 0, savedPct: 0 });
  });
});

describe('diffSavings', () => {
  it("shows most of a page's tokens are saved when a step changes little", () => {
    const before = fixtureOutline('form').split('\n');
    // One ordinary step: a checkbox flips and a confirmation dialog opens.
    const after = before.map(line => (line.includes('[e10]') ? line.replace('(checked)', '(unchecked)') : line));
    after.splice(
      after.findIndex(line => line.includes('[e20]')) + 1,
      0,
      '    dialog "Save changes?"',
      '      [e23] button "Cancel"',
      '      [e24] button "Save"',
    );

    const ops = diffLines(before, after)!;
    expect(applyDiff(before, ops)).toEqual(after);

    const { text } = renderDiff(ops, 1);
    const savings = diffSavings(after.join('\n'), text);
    expect(savings.savedTokens).toBeGreaterThan(0);
    expect(savings.savedFraction).toBeGreaterThan(0.8);
    expect(savings.changes.lines).toBeLessThan(savings.full.lines / 4);
  });

  it('is zero for an empty outline', () => {
    const savings = diffSavings('', '');
    expect(savings.savedTokens).toBe(0);
    expect(savings.savedFraction).toBe(0);
  });
});
