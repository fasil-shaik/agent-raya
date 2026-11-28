import { describe, expect, it } from 'vitest';
import { TokenLog } from '../token-log';

describe('TokenLog', () => {
  it('numbers steps in order and totals the savings', () => {
    const log = new TokenLog();
    // Two full-outline steps (nothing saved), then a diff step.
    expect(log.record({ sent: 400, full: 400, saved: 0, savedPct: 0 }).step).toBe(1);
    expect(log.record({ sent: 400, full: 400, saved: 0, savedPct: 0 }).step).toBe(2);
    expect(log.record({ sent: 50, full: 400, saved: 350, savedPct: 88 }).step).toBe(3);
    expect(log.totals()).toEqual({ steps: 3, sent: 850, full: 1200, saved: 350, savedPct: 29 });
  });

  it('is empty for nothing recorded', () => {
    expect(new TokenLog().totals()).toEqual({ steps: 0, sent: 0, full: 0, saved: 0, savedPct: 0 });
  });

  it('round-trips through JSON for storage', () => {
    const log = new TokenLog();
    log.record({ sent: 400, full: 400, saved: 0, savedPct: 0 });
    log.record({ sent: 50, full: 400, saved: 350, savedPct: 88 });
    const restored = TokenLog.fromJSON(JSON.parse(JSON.stringify(log)));
    expect(restored.toJSON()).toEqual(log.toJSON());
    expect(restored.totals()).toEqual(log.totals());
    // Recording continues where the restored log left off.
    expect(restored.record({ sent: 10, full: 10, saved: 0, savedPct: 0 }).step).toBe(3);
  });

  it('sanitizes garbage instead of throwing', () => {
    const log = TokenLog.fromJSON(['not a record', { sent: 'x' }, null, { sent: 60, full: 40 }]);
    expect(log.size).toBe(4);
    // full is raised to at least sent, so saved is never negative.
    expect(log.toJSON()[3]).toMatchObject({ sent: 60, full: 60, saved: 0 });
  });

  it('treats a non-array stored value as an empty log', () => {
    expect(TokenLog.fromJSON({ nope: true }).size).toBe(0);
    expect(TokenLog.fromJSON(undefined).size).toBe(0);
  });

  it('caps the detail list and drops the oldest steps', () => {
    const log = new TokenLog();
    for (let i = 0; i < 1_001; i++) log.record({ sent: 1, full: 2, saved: 1, savedPct: 50 });
    expect(log.size).toBe(1_000);
    expect(log.totals().steps).toBe(1_000);
  });
});
