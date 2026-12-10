// Crew prototype (OFF by default, not wired into the run loop yet). Session memory: the only state the crew shares.
// Kept in chrome.storage.session (survives service-worker restarts, cleared when the browser closes), never in
// worker variables. No passwords, keys or tokens are ever stored here: put() refuses secret-looking values.
export const CREW_FLAG_KEY = 'raya.crew.enabled';
/** One-worker mode: the Captain plans, then a single generalist does every task in order (config B). */
export const CREW_SOLO_KEY = 'raya.crew.solo';
const KEY = 'raya.crew.session';
export const STEP_LIMIT = 15;

// `worker` is the generalist of one-worker mode: it has every tool and does the whole job alone.
export type Role = 'navigator' | 'scout' | 'scribe' | 'worker';
export type TaskStatus = 'todo' | 'doing' | 'checking' | 'done' | 'failed' | 'cancelled';
/** One unit of work the Captain writes and the Bosun hands out. */
export interface Task {
  id: number;
  worker: Role;
  goal: string;
  /** Ids of tasks that must be done first. */
  needs: number[];
  status: TaskStatus;
  tries: number;
  maxSteps: number;
  result: string | null;
}
export interface CrewMemory {
  goal: string;
  tasks: Task[];
  facts: Record<string, string>;
  page: { url: string; tabId: number | null };
  lastError: string | null;
  stepCount: number;
}

const SECRET = /(password|passwd|secret|token|api[-_ ]?key|bearer|authorization|\b\d{13,19}\b|\bAIza[0-9A-Za-z_-]{20,})/i;

export const emptyMemory = (goal: string): CrewMemory => ({
  goal,
  tasks: [],
  facts: {},
  page: { url: '', tabId: null },
  lastError: null,
  stepCount: 0,
});

/** True when the text looks like a secret and must not be stored. */
export const looksSecret = (text: string): boolean => SECRET.test(text);

export async function crewEnabled(): Promise<boolean> {
  const v = (await globalThis.chrome?.storage?.local?.get(CREW_FLAG_KEY))?.[CREW_FLAG_KEY];
  return v === true;
}
export async function crewSolo(): Promise<boolean> {
  const v = (await globalThis.chrome?.storage?.local?.get(CREW_SOLO_KEY))?.[CREW_SOLO_KEY];
  return v === true;
}
export async function load(): Promise<CrewMemory | null> {
  return ((await globalThis.chrome?.storage?.session?.get(KEY))?.[KEY] as CrewMemory | undefined) ?? null;
}
export async function save(m: CrewMemory): Promise<void> {
  await globalThis.chrome?.storage?.session?.set({ [KEY]: m });
}
export async function clear(): Promise<void> {
  await globalThis.chrome?.storage?.session?.remove(KEY);
}

/** A fact for the shared board; secret-looking text is refused. */
export function putFact(m: CrewMemory, key: string, value: string): CrewMemory {
  if (looksSecret(key) || looksSecret(value)) throw new Error('refused: that looks like a secret');
  return { ...m, facts: { ...m.facts, [key]: value.slice(0, 500) } };
}

/** The slice one role may read: the goal, its own open tasks, and only the facts and page it needs. */
export function sliceFor(m: CrewMemory, role: Role): Pick<CrewMemory, 'goal' | 'page' | 'lastError'> & { tasks: Task[]; facts: Record<string, string> } {
  return {
    goal: m.goal,
    page: m.page,
    lastError: m.lastError,
    tasks: m.tasks.filter(t => t.worker === role && t.status !== 'done'),
    facts: role === 'scout' ? {} : m.facts,
  };
}

/** The step limit: true when the run must stop. */
export const overLimit = (m: CrewMemory): boolean => m.stepCount >= STEP_LIMIT;
