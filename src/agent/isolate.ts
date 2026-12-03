// Fresh context for a standalone request. When the newest user message does not refer back ("it", "that", "again"),
// the earlier runs of the conversation are cut to what the user needs to remember them by: their messages and each
// run's final answer. Their tool calls, receipts and page text are left out of what the model reads (they stay stored).
import type { EntryOf, MessagePart } from '@src/store/types';

type MessageEntry = EntryOf<'message'>;

const FOLLOW_UP =
  /\b(it|its|that|this|those|these|them|they|he|she|there|same|again|previous|previously|earlier|before|last|next|another|other|also|instead|continue|more|first|second|third|fourth|fifth|one|ones|result|results|video|page|tab|above|below|undo|retry|redo|back|keep|still)\b/i;

/** Whether a message stands on its own, so earlier runs add nothing but cost. */
export function isStandalone(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 300) return false;
  return !FOLLOW_UP.test(t);
}

/** The first text the user typed in a message entry (not page content attached to it). */
export function typedText(e: MessageEntry): string {
  const p = e.message.parts.find(x => x.type === 'text' && !x.attached);
  return p && p.type === 'text' ? p.text : '';
}

/**
 * The entries with earlier runs cut down, when the newest user message is standalone and at least one earlier user
 * message exists. Entries from the newest user message on are returned as they are.
 */
export function isolateOldRuns(entries: MessageEntry[]): MessageEntry[] {
  let newest = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].message.role === 'user' && !entries[i].appOwned) {
      newest = i;
      break;
    }
  }
  if (newest <= 0 || !isStandalone(typedText(entries[newest]))) return entries;
  const out: MessageEntry[] = [];
  for (let i = 0; i < newest; i++) {
    const e = entries[i];
    const m = e.message;
    if (m.role === 'tool') continue;
    if (m.role === 'assistant') {
      const parts: MessagePart[] = [];
      for (const p of m.parts) {
        if (p.type === 'text' && p.text) parts.push(p);
        else if (p.type === 'tool-call' && p.toolName === 'done') {
          const input = (p.input ?? {}) as { summary?: unknown };
          if (typeof input.summary === 'string' && input.summary) parts.push({ type: 'text', text: input.summary });
        }
      }
      if (parts.length) out.push({ ...e, message: { ...m, parts } } as MessageEntry);
      continue;
    }
    // A user message keeps what the user typed; page content attached to it is left out.
    const parts = m.parts.filter(p => !(p.type === 'text' && p.attached));
    if (parts.length) out.push({ ...e, message: { ...m, parts } } as MessageEntry);
  }
  return [...out, ...entries.slice(newest)];
}
