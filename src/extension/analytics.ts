// Raya sends no analytics and no usage counts. Nothing here touches the network or records anything. The functions
// remain only so the callers (start-up, run manager, panel port) keep their shape; each one does nothing, except
// the start-up move from an older version, which still runs, and delete-everything, which only deletes.
import type { ReasoningEffort } from '@src/llm/catalogue';
import type { ModelRef, PermissionMode, RunModel, RunRecord } from '@src/store';
import type { PanelCommand, PanelEventBody } from '@src/ui/protocol';
import type { LoopEnd } from '@src/agent/loop';
import { upgradeFromOldVersion } from './upgrade';

let ready: Promise<boolean> | null = null;

export function restartAnalytics(): void {
  ready = null;
}

export function analyticsReady(): Promise<boolean> {
  ready ??= upgradeFromOldVersion().then(
    () => true,
    error => {
      console.error('[start-up] move from an older version failed', error);
      ready = null;
      return false;
    },
  );
  return ready;
}

export async function recordInstall(): Promise<void> {}
export async function deleteKeepingChoices(remove: () => Promise<void>): Promise<void> {
  await analyticsReady();
  await remove();
}
export async function count(_key: string, _n = 1, _mode: 'add' | 'set' = 'add'): Promise<void> {}
export function countFeature(_feature: string): void {}
export function observe(_body: PanelEventBody): void {}
export function observeCommand(_command: PanelCommand): void {}
export async function runModel(_ref: ModelRef): Promise<RunModel | undefined> {
  return undefined;
}
export async function runStarted(
  _model: RunModel | undefined,
  _effort: ReasoningEffort,
  _mode: PermissionMode,
  _vision: boolean,
  _concurrent: boolean,
): Promise<void> {}
export function runEnded(_record: RunRecord, _end: Pick<LoopEnd, 'cause' | 'providerError'>): void {}
export function noteActivity(_kind: 'panel' | 'run'): void {}
export async function sendDue(_kind: 'panel' | 'run'): Promise<void> {}
export function listenForSwitches(): void {}
