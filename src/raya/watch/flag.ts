// The switch for real-time eyes, and the rule for when it takes effect.
//
// The flag lives in chrome.storage.local beside the crew flag, so it is per install and survives a panel reload. The
// panel keeps it live through a storage listener: turning the switch on while the screen is already shared starts
// watching straight away, and turning it off stops watching at once. Off unless someone turns it on.
import { WATCH_FLAG_KEY, watchEnabled } from './watch';

export { WATCH_FLAG_KEY };

/** Where watching stands, from the switch and the share. */
export type WatchMode = 'off' | 'waiting' | 'watching';

/**
 * What the panel should be doing. `off`: the switch is off. `waiting`: on, but nothing is shared, so nothing is
 * captured. `watching`: on and shared, so frames are compared.
 */
export function watchMode(flagOn: boolean, sharing: boolean): WatchMode {
  if (!flagOn) return 'off';
  return sharing ? 'watching' : 'waiting';
}

/** The line the panel shows under the switch, so the state is never a guess. */
export function watchHint(mode: WatchMode): string | null {
  if (mode === 'watching') return 'Watching the shared screen: a frame is sent only when something changes.';
  if (mode === 'waiting') return 'On. Press Share the screen in the panel to start watching.';
  return null;
}

/** Reads the switch. */
export const readWatchFlag = (): Promise<boolean> => watchEnabled();

/** Writes the switch. */
export async function writeWatchFlag(on: boolean): Promise<void> {
  await globalThis.chrome?.storage?.local?.set({ [WATCH_FLAG_KEY]: on });
}

/** Calls `listener` when the switch changes anywhere (this page, another tab, the console). Returns the unsubscribe. */
export function onWatchFlagChange(listener: (on: boolean) => void): () => void {
  const changes = globalThis.chrome?.storage?.onChanged;
  if (!changes) return () => undefined;
  const handler = (updated: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !(WATCH_FLAG_KEY in updated)) return;
    listener(updated[WATCH_FLAG_KEY].newValue === true);
  };
  changes.addListener(handler);
  return () => changes.removeListener(handler);
}
