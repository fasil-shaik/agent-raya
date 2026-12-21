// What the panel sends for a new frame: the region that changed, compared with the last frame it actually saw.
import { describe, expect, it } from 'vitest';
import { watchFrame } from '../watch';
import type { Frame } from '@src/raya/desktop/screen';

/** A white frame with one blue box drawn at x,y. */
function frame(width: number, height: number, box?: { x: number; y: number; w: number; h: number }): Frame {
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  if (box) {
    for (let y = box.y; y < box.y + box.h; y++) {
      for (let x = box.x; x < box.x + box.w; x++) {
        const i = (y * width + x) * 4;
        pixels[i] = 0;
        pixels[i + 1] = 0;
        pixels[i + 2] = 255;
      }
    }
  }
  return { width, height, pixels };
}

describe('watchFrame', () => {
  it('sends the whole screen as the first frame', () => {
    const first = watchFrame(null, frame(200, 100));
    expect(first).toEqual({ region: { x: 0, y: 0, width: 200, height: 100 }, first: true });
  });

  it('sends nothing while the frame is the same', () => {
    expect(watchFrame(frame(200, 100), frame(200, 100))).toBeNull();
  });

  it('sends only the box that changed, compared with the last frame seen', () => {
    const before = frame(200, 100);
    const after = frame(200, 100, { x: 100, y: 60, w: 40, h: 20 });
    const seen = watchFrame(before, after);
    expect(seen?.first).toBe(false);
    expect(seen!.region.width).toBeLessThan(200);
    expect(seen!.region.height).toBeLessThan(100);
    expect(seen!.region.x).toBeLessThanOrEqual(100);
    expect(seen!.region.x + seen!.region.width).toBeGreaterThanOrEqual(140);
    expect(seen!.region.y).toBeLessThanOrEqual(60);
    expect(seen!.region.y + seen!.region.height).toBeGreaterThanOrEqual(80);
  });

  it('sees the same change again after the frames move on', () => {
    const a = frame(200, 100);
    const b = frame(200, 100, { x: 10, y: 10, w: 30, h: 30 });
    expect(watchFrame(a, b)).not.toBeNull();
    expect(watchFrame(b, b)).toBeNull();
    const c = frame(200, 100, { x: 10, y: 10, w: 30, h: 30 });
    c.pixels[0] = 0;
    c.pixels[1] = 0;
    c.pixels[2] = 0;
    expect(watchFrame(b, c)).not.toBeNull();
  });
});
