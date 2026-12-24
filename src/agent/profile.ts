// Where a run's wall clock goes: perception, the model call, and the action. Off unless `raya.profile` is true.
//
// It is a measurement tool, not a feature: the entries are appended to chrome.storage.local and read by the harness
// that drives a real run, so a profile is of the real path and not of a benchmark standing in for it.
const KEY = 'raya.profile';
const LOG = 'raya.profile.log';

export type ProfileKind = 'perception' | 'model' | 'action' | 'probe' | 'evidence';

export async function profileOn(): Promise<boolean> {
  try {
    return (await chrome.storage.local.get(KEY))[KEY] === true;
  } catch {
    return false;
  }
}

/** Adds one entry, and never lets a measurement break a run. */
export async function profileAdd(kind: ProfileKind, ms: number, extra: { tokens?: number; tool?: string } = {}): Promise<void> {
  try {
    if (!(await profileOn())) return;
    const log = (await chrome.storage.local.get(LOG))[LOG];
    const list = Array.isArray(log) ? log : [];
    list.push({ kind, ms: Math.round(ms * 10) / 10, at: Date.now(), ...extra });
    await chrome.storage.local.set({ [LOG]: list.slice(-400) });
  } catch {
    // A profile that cannot be written is not a reason for a run to fail.
  }
}

/** Times `run` and records it. */
export async function profile<T>(kind: ProfileKind, run: () => Promise<T>, extra: { tool?: string } = {}): Promise<T> {
  const t0 = performance.now();
  try {
    return await run();
  } finally {
    await profileAdd(kind, performance.now() - t0, extra);
  }
}
