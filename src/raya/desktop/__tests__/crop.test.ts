// Region of interest: finding the box that changed, cropping it, and padding it.
import { describe, expect, it } from 'vitest';
import { changedRegion, cropFrame, fullRegion, padRegion } from '../crop';
import type { Frame } from '../screen';

const frame = (w: number, h: number, fill = 20): Frame => {
  const pixels = new Uint8ClampedArray(w * h * 4).fill(fill);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  return { width: w, height: h, pixels };
};

/** Paints a solid box on a frame. */
function paint(f: Frame, x: number, y: number, w: number, h: number, value = 240): Frame {
  for (let yy = y; yy < y + h; yy++)
    for (let xx = x; xx < x + w; xx++) {
      const i = (yy * f.width + xx) * 4;
      f.pixels[i] = f.pixels[i + 1] = f.pixels[i + 2] = value;
    }
  return f;
}

describe('region of interest', () => {
  it('finds the box that changed', () => {
    const before = frame(320, 240);
    const after = paint(frame(320, 240), 100, 60, 80, 40);
    const region = changedRegion(before, after, 16, 12);
    expect(region).not.toBeNull();
    // The 80x40 box sits inside a 20x15 cell grid, so the box found covers it and little more.
    expect(region!.x).toBeLessThanOrEqual(100);
    expect(region!.y).toBeLessThanOrEqual(60);
    expect(region!.x + region!.width).toBeGreaterThanOrEqual(180);
    expect(region!.y + region!.height).toBeGreaterThanOrEqual(100);
    expect(region!.width).toBeLessThan(160);
  });

  it('says nothing changed when nothing did', () => {
    expect(changedRegion(frame(320, 240), frame(320, 240))).toBeNull();
  });

  it('falls back to the whole frame when the size changed', () => {
    expect(changedRegion(frame(320, 240), frame(640, 480))).toEqual({ x: 0, y: 0, width: 640, height: 480 });
  });

  it('crops the pixels, and clamps a region that runs off the frame', () => {
    const f = paint(frame(100, 80), 40, 20, 20, 10);
    const crop = cropFrame(f, { x: 40, y: 20, width: 20, height: 10 });
    expect([crop.width, crop.height]).toEqual([20, 10]);
    expect(crop.pixels[0]).toBe(240);
    const edge = cropFrame(f, { x: 90, y: 70, width: 50, height: 50 });
    expect([edge.width, edge.height]).toEqual([10, 10]);
    expect(cropFrame(f, { x: 999, y: 999, width: 0, height: 0 }).width).toBe(1);
  });

  it('pads a region without leaving the frame', () => {
    const f = frame(200, 100);
    expect(padRegion({ x: 50, y: 40, width: 20, height: 20 }, f, 10)).toEqual({ x: 40, y: 30, width: 40, height: 40 });
    expect(padRegion({ x: 2, y: 2, width: 20, height: 20 }, f, 10)).toEqual({ x: 0, y: 0, width: 32, height: 32 });
    expect(fullRegion(f)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  });
});
