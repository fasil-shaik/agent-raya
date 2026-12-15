// Drawing a frame from the shared screen: the full frame, a crop of it, and the refusals.
import { describe, expect, it, vi } from 'vitest';
import { drawFrame, shareScreen } from '../screen-share';

/** A canvas whose context hands back a solid frame and records the last data URL. */
function fakeCanvas(width: number, height: number) {
  const state = { width, height, quality: 0, drawn: [] as Array<[number, number]> };
  const context = {
    drawImage: (_v: unknown, _sx: number, _sy: number, _sw: number, _sh: number, _dx: number, _dy: number, w: number, h: number) =>
      state.drawn.push([w, h]),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4).fill(200),
      width: w,
      height: h,
    }),
    putImageData: () => undefined,
  };
  const canvas = {
    get width() {
      return state.width;
    },
    set width(v: number) {
      state.width = v;
    },
    get height() {
      return state.height;
    },
    set height(v: number) {
      state.height = v;
    },
    getContext: () => context,
    toDataURL: (_type: string, quality: number) => {
      state.quality = quality;
      return `data:image/jpeg;base64,${state.width}x${state.height}`;
    },
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, state };
}

describe('drawing a shared screen', () => {
  it('draws the whole frame when no region is given', () => {
    const { canvas, state } = fakeCanvas(0, 0);
    const out = drawFrame({ videoWidth: 800, videoHeight: 600 }, canvas, undefined, 0.5);
    expect([out.frame.width, out.frame.height]).toEqual([800, 600]);
    expect(state.drawn).toEqual([[800, 600]]);
    expect(out.dataUrl).toContain('800x600');
    expect(state.quality).toBe(0.5);
  });

  it('draws only the region when one is given', () => {
    const { canvas, state } = fakeCanvas(0, 0);
    const out = drawFrame({ videoWidth: 800, videoHeight: 600 }, canvas, { x: 100, y: 50, width: 300, height: 200 });
    expect([out.frame.width, out.frame.height]).toEqual([300, 200]);
    expect(out.dataUrl).toContain('300x200');
    expect(state.width).toBe(300);
  });

  it('says why the share did not start', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    expect(await shareScreen()).toEqual({ error: 'this browser cannot share a screen' });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getDisplayMedia: vi.fn(async () => {
          throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
        }),
      },
      configurable: true,
    });
    expect(await shareScreen()).toEqual({ error: 'the screen share was declined' });
    if (original) Object.defineProperty(navigator, 'mediaDevices', original);
  });
});
