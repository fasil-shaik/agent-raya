// Saved skills, version 1: a skill is a named list of steps the user wrote once, replayed by name.
//   "save skill morning: open gmail, then open github, then new tab"
//   "run morning"        (or just "morning")
//   "save skill price: open amazon, search for {} on amazon"   then   "run price lamp"
//   "show skills" / "forget skill morning"
// Replaying hands the saved text to the same path as a typed message. The leading steps the router knows run by code
// with no model call; anything left goes to the AI exactly as if the user had typed it, so the confirm-before-acting
// rules apply unchanged. A skill never stores clicks or page positions, so a changed page cannot break a replay.
import { routeChain } from './router';

const KEY = 'raya.skillbook';
const MAX_SKILLS = 50;
const MAX_STEPS_LEN = 400; // the router refuses chains longer than this
const RESERVED = new Set(['skill', 'skills', 'the', 'and', 'then', 'run', 'do', 'it', 'a', 'back', 'forward', 'tab', 'new']);

export type Skills = Record<string, string>;

export type SkillCommand =
  | { kind: 'save'; name: string; steps: string }
  | { kind: 'forget'; name: string }
  | { kind: 'list' }
  | { kind: 'run'; name: string; arg: string }
  | { kind: 'refused'; reason: string };

const NAME = '[a-z0-9][a-z0-9-]{0,29}';

/** How many leading steps code runs, and what is left for the AI. Used to tell the user plainly what a skill costs. */
export function planOf(steps: string): { code: number; rest: string } {
  const chain = routeChain(steps.replace(/\{\}/g, 'x'));
  return { code: chain?.steps.length ?? 0, rest: chain ? chain.rest : steps };
}

/** The skill command in a message, or null when it is anything else. `known` lets a bare name replay its skill. */
export function parseSkillCommand(text: string, known: Skills = {}): SkillCommand | null {
  const t = text.trim().replace(/[.!]+$/, '');
  if (/^(?:show|list)\s+(?:my\s+)?skills$/i.test(t)) return { kind: 'list' };
  const f = new RegExp(`^forget\\s+(?:the\\s+)?skill\\s+(${NAME})$`, 'i').exec(t);
  if (f) return { kind: 'forget', name: f[1].toLowerCase() };
  const s = new RegExp(`^(?:please\\s+)?(?:save|remember)\\s+(?:a\\s+|the\\s+)?skill\\s+(${NAME})\\s*(?::|=|as)\\s*([\\s\\S]+)$`, 'i').exec(t);
  if (s) {
    const name = s[1].toLowerCase();
    const steps = s[2].trim();
    if (RESERVED.has(name)) return { kind: 'refused', reason: `"${name}" is a word Raya uses itself. Pick another skill name.` };
    if (steps.length > MAX_STEPS_LEN) return { kind: 'refused', reason: `That skill is too long (${MAX_STEPS_LEN} characters at most).` };
    if ((steps.match(/\{\}/g) ?? []).length > 1) return { kind: 'refused', reason: 'Use {} only once, where the extra words go.' };
    return { kind: 'save', name, steps };
  }
  const r = new RegExp(`^(?:please\\s+)?(?:run|do|use|play)\\s+(?:the\\s+)?(?:skill\\s+)?(${NAME})(?:\\s+([\\s\\S]+))?$`, 'i').exec(t);
  if (r && r[1].toLowerCase() in known) return { kind: 'run', name: r[1].toLowerCase(), arg: (r[2] ?? '').trim() };
  const bare = t.toLowerCase();
  if (bare in known) return { kind: 'run', name: bare, arg: '' };
  return null;
}

/** The message a skill turns into, or an error sentence when it needs words it was not given. */
export function expandSkill(steps: string, arg: string): { ok: true; text: string } | { ok: false; message: string } {
  if (steps.includes('{}')) {
    if (!arg) return { ok: false, message: 'This skill needs extra words, such as "run price lamp".' };
    return { ok: true, text: steps.replace('{}', arg) };
  }
  return { ok: true, text: arg ? `${steps} ${arg}` : steps };
}

let cache: Skills = {};
export async function loadSkills(): Promise<Skills> {
  const area = globalThis.chrome?.storage?.local;
  if (!area) return cache;
  const v = (await area.get(KEY))[KEY];
  cache = v && typeof v === 'object' ? { ...(v as Skills) } : {};
  return cache;
}

/** Runs a save, forget or list command; the answer is the sentence for the chat. */
export async function runSkillCommand(cmd: SkillCommand): Promise<{ ok: boolean; message: string }> {
  if (cmd.kind === 'refused') return { ok: false, message: cmd.reason };
  if (cmd.kind === 'run') return { ok: false, message: 'Internal: a replay is not run here.' };
  const area = globalThis.chrome?.storage?.local;
  const current = await loadSkills();
  if (cmd.kind === 'list') {
    const names = Object.keys(current).sort();
    return {
      ok: true,
      message: names.length
        ? `Your skills: ${names.map(n => `${n} (${current[n]})`).join('; ')}.`
        : 'You have no skills yet. Say "save skill morning: open gmail, then open github" to add one.',
    };
  }
  if (cmd.kind === 'forget') {
    if (!(cmd.name in current)) return { ok: false, message: `You have no skill named "${cmd.name}".` };
    const next = { ...current };
    delete next[cmd.name];
    await area?.set({ [KEY]: next });
    cache = next;
    return { ok: true, message: `Forgot the skill "${cmd.name}".` };
  }
  if (!(cmd.name in current) && Object.keys(current).length >= MAX_SKILLS) {
    return { ok: false, message: `You already have ${MAX_SKILLS} skills. Forget one first.` };
  }
  const plan = planOf(cmd.steps);
  if (plan.code === 0) {
    return {
      ok: false,
      message: 'I did not save it: the first step is not one Raya can do by code, so every replay would use the AI. Start the skill with a step like "open gmail".',
    };
  }
  const next = { ...current, [cmd.name]: cmd.steps };
  await area?.set({ [KEY]: next });
  cache = next;
  const cost = plan.rest ? `${plan.code} step${plan.code > 1 ? 's' : ''} run by code, then the AI does: "${plan.rest}"` : 'all by code, no AI';
  return { ok: true, message: `Saved skill "${cmd.name}": ${cost}. Say "run ${cmd.name}" to replay it.` };
}
