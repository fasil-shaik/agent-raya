// Recording a finished run as a skill: what the run did, turned back into the plain step list a skill is.
//
// A skill is replayed by code (src/raya/router.ts), so only the steps code can repeat are recorded: opening a page,
// tabs, scrolling, back, forward, reload, copying the URL. A run that clicked or typed on a page cannot become a skill:
// a recorded click would land on whatever happens to be there next time, so it is refused with a plain reason instead
// of saving half a job. Reading steps (snapshot, find, read, wait) are left out: a replay does not need them.

export interface RunStep {
  tool: string;
  input: Record<string, unknown>;
}

export interface Recorded {
  /** The steps a replay can do, in order. */
  steps: string[];
  /** The actions a skill cannot replay (a click, typing, a form fill), by tool name. */
  skipped: string[];
}

/** Tools that only look at the page: leaving them out of a skill loses nothing. */
const READING = new Set(['snapshot', 'find', 'read', 'wait', 'screenshot', 'ask_user']);

/** Tools whose effect a skill cannot repeat safely. */
const ACTIONS = new Set(['click', 'set', 'type', 'press', 'fill_form', 'hover', 'handle_dialog', 'upload']);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The skill step for one tool call, or null when the call is not a step a skill keeps. */
export function stepOf(step: RunStep): string | null {
  const { tool, input } = step;
  if (tool === 'navigate') {
    const action = str(input.action);
    if (action === 'back') return 'go back';
    if (action === 'forward') return 'go forward';
    if (action === 'reload') return 'reload';
    const url = str(input.url).trim();
    return url ? `open ${url}` : null;
  }
  if (tool === 'tabs') {
    const action = str(input.action);
    if (action === 'open') {
      const url = str(input.url).trim();
      return url ? `open ${url} in a new tab` : 'new tab';
    }
    if (action === 'close') return 'close tab';
    return null; // list and select need ids that mean nothing on a replay
  }
  if (tool === 'scroll') {
    const to = input.to;
    if (to === 'bottom') return 'scroll to the bottom';
    if (to === 'top') return 'scroll to the top';
    const by = (input.by ?? {}) as { pages?: number; px?: number };
    const amount = typeof by.pages === 'number' ? by.pages : typeof by.px === 'number' ? by.px : 0;
    if (amount > 0) return 'scroll down';
    if (amount < 0) return 'scroll up';
    return null; // to an element: its place on the page is not stable
  }
  if (tool === 'copy_url') return 'copy the url';
  return null;
}

/** Everything a run did, split into the steps a skill can replay and the actions it cannot. */
export function stepsFromRun(run: RunStep[]): Recorded {
  const steps: string[] = [];
  const skipped: string[] = [];
  for (const step of run) {
    if (READING.has(step.tool)) continue;
    if (ACTIONS.has(step.tool)) {
      if (!skipped.includes(step.tool)) skipped.push(step.tool);
      continue;
    }
    const text = stepOf(step);
    if (text && steps[steps.length - 1] !== text) steps.push(text);
  }
  return { steps, skipped };
}

const NAME = '[a-z0-9][a-z0-9-]{0,29}';

/**
 * "save this as a skill lists", "save that run as a skill lists": a skill made from the run that just finished.
 * Null when the message is anything else.
 */
export function parseSaveRunCommand(text: string): { kind: 'save'; name: string } | { kind: 'refused'; reason: string } | null {
  const t = text.trim().replace(/[.!]+$/, '');
  const m = new RegExp(
    `^(?:please\\s+)?(?:save|remember)\\s+(?:this|that|it|the\\s+run|this\\s+run|that\\s+run)\\s+(?:as|into)\\s+(?:a\\s+|the\\s+)?skill\\s*(${NAME})?$`,
    'i',
  ).exec(t);
  if (!m) return null;
  if (!m[1]) return { kind: 'refused', reason: 'Give the skill a name: "save this as a skill lists".' };
  return { kind: 'save', name: m[1].toLowerCase() };
}

/** Plain words for the actions a skill could not replay, for the sentence that refuses the save. */
export function skippedPhrase(skipped: string[]): string {
  const words: Record<string, string> = {
    click: 'clicked on the page',
    set: 'typed into a field',
    type: 'typed into a field',
    fill_form: 'filled in a form',
    press: 'pressed keys',
    hover: 'used a hover menu',
    handle_dialog: 'answered a dialog',
    upload: 'uploaded a file',
  };
  const said = skipped.map(tool => words[tool] ?? tool);
  if (said.length <= 1) return said[0] ?? '';
  return `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}`;
}

/** The step list a skill stores, from the recorded steps. */
export const stepsText = (steps: string[]): string => steps.join(', then ');
