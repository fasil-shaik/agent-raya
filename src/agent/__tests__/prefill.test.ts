// A preemptive start: the worker already has a reply for this run's first request, and the run shows it instead of
// calling the model again. Off, nothing changes; on, the first turn's answer is the one that was prepared.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { ScriptedModel, resolveProfile } from '@src/llm';
import { activeBranch, appendEntry, createConversation } from '@src/store/conversations';
import { closeDb } from '@src/store/db';
import { AgentLoop } from '../loop';
import type { LoopOptions } from '../loop';
import { toolsForRun } from '../tools';
import { FakeHost, FakeLayer } from '../testing/fake-layer';

afterEach(async () => {
  await closeDb();
  globalThis.indexedDB = new IDBFactory();
});

async function setup(extra: Partial<LoopOptions>) {
  const c = await createConversation({ mode: 'ask' });
  await appendEntry(c.id, {
    type: 'message',
    message: { role: 'user', parts: [{ type: 'text', text: 'What is the capital of France?' }] },
  });
  const scripted = new ScriptedModel([]);
  const events: string[] = [];
  const loop = new AgentLoop({
    conversationId: c.id,
    runId: 'r1',
    model: {
      ref: { providerId: 'p', model: 'm' },
      chat: scripted.chat(),
      profile: resolveProfile({ kind: 'openai-compatible', modelName: 'm' }),
      reasoning: 'none',
    },
    system: 'sys',
    tools: toolsForRun({ disabled: ['hover'], vision: false }),
    layer: new FakeLayer(),
    host: new FakeHost(),
    signal: new AbortController().signal,
    emit: event => events.push(event.type),
    turnCap: 100,
    ...extra,
  });
  return { c, loop, scripted, events };
}

async function answers(conversationId: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await activeBranch(conversationId)) {
    if (e.type !== 'message' || e.message.role !== 'assistant') continue;
    for (const p of e.message.parts) if (p.type === 'text') out.push(p.text);
  }
  return out;
}

describe('a preemptive start', () => {
  it('is shown as the first answer, and the model is not asked again', async () => {
    const { c, loop, scripted, events } = await setup({
      prefill: async () => ({ text: 'Paris, about 2.1 million in the city.' }),
    });
    await loop.run();
    expect(await answers(c.id)).toContain('Paris, about 2.1 million in the city.');
    // Said in the record, so the panel can show that this answer came before Send.
    const shown = await activeBranch(c.id);
    const assistant = shown.find(e => e.type === 'message' && e.message.role === 'assistant') as
      | { meta?: { earlyStart?: boolean } }
      | undefined;
    expect(assistant?.meta?.earlyStart).toBe(true);
    expect(scripted.calls.length).toBe(0);
    expect(events).toContain('message_update');
  });

  it('is used once: a reply that was not reused leaves the model to answer', async () => {
    let taken = 0;
    const { loop } = await setup({
      prefill: async () => {
        taken++;
        return undefined;
      },
    });
    // No scripted reply: the run ends on the provider's empty answer, which is the model being asked after all.
    await loop.run();
    expect(taken).toBe(1);
  });
});
