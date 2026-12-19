// Real-time eyes: a still screen costs nothing, a change costs one frame, and the limits hold.
import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS, FRAME_TOKENS, changeLine, considerChange, startWatching, stopMessage, stopWatching } from '../watch';

describe('watching the screen', () => {
  it('sends nothing while the screen is still', () => {
    let state = startWatching();
    let sent = 0;
    for (let t = 0; t < 60_000; t += 500) {
      const d = considerChange(state, false, t);
      expect(d.send).toBe(false);
      if (d.send) sent++;
    }
    expect(sent).toBe(0);
    expect(state).toMatchObject({ frames: 0, tokens: 0 });
  });

  it('sends one frame per change, and respects the minimum interval', () => {
    let state = startWatching();
    const first = considerChange(state, true, 10_000);
    expect(first.send).toBe(true);
    if (!first.send) return;
    state = first.state;
    expect(state).toMatchObject({ frames: 1, tokens: FRAME_TOKENS, lastSentAt: 10_000 });
    // A change one second later is held back by the interval.
    const soon = considerChange(state, true, 11_000);
    expect(soon).toEqual({ send: false, reason: 'too-soon' });
    // After the interval it goes.
    const later = considerChange(state, true, 14_000);
    expect(later.send).toBe(true);
    if (later.send) expect(later.state.frames).toBe(2);
  });

  it('stops at the token budget and stays stopped until the user says carry on', () => {
    let state = startWatching();
    let t = 0;
    const sent: number[] = [];
    for (let i = 0; i < 30; i++) {
      t += 5_000;
      const d = considerChange(state, true, t, { ...DEFAULT_LIMITS, tokenBudget: 3 * FRAME_TOKENS });
      if (d.send) {
        state = d.state;
        sent.push(i);
      } else {
        expect(d.reason).toBe('budget');
        break;
      }
    }
    expect(sent).toHaveLength(3);
    expect(state.tokens).toBe(3 * FRAME_TOKENS);
    // Stopped means stopped, even for a fresh change much later.
    const after = considerChange(stopWatching(state, 'budget'), true, t + 60_000);
    expect(after).toEqual({ send: false, reason: 'budget' });
    expect(stopMessage('budget', state)).toContain('3 frames');
    expect(stopMessage('frames', state)).toContain('keep watching');
  });

  it('stops at the frame count', () => {
    let state = startWatching();
    let t = 0;
    let sent = 0;
    for (let i = 0; i < 10; i++) {
      t += 4_000;
      const d = considerChange(state, true, t, { ...DEFAULT_LIMITS, maxFrames: 2 });
      if (d.send) {
        state = d.state;
        sent++;
      } else expect(d.reason).toBe('frames');
    }
    expect(sent).toBe(2);
  });

  it('tells the model what changed, in screen pixels', () => {
    const frame = { width: 1440, height: 900, region: { x: 300, y: 200, width: 700, height: 400 } };
    expect(changeLine(null, frame)).toContain('First frame');
    expect(changeLine({ ...frame, region: { x: 0, y: 0, width: 1440, height: 900 } }, frame)).toContain('x 300, y 200, 700x400');
  });
});
