// Crew prototype (OFF by default, not wired into the run loop yet). Session memory: the only state the crew shares.
// Kept in chrome.storage.session (survives service-worker restarts, cleared when the browser closes), never in
// worker variables. No passwords, keys or tokens are ever stored here: put() refuses secret-looking values.
export const CREW_FLAG_KEY = 'raya.crew.enabled';
const KEY = 'raya.crew.session';
export const STEP_LIMIT = 15;

export type Role = 'navigator' | 'scout' | 'scribe';
export interface PlanStep {
  id: number;
  role: Role;
  step: string;
  status: 'todo' | 'doing' | 'done' | 'failed';
  tries: number;
}
export interface CrewMemory {
  goal: string;
  plan: PlanStep[];
  facts: Record<string, string>;
  page: { url: string; tabId: number | null };
  lastError: string | null;
  stepCount: number;
}

const SECRET = /(password|passwd|secret|token|api[-_ ]?key|bearer|authorization|\b\d{13,19}\b|\bAIza[0-9A-Za-z_-]{20,})/i;

export const emptyMemory = (goal: string): CrewMemory => ({
  goal,
  plan: [],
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

/** The slice one role may read: the goal, its own steps, and only the facts and page it needs. */
export function sliceFor(m: CrewMemory, role: Role): Pick<CrewMemory, 'goal' | 'page' | 'lastError'> & { steps: PlanStep[]; facts: Record<string, string> } {
  return {
    goal: m.goal,
    page: m.page,
    lastError: m.lastError,
    steps: m.plan.filter(s => s.role === role && s.status !== 'done'),
    facts: role === 'scout' ? {} : m.facts,
  };
}

/** Marks the next step as failed once, or tells the caller to escalate to the Captain after two retries. */
export function recordFailure(m: CrewMemory, id: number, error: string): { memory: CrewMemory; escalate: boolean } {
  const plan = m.plan.map(s => (s.id === id ? { ...s, tries: s.tries + 1, status: s.tries + 1 >= 3 ? ('failed' as const) : ('todo' as const) } : s));
  const step = plan.find(s => s.id === id);
  return { memory: { ...m, plan, lastError: error.slice(0, 300) }, escalate: !!step && step.tries >= 3 };
}

/** The step limit: true when the run must stop. */
export const overLimit = (m: CrewMemory): boolean => m.stepCount >= STEP_LIMIT;
