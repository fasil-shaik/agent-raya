// The watching switch: what it writes, what it reads back, and what the panel does with it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onWatchFlagChange, readWatchFlag, watchHint, watchMode, writeWatchFlag } from '../flag';
import { WATCH_FLAG_KEY } from '../watch';

type Change = (updated: Record<string, chrome.storage.StorageChange>, area: string) => void;

/** A stand-in for chrome.storage with one listener list. */
function fakeStorage(initial: Record<string, unknown> = {}) {
  const data = { ...initial };
  const listeners = new Set<Change>();
  const local = {
    get: vi.fn(async (key: string) => ({ [key]: data[key] })),
    set: vi.fn(async (values: Record<string, unknown>) => {
      const updated: Record<string, chrome.storage.StorageChange> = {};
      for (const [k, v] of Object.entries(values)) {
        updated[k] = { oldValue: data[k], newValue: v };
        data[k] = v;
      }
      for (const l of listeners) l(updated, 'local');
    }),
  };
  const onChanged = {
    addListener: (l: Change) => listeners.add(l),
    removeListener: (l: Change) => listeners.delete(l),
  };
  return { data, listeners, storage: { local, onChanged } as unknown as typeof chrome.storage };
}

const original = globalThis.chrome;
afterEach(() => {
  globalThis.chrome = original;
});

describe('the watching switch', () => {
  it('is off until it is turned on, and reads back what was written', async () => {
    const { storage, data } = fakeStorage();
    globalThis.chrome = { storage } as unknown as typeof chrome;
    expect(await readWatchFlag()).toBe(false);
    await writeWatchFlag(true);
    expect(data[WATCH_FLAG_KEY]).toBe(true);
    expect(await readWatchFlag()).toBe(true);
    await writeWatchFlag(false);
    expect(await readWatchFlag()).toBe(false);
  });

  it('tells the panel when the switch changes, from anywhere', async () => {
    const { storage } = fakeStorage();
    globalThis.chrome = { storage } as unknown as typeof chrome;
    const seen: boolean[] = [];
    const off = onWatchFlagChange(on => seen.push(on));
    await writeWatchFlag(true);
    await writeWatchFlag(false);
    expect(seen).toEqual([true, false]);
    off();
    await writeWatchFlag(true);
    expect(seen).toEqual([true, false]);
  });

  it('ignores a change in another storage area', async () => {
    const { storage, listeners } = fakeStorage();
    globalThis.chrome = { storage } as unknown as typeof chrome;
    const seen: boolean[] = [];
    onWatchFlagChange(on => seen.push(on));
    for (const l of listeners) l({ [WATCH_FLAG_KEY]: { newValue: true } } as never, 'session');
    expect(seen).toEqual([]);
  });

  it('says what it is doing, so the switch is never a guess', () => {
    expect(watchMode(false, false)).toBe('off');
    expect(watchMode(false, true)).toBe('off');
    expect(watchMode(true, false)).toBe('waiting');
    expect(watchMode(true, true)).toBe('watching');
    expect(watchHint('watching')).toContain('only when something changes');
    expect(watchHint('waiting')).toContain('Share the screen');
    expect(watchHint('off')).toBeNull();
  });

  it('starts watching when the switch goes on mid-share, and stops when it goes off', () => {
    // A share that began with the switch off: nothing is captured until the switch is turned on, then it watches
    // without a re-share, and turning it off stops it without touching the share.
    const modes = [watchMode(false, false), watchMode(false, true), watchMode(true, true), watchMode(true, false)];
    expect(modes).toEqual(['off', 'off', 'watching', 'waiting']);
    expect(modes.filter(m => m === 'watching')).toHaveLength(1);
  });
});
