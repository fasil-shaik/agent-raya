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
    // 64 cells x 3 channels of relative bits, then the frame's average colour in three nibbles.
    expect(a).toHaveLength(51);
    expect(a.startsWith('f'.repeat(48))).toBe(true);
    const half = averageHash(frame(80, 60, 20, 40));
    expect(half).not.toBe(a);
    expect(hamming(a, half)).toBeGreaterThan(8);
  });

  it('sees a colour change that keeps the same brightness', () => {
    // The real case that got through the old grey-only hash: a blue box turning red, both about the same brightness.
    const blue: Frame = frame(80, 60, 20);
    const red: Frame = frame(80, 60, 20);
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 40; x++) {
        const i = (y * 80 + x) * 4;
        blue.pixels[i] = 29;
        blue.pixels[i + 1] = 78;
        blue.pixels[i + 2] = 216;
        red.pixels[i] = 225;
        red.pixels[i + 1] = 29;
        red.pixels[i + 2] = 72;
      }
    }
    expect(isNewFrame(averageHash(blue), averageHash(red))).toBe(true);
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
