// Reasoning effort for routine steps. The user's chosen effort is kept for the first turn (the plan) and for any turn
// after something went wrong. A turn that only follows a clean tool result (a click that had its effect, a page read)
// is routine, and asks for Low at most: reasoning tokens are most of the output on such turns.
import type { ReasoningEffort } from '@src/llm';

const TROUBLE = /effect: (none|unattributable)|expected state (was )?not|not reached|did not|failed|error|blocked|captcha|denied|timed out|unverified|refused/i;

interface Part {
  type?: string;
  output?: { type?: string; value?: unknown };
}

/** Whether the last message is a clean batch of tool results: none an error, none that says it went wrong. */
export function followsCleanResults(messages: Array<{ role: string; content: unknown }>): boolean {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'tool' || !Array.isArray(last.content)) return false;
  const parts = last.content as Part[];
  if (!parts.length) return false;
  return parts.every(p => {
    if (p.type !== 'tool-result' || !p.output || p.output.type === 'error-text') return false;
    const text = typeof p.output.value === 'string' ? p.output.value : '';
    return !TROUBLE.test(text.slice(0, 600));
  });
}

/** The effort for this turn: the chosen one, or Low on a routine turn when the chosen one is above Low. */
export function effortForTurn(chosen: ReasoningEffort, messages: Array<{ role: string; content: unknown }>): ReasoningEffort {
  if ((chosen === 'medium' || chosen === 'high') && followsCleanResults(messages)) return 'low';
  return chosen;
}
