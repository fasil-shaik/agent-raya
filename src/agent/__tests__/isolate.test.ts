import { describe, expect, it } from 'vitest';
import type { EntryOf } from '@src/store/types';
import { isStandalone, isolateOldRuns } from '../isolate';

type E = EntryOf<'message'>;
let n = 0;
const entry = (role: 'user' | 'assistant' | 'tool', parts: unknown[]): E =>
  ({ type: 'message', id: `e${n++}`, parentId: null, conversationId: 'c', at: '', message: { role, parts } }) as unknown as E;
const user = (text: string) => entry('user', [{ type: 'text', text }]);

const run1: E[] = [
  user('open youtube and play the salaar trailer'),
  entry('assistant', [{ type: 'tool-call', toolCallId: 't1', toolName: 'snapshot', input: {} }]),
  entry('tool', [{ type: 'tool-result', toolCallId: 't1', toolName: 'snapshot', text: 'BIG PAGE', isError: false }]),
  entry('assistant', [
    { type: 'tool-call', toolCallId: 't2', toolName: 'done', input: { outcome: 'success', summary: 'Played it.' } },
  ]),
  entry('tool', [{ type: 'tool-result', toolCallId: 't2', toolName: 'done', text: 'ok', isError: false }]),
];

describe('isStandalone', () => {
  it('is false for a message that refers back', () => {
    expect(isStandalone('click the first one')).toBe(false);
    expect(isStandalone('do that again')).toBe(false);
  });
  it('is true for a fresh request', () => {
    expect(isStandalone('find the price of a milk carton on bigbasket')).toBe(true);
  });
});

describe('isolateOldRuns', () => {
  it('cuts earlier runs to messages and answers when the newest message stands alone', () => {
    const out = isolateOldRuns([...run1, user('find the price of milk on bigbasket')]);
    const text = JSON.stringify(out.map(e => e.message));
    expect(text).not.toContain('BIG PAGE');
    expect(text).not.toContain('snapshot');
    expect(text).toContain('Played it.');
    expect(text).toContain('open youtube and play the salaar trailer');
    expect(out.at(-1)!.message.parts[0]).toMatchObject({ text: 'find the price of milk on bigbasket' });
  });
  it('keeps everything when the newest message refers back', () => {
    const all = [...run1, user('click the first one')];
    expect(isolateOldRuns(all)).toEqual(all);
  });
  it('keeps the current run whole', () => {
    const current = [
      user('find the price of milk on bigbasket'),
      entry('assistant', [{ type: 'tool-call', toolCallId: 't9', toolName: 'snapshot', input: {} }]),
      entry('tool', [{ type: 'tool-result', toolCallId: 't9', toolName: 'snapshot', text: 'NEW PAGE', isError: false }]),
    ];
    const out = isolateOldRuns([...run1, ...current]);
    expect(out.slice(-3)).toEqual(current);
  });
});
