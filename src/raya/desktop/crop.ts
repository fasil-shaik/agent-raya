// Region of interest: which part of the screen changed, and the crop of it.
//
// Why: a vision model charges per image tile, so a full 1440x900 frame costs the same 1,093 tokens as a smaller JPEG of
// the same frame (measured on gemini-3.5-flash-lite). A real crop is different: a 700x400 region is one tile instead of
// four. So when only a dialog, a panel or a line of a chart moved, sending that region costs a quarter of the frame.
import type { Frame } from './screen';

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The whole frame as a region. */
export const fullRegion = (frame: Frame): Region => ({ x: 0, y: 0, width: frame.width, height: frame.height });

/**
 * The box that changed between two frames of the same size, on a coarse grid, or null when nothing changed enough.
 * `cells` is how many boxes across the frame is divided into for the comparison: 16 by default, so a 1440-wide screen
 * is compared in 90-pixel columns, which is fine for "a dialog opened here" and cheap to compute.
 */
export function changedRegion(previous: Frame, next: Frame, cells = 16, threshold = 12): Region | null {
  if (previous.width !== next.width || previous.height !== next.height) return fullRegion(next);
  const cw = Math.max(1, Math.floor(next.width / cells));
  const ch = Math.max(1, Math.floor(next.height / cells));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < next.height; y += ch) {
    for (let x = 0; x < next.width; x += cw) {
      let diff = 0;
      let n = 0;
      // Every fourth pixel is enough to spot a change and keeps this cheap on a big screen.
      for (let yy = y; yy < Math.min(y + ch, next.height); yy += 4) {
        for (let xx = x; xx < Math.min(x + cw, next.width); xx += 4) {
          const i = (yy * next.width + xx) * 4;
          diff += Math.abs(next.pixels[i] - previous.pixels[i]) + Math.abs(next.pixels[i + 1] - previous.pixels[i + 1]);
          n += 2;
        }
      }
      if (n && diff / n > threshold) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, Math.min(x + cw, next.width));
        maxY = Math.max(maxY, Math.min(y + ch, next.height));
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** A region clamped to a frame of this size: the box a crop or a draw may use. */
export function clampRegion(size: { width: number; height: number }, region: Region): Region {
  const x = Math.max(0, Math.min(region.x, size.width - 1));
  const y = Math.max(0, Math.min(region.y, size.height - 1));
  const width = Math.max(1, Math.min(region.width, size.width - x));
  const height = Math.max(1, Math.min(region.height, size.height - y));
  return { x, y, width, height };
}

/** The pixels of a region, clamped to the frame. A region that is empty returns a 1x1 frame rather than throwing. */
export function cropFrame(frame: Frame, region: Region): Frame {
  const { x, y, width, height } = clampRegion(frame, region);
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * frame.width + x) * 4;
    pixels.set(frame.pixels.subarray(from, from + width * 4), row * width * 4);
  }
  return { width, height, pixels };
}

/**
 * A region grown by `pad` on every side and clamped to the frame: a little context around what changed, so the model
 * sees the dialog and its title, not just the button that moved.
 */
export function padRegion(region: Region, frame: Frame, pad = 24): Region {
  const x = Math.max(0, region.x - pad);
  const y = Math.max(0, region.y - pad);
  const right = Math.min(frame.width, region.x + region.width + pad);
  const bottom = Math.min(frame.height, region.y + region.height + pad);
  return { x, y, width: right - x, height: bottom - y };
}
