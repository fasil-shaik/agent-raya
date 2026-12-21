// Screen watching for desktop mode: a frame, a cheap fingerprint of it, and a watcher that only passes a frame on when
// the screen actually changed.
//
// Why this shape: a vision model charges the same for a full screen frame whatever its file size (measured on
// gemini-3.5-flash-lite: 1,093 tokens for a 1440x900 frame as PNG, as JPEG at quality 80, and as a 900-wide JPEG), so
// the cost of looking is the number of frames sent, not their bytes. Bytes and capture time still matter for speed.
// So the watcher keeps grabbing locally, and only a changed screen becomes a frame the model sees.
//
// Nothing here knows where a frame comes from: the browser's own screenshot, a desktop capture stream, or a helper on
// the machine. That is what lets browser mode and desktop mode share one agent.

/** One frame as RGBA pixels, as a canvas gives them. */
export interface Frame {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

/** A frame's fingerprint: an 8x8 grey average hash, as hex. Two of these are compared with hamming distance. */
export function averageHash(frame: Frame, size = 8): string {
  // One bit per cell per colour channel, each against that channel's own average. Luminance alone missed a real
  // change: a blue box turning red at the same brightness produced the same grey, so the frame looked unchanged.
  const r: number[] = [];
  const g: number[] = [];
  const b: number[] = [];
  for (let cy = 0; cy < size; cy++) {
    for (let cx = 0; cx < size; cx++) {
      const x0 = Math.floor((cx * frame.width) / size);
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * frame.width) / size));
      const y0 = Math.floor((cy * frame.height) / size);
      const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * frame.height) / size));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * frame.width + x) * 4;
          sr += frame.pixels[i];
          sg += frame.pixels[i + 1];
          sb += frame.pixels[i + 2];
          n++;
        }
      }
      r.push(n ? sr / n : 0);
      g.push(n ? sg / n : 0);
      b.push(n ? sb / n : 0);
    }
  }
  const mean = (list: number[]) => list.reduce((a, v) => a + v, 0) / list.length;
  const mr = mean(r);
  const mg = mean(g);
  const mb = mean(b);
  let bits = '';
  for (let i = 0; i < r.length; i++) {
    bits += r[i] >= mr ? '1' : '0';
    bits += g[i] >= mg ? '1' : '0';
    bits += b[i] >= mb ? '1' : '0';
  }
  let hex = '';
  for (let i = 0; i < bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  // Plus the frame's own average colour, four bits a channel. The bits above are relative to each frame, so a box
  // turning from blue to red at the same brightness left them unchanged; the absolute average moves and catches it.
  for (const channel of [r, g, b]) hex += Math.min(15, Math.max(0, Math.round(mean(channel) / 16))).toString(16);
  return hex;
}

/** How many bits two fingerprints differ by. */
export function hamming(a: string, b: string): number {
  if (a.length !== b.length) return Number.MAX_SAFE_INTEGER;
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    let v = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (v) {
      n += v & 1;
      v >>= 1;
    }
  }
  return n;
}

/**
 * Whether a frame is worth sending: a different fingerprint by more than `tolerance` bits. A cursor blink or a clock
 * tick moves a bit or two and is not a new screen; a page or a window that changed moves many.
 */
export function isNewFrame(previous: string | null, next: string, tolerance = 4): boolean {
  if (previous === null) return true;
  return hamming(previous, next) > tolerance;
}

export interface WatcherOptions {
  /** Grabs one frame now. Never called again while the previous grab is still running. */
  grab: () => Promise<Frame>;
  /** A frame that changed enough to be worth the model's attention. */
  onFrame: (frame: Frame, hash: string) => void;
  /** How often to look, in ms. Looking is local and cheap; sending is not. */
  everyMs?: number;
  tolerance?: number;
  /** Stops the watcher when the run is stopped. */
  signal?: AbortSignal;
}

/**
 * Watches the screen and reports the frames that changed. One grab at a time, so a slow grab cannot pile up, and a
 * watcher that throws stops instead of spinning.
 */
export class ScreenWatcher {
  #timer: ReturnType<typeof setInterval> | null = null;
  #hash: string | null = null;
  #busy = false;
  #stopped = false;

  constructor(private readonly options: WatcherOptions) {}

  /** The last fingerprint seen. */
  get hash(): string | null {
    return this.#hash;
  }

  start(): void {
    if (this.#timer || this.#stopped) return;
    const every = this.options.everyMs ?? 500;
    this.#timer = setInterval(() => void this.#tick(), every);
    void this.#tick();
    this.options.signal?.addEventListener('abort', () => this.stop(), { once: true });
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async #tick(): Promise<void> {
    if (this.#busy || this.#stopped) return;
    this.#busy = true;
    try {
      const frame = await this.options.grab();
      const hash = averageHash(frame);
      if (isNewFrame(this.#hash, hash, this.options.tolerance ?? 4)) {
        this.#hash = hash;
        this.options.onFrame(frame, hash);
      }
    } catch {
      this.stop();
    } finally {
      this.#busy = false;
    }
  }
}
