// The switch for preemptive starts, and the one rule that keeps it harmless.
//
// The flag lives in chrome.storage.local beside the real-time eyes flag, so it is per install and survives a panel
// reload. Off unless someone turns it on; while it is off the panel never scores a draft and the worker never starts
// anything early, so the normal path is exactly what it was.
import { PREEMPT_FLAG_KEY } from './keys';

export { PREEMPT_FLAG_KEY };

/** Reads the switch. */
export async function preemptEnabled(): Promise<boolean> {
  const stored = await globalThis.chrome?.storage?.local?.get(PREEMPT_FLAG_KEY);
  return stored?.[PREEMPT_FLAG_KEY] === true;
}

/** Writes the switch. */
export async function writePreemptFlag(on: boolean): Promise<void> {
  await globalThis.chrome?.storage?.local?.set({ [PREEMPT_FLAG_KEY]: on });
}

/** Calls `listener` when the switch changes anywhere. Returns the unsubscribe. */
export function onPreemptFlagChange(listener: (on: boolean) => void): () => void {
  const changes = globalThis.chrome?.storage?.onChanged;
  if (!changes) return () => undefined;
  const handler = (changed: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && PREEMPT_FLAG_KEY in changed) listener(changed[PREEMPT_FLAG_KEY].newValue === true);
  };
  changes.addListener(handler);
  return () => changes.removeListener(handler);
}
