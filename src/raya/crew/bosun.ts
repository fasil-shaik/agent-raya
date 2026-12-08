// Crew prototype (OFF by default, not connected to the run loop). The Bosun is plain code, no model: it keeps the
// task queue, hands each task to its worker once the tasks it needs are done, runs independent tasks in parallel (up
// to a cap), lets the Lookout verify every result before releasing what depends on it, retries a failing task, and
// sends a task that failed twice back to the Captain. All state lives in CrewMemory, which the caller saves to
// chrome.storage.session after every change, so a service-worker restart loses nothing.
import { type CrewMemory, STEP_LIMIT, type Task } from './memory';

export interface Limits {
  maxParallel: number; // rate-limit guard
  maxSteps: number; // global, per run
  maxTokens: number; // cost cap, per run
}
export const DEFAULT_LIMITS: Limits = { maxParallel: 2, maxSteps: STEP_LIMIT, maxTokens: 150_000 };
export const MAX_TRIES = 2;

export interface WorkerResult {
  ok: boolean;
  result: string;
  /** Steps and tokens this task used, for the global caps. */
  steps: number;
  tokens: number;
  error?: string;
  /** The tab the task worked on; a tab is held by one worker at a time. */
  tabId?: number | null;
}
export interface Deps {
  /** Runs one task with its slice of memory. Never gets the chat history. */
  runWorker: (task: Task, memory: CrewMemory, signal: AbortSignal) => Promise<WorkerResult>;
  /** Code checks first; true = result accepted. */
  lookout: (task: Task, result: WorkerResult, memory: CrewMemory) => Promise<boolean>;
  /** The Captain is asked again with the failed task; returns replacement tasks (or an empty list to give up). */
  captainReplan: (failed: Task, memory: CrewMemory) => Promise<Task[]>;
  /** Called after every change so the caller can save to chrome.storage.session. */
  save: (memory: CrewMemory) => Promise<void> | void;
  /** Needs the user's yes first (pay, delete, submit). Resolves true to go on. */
  confirm: (task: Task) => Promise<boolean>;
  needsConfirm: (task: Task) => boolean;
}

export interface Summary {
  memory: CrewMemory;
  state: 'done' | 'failed' | 'cancelled' | 'limit';
  tokens: number;
}

const byId = (m: CrewMemory, id: number) => m.tasks.find(t => t.id === id);
const patch = (m: CrewMemory, id: number, p: Partial<Task>): CrewMemory => ({
  ...m,
  tasks: m.tasks.map(t => (t.id === id ? { ...t, ...p } : t)),
});

/** Tasks that can start now: todo, every needed task done. */
export function ready(m: CrewMemory): Task[] {
  return m.tasks.filter(t => t.status === 'todo' && t.needs.every(n => byId(m, n)?.status === 'done'));
}

/** True when the queue is stuck for good: something needed failed or is missing. */
export function blocked(m: CrewMemory): boolean {
  return m.tasks.some(t => t.status === 'todo' && t.needs.some(n => ['failed', 'cancelled'].includes(byId(m, n)?.status ?? 'failed')));
}

/** The first problem in a task list the Captain wrote, or null. Cycles and unknown ids would hang the queue. */
export function checkTasks(tasks: Task[]): string | null {
  const ids = new Set(tasks.map(t => t.id));
  if (ids.size !== tasks.length) return 'duplicate task ids';
  for (const t of tasks) if (t.needs.some(n => !ids.has(n) || n === t.id)) return `task ${t.id} needs an unknown or its own id`;
  const done = new Set<number>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tasks) if (!done.has(t.id) && t.needs.every(n => done.has(n))) (done.add(t.id), (grew = true));
  }
  return done.size === tasks.length ? null : 'the tasks need each other in a circle';
}

export async function runQueue(start: CrewMemory, deps: Deps, signal: AbortSignal, limits: Limits = DEFAULT_LIMITS): Promise<Summary> {
  let m = start;
  let tokens = 0;
  const running = new Map<number, Promise<void>>();
  const lockedTabs = new Set<number>();
  let replans = 0;
  const commit = async (next: CrewMemory) => {
    m = next;
    await deps.save(m);
  };

  const finishOne = async (task: Task) => {
    let res: WorkerResult;
    try {
      res = await deps.runWorker(task, m, signal);
    } catch (e) {
      res = { ok: false, result: '', steps: 1, tokens: 0, error: String(e).slice(0, 200) };
    }
    tokens += res.tokens;
    await commit({ ...m, stepCount: m.stepCount + res.steps });
    if (signal.aborted) {
      await commit(patch(m, task.id, { status: 'cancelled' }));
      return;
    }
    const cur = byId(m, task.id)!;
    let good = false;
    if (res.ok) {
      await commit(patch(m, task.id, { status: 'checking' }));
      good = await deps.lookout(cur, res, m);
    }
    if (good) {
      await commit(patch(m, task.id, { status: 'done', result: res.result.slice(0, 500) }));
      return;
    }
    const tries = cur.tries + 1;
    await commit({ ...patch(m, task.id, { tries, status: tries >= MAX_TRIES ? 'failed' : 'todo' }), lastError: (res.error ?? 'the check did not pass').slice(0, 300) });
    if (tries >= MAX_TRIES && replans < 2) {
      replans++;
      const fresh = await deps.captainReplan(byId(m, task.id)!, m);
      const base = m.tasks.filter(t => t.id !== task.id);
      const next = [...base, ...fresh.map(t => ({ ...t, status: 'todo' as const, tries: 0, result: null }))];
      if (fresh.length && !checkTasks(next)) await commit({ ...m, tasks: next });
    }
  };

  for (;;) {
    if (signal.aborted) break;
    if (m.stepCount >= limits.maxSteps || tokens >= limits.maxTokens) break;
    // Hand out ready tasks, up to the parallel cap. A tab is held by one worker at a time.
    for (const t of ready(m)) {
      if (running.size >= limits.maxParallel) break;
      const tab = m.page.tabId;
      if (tab !== null && lockedTabs.has(tab) && t.worker !== 'scout') continue; // scouts only read
      if (deps.needsConfirm(t) && !(await deps.confirm(t))) {
        await commit(patch(m, t.id, { status: 'cancelled' }));
        continue;
      }
      await commit(patch(m, t.id, { status: 'doing' }));
      const lock = t.worker !== 'scout' ? tab : null;
      if (lock !== null) lockedTabs.add(lock);
      const p = finishOne(byId(m, t.id)!).finally(() => {
        if (lock !== null) lockedTabs.delete(lock);
        running.delete(t.id);
      });
      running.set(t.id, p);
    }
    if (!running.size) break; // nothing running and nothing ready: finished or stuck
    await Promise.race(running.values());
  }
  await Promise.allSettled(running.values());
  if (signal.aborted) {
    await commit({ ...m, tasks: m.tasks.map(t => (['todo', 'doing', 'checking'].includes(t.status) ? { ...t, status: 'cancelled' as const } : t)) });
    return { memory: m, state: 'cancelled', tokens };
  }
  if (m.tasks.every(t => t.status === 'done')) return { memory: m, state: 'done', tokens };
  const hitLimit = m.stepCount >= limits.maxSteps || tokens >= limits.maxTokens;
  return { memory: m, state: hitLimit ? 'limit' : 'failed', tokens };
}
