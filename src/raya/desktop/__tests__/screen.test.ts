// Screen watching: the fingerprint, what counts as a changed screen, and the watcher that only sends changed frames.
import { describe, expect, it, vi } from 'vitest';
import { ScreenWatcher, averageHash, hamming, isNewFrame } from '../screen';
import type { Frame } from '../screen';

/** A frame of one flat colour, or two halves when `split` is given. */
function frame(width: number, height: number, grey: number, split?: number): Frame {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = split !== undefined && x >= split ? 240 : grey;
      const i = (y * width + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = v;
      pixels[i + 3] = 255;
    }
  }
  return { width, height, pixels };
}

describe('screen frames', () => {
  it('gives the same fingerprint to the same frame and a different one to a changed frame', () => {
    const a = averageHash(frame(80, 60, 20));
    expect(averageHash(frame(80, 60, 20))).toBe(a);
    expect(a).toHaveLength(16);
    // A flat frame has no cell above its own average, so every bit is set: that is the hash, not a bug.
    expect(a).toBe('ffffffffffffffff');
    const half = averageHash(frame(80, 60, 20, 40));
    expect(half).not.toBe(a);
    expect(hamming(a, half)).toBeGreaterThan(8);
  });

  it('ignores a tiny change and reports a big one', () => {
    const base = averageHash(frame(80, 60, 20, 40));
    expect(isNewFrame(null, base)).toBe(true);
    expect(isNewFrame(base, base)).toBe(false);
    const nearly = base.slice(0, -1) + (base.endsWith('0') ? '1' : '0');
    expect(isNewFrame(base, nearly)).toBe(false);
    expect(isNewFrame(base, averageHash(frame(80, 60, 200)))).toBe(true);
  });

  it('only passes frames that changed, one grab at a time', async () => {
    vi.useFakeTimers();
    let n = 0;
    const grab = vi.fn(async () => (n++ < 2 ? frame(80, 60, 20) : frame(80, 60, 20, 40)));
    const onFrame = vi.fn();
    const watcher = new ScreenWatcher({ grab, onFrame, everyMs: 100 });
    watcher.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(grab).toHaveBeenCalledTimes(1);
    expect(onFrame).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100); // second grab, same screen
    expect(onFrame).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100); // third grab, the screen changed
    expect(onFrame).toHaveBeenCalledTimes(2);
    watcher.stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(grab).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });

  it('stops on its own when a grab fails', async () => {
    vi.useFakeTimers();
    const grab = vi.fn(async () => {
      throw new Error('no screen');
    });
    const watcher = new ScreenWatcher({ grab, onFrame: () => undefined, everyMs: 100 });
    watcher.start();
    await vi.advanceTimersByTimeAsync(350);
    expect(grab).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
