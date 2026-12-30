// Scoring a draft as it is typed, in the panel. The model and the draft stay in this page: the weights are fetched
// once from Hugging Face and kept in the browser's cache, and no draft text ever leaves the machine.
//
// The score is only a reason to start work early. It is never a reason to send anything: what the user sees comes from
// the send alone.
import { createPrompter } from './vendor/index.js';
import type { Prompter } from './vendor/index.js';

/** The threshold the author's own eval recommends: every question-ending draft caught, no discarded starts. */
export const PREEMPT_THRESHOLD = 0.5;

/** The shortest draft worth scoring: below this the score means nothing. */
const SHORTEST = 8;

let prompter: Prompter | null = null;
let loading: Promise<Prompter | null> | null = null;

/** The scorer, loading the weights on first use. Null when they cannot be loaded: then nothing is preempted. */
async function scorer(): Promise<Prompter | null> {
  if (prompter) return prompter;
  loading ??= createPrompter()
    .then(p => {
      prompter = p;
      return p;
    })
    .catch(() => null);
  return loading;
}

/**
 * The score of the whole draft as typed, or 0 while the weights load or when scoring is not possible. The scorer keeps
 * one draft's state, so a draft that shrinks to nothing starts again from empty.
 */
export async function scoreDraft(text: string): Promise<number> {
  if (text.trim().length < SHORTEST) {
    prompter?.reset();
    return 0;
  }
  const p = await scorer();
  if (!p) return 0;
  try {
    return p.update(text);
  } catch {
    p.reset();
    return 0;
  }
}

/** Forgets the draft: called when the box is cleared or a command is sent. */
export function resetDraft(): void {
  prompter?.reset();
}
