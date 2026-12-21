// Real-time eyes, the part that decides: what counts as a change worth the model, and when to stop.
//
// The cost rule this is built on was measured, not assumed: on gemini-3.5-flash-lite an image costs about 1,090 tokens
// whatever its size (64x64 and 1440x900 both came out at 1,090; two images 2,182; text alone 1). So shrinking a frame
// saves bytes and upload time, not tokens, and the only real lever is how many frames are sent. That is why a still
// screen is free: the watcher looks locally and sends nothing.
//
// Everything here is plain code and takes no model call. The panel grabs frames; this decides which of them become
// messages, and when the run has spent its budget.

import { changedRegion, fullRegion } from '@src/raya/desktop/crop';
import type { Region } from '@src/raya/desktop/crop';
import type { Frame } from '@src/raya/desktop/screen';

/** The flag: real-time eyes, off by default. */
export const WATCH_FLAG_KEY = 'raya.watch.enabled';
export async function watchEnabled(): Promise<boolean> {
  const v = (await globalThis.chrome?.storage?.local?.get(WATCH_FLAG_KEY))?.[WATCH_FLAG_KEY];
  return v === true;
}

/** What one image costs the model, measured on gemini-3.5-flash-lite (see UPSTREAM.md, step R). */
export const FRAME_TOKENS = 1_090;

export interface WatchLimits {
  /** At most one frame this often: a busy screen must not become a stream of model calls. */
  minIntervalMs: number;
  /** Frames per watching session. */
  maxFrames: number;
  /** Tokens of frames per watching session; on reaching it, watching stops and asks. */
  tokenBudget: number;
}

export const DEFAULT_LIMITS: WatchLimits = { minIntervalMs: 3_000, maxFrames: 20, tokenBudget: 20_000 };

export type StopReason = 'budget' | 'frames' | null;

export interface WatchState {
  /** When the last frame was sent, in ms since the epoch; 0 before the first. */
  lastSentAt: number;
  frames: number;
  tokens: number;
  stopped: StopReason;
}

export const startWatching = (): WatchState => ({ lastSentAt: 0, frames: 0, tokens: 0, stopped: null });

export type Decision = { send: true; state: WatchState } | { send: false; reason: 'still' | 'too-soon' | StopReason };

/**
 * Whether a change becomes a frame the model sees. `changed` is the code's own verdict on the pixels; `now` is the
 * clock. A stopped watch stays stopped: the caller asks the user before it starts again.
 */
export function considerChange(
  state: WatchState,
  changed: boolean,
  now: number,
  limits: WatchLimits = DEFAULT_LIMITS,
): Decision {
  if (state.stopped) return { send: false, reason: state.stopped };
  if (!changed) return { send: false, reason: 'still' };
  if (state.lastSentAt && now - state.lastSentAt < limits.minIntervalMs) return { send: false, reason: 'too-soon' };
  const frames = state.frames + 1;
  const tokens = state.tokens + FRAME_TOKENS;
  if (frames > limits.maxFrames) return { send: false, reason: 'frames' };
  if (tokens > limits.tokenBudget) return { send: false, reason: 'budget' };
  return { send: true, state: { lastSentAt: now, frames, tokens, stopped: null } };
}

/** Marks a watch stopped, after the limits were reached or the user stopped it. */
export const stopWatching = (state: WatchState, why: StopReason): WatchState => ({ ...state, stopped: why });

/** The sentence the user sees when watching stops by itself. */
export function stopMessage(why: StopReason, state: WatchState): string {
  if (why === 'budget')
    return `I stopped watching: ${state.frames} frames used about ${state.tokens.toLocaleString()} tokens of the watching budget. Say "keep watching" to carry on.`;
  if (why === 'frames')
    return `I stopped watching after ${state.frames} frames. Say "keep watching" to carry on.`;
  return 'I stopped watching.';
}

/**
 * The one line the model gets about the frame before this one, so it reasons about what moved rather than starting
 * over: where the change was and how big it was, in the screen's own pixels.
 */
/**
 * What the panel should do with a new frame: the region to send and whether it is the first one, or null when the
 * frame is the same as the last one. The comparison is against the last frame actually seen, which is the only frame
 * that says what changed; grabbing a fresh one here would compare two moments instead.
 */
export function watchFrame(previous: Frame | null, frame: Frame): { region: Region; first: boolean } | null {
  if (!previous) return { region: fullRegion(frame), first: true };
  const region = changedRegion(previous, frame);
  return region ? { region, first: false } : null;
}

export function changeLine(
  previous: { width: number; height: number; region: { x: number; y: number; width: number; height: number } } | null,
  frame: { width: number; height: number; region: { x: number; y: number; width: number; height: number } },
): string {
  const r = frame.region;
  const where = `x ${r.x}, y ${r.y}, ${r.width}x${r.height} of a ${frame.width}x${frame.height} screen`;
  if (!previous) return `First frame: the whole screen (${frame.width}x${frame.height}); the region sent is ${where}.`;
  return `The previous frame was ${previous.width}x${previous.height}; this one changed at ${where}.`;
}
