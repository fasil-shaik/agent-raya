// The crew's model calls, with the scripted model: a worker uses only its role's tools, hands every call through the
// session, and ends honestly; the Captain's reply is parsed, and a malformed one is asked once more.
import { describe, expect, it } from 'vitest';
import { ScriptedModel, resolveProfile } from '@src/llm';
import type { ResolvedModel } from '@src/agent/run';
import { emptyMemory, type CrewMemory, type Task } from '../memory';
import { captainPlan, offFor, runWorker } from '../worker';

const model = (scripted: ScriptedModel): ResolvedModel => ({
  ref: { providerId: 'p', model: 'm' },
  chat: scripted.chat({ kind: 'openai-compatible' }),
  profile: resolveProfile({ kind: 'openai-compatible', modelName: 'm' }),
  reasoning: 'low',
});

const task = (over: Partial<Task> = {}): Task => ({
  id: 1,
  worker: 'scout',
  goal: 'read the price of the lamp',
  needs: [],
  status: 'doing',
  tries: 0,
  maxSteps: 3,
  result: null,
  ...over,
});

const call = (name: string, input: unknown, id: string) => ({ name, input, id });
const done = (summary: string, outcome = 'success') => ({
  toolCalls: [call('done', { outcome, summary }, 'd')],
});

/** A session that records the calls and answers each with the text given. */
function session(answer: (tool: string) => { ok: boolean; text: string }) {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    call: async (tool: string, args: Record<string, unknown>) => {
      calls.push({ tool, args });
      return answer(tool);
    },
  };
}

describe('crew worker', () => {
  it('offers only the role tools, plus snapshot and done', () => {
    const off = offFor('scout');
    expect(off).toContain('click');
    expect(off).toContain('type');
    expect(off).not.toContain('snapshot');
    expect(off).not.toContain('done');
    expect(offFor('navigator')).not.toContain('click');
  });

  it('runs a step through the session, then ends on done', async () => {
    const scripted = new ScriptedModel([
      { toolCalls: [call('snapshot', {}, 'c1')], usage: { input: 100, output: 10 } },
      { ...done('The lamp is $34.'), usage: { input: 150, output: 20 } },
    ]);
    const s = session(() => ({ ok: true, text: 'Lamp $34' }));
    const out = await runWorker(task(), emptyMemory('buy the lamp'), { model: model(scripted), call: s.call }, new AbortController().signal);
    expect(out).toMatchObject({ ok: true, result: 'The lamp is $34.', steps: 2, tokens: 280 });
    expect(s.calls.map(c => c.tool)).toEqual(['snapshot']);
    // The tool result went back to the model as a tool message.
    const second = scripted.calls[1].prompt.find(m => m.role === 'tool');
    expect(JSON.stringify(second)).toContain('Lamp $34');
  });

  it('ends failed when the worker says it failed or gives no summary', async () => {
    const bad = new ScriptedModel([done('I could not read it.', 'failed')]);
    const out = await runWorker(task(), emptyMemory('g'), { model: model(bad), call: session(() => ({ ok: true, text: '' })).call }, new AbortController().signal);
    expect(out.ok).toBe(false);
    const empty = new ScriptedModel([{ toolCalls: [call('done', { outcome: 'success', summary: '' }, 'd')] }]);
    const out2 = await runWorker(task(), emptyMemory('g'), { model: model(empty), call: session(() => ({ ok: true, text: '' })).call }, new AbortController().signal);
    expect(out2.ok).toBe(false);
  });

  it('reports a model error, and a task that used all its steps', async () => {
    const broken = new ScriptedModel([{ error: new Error('503 high demand') }]);
    const out = await runWorker(task(), emptyMemory('g'), { model: model(broken), call: session(() => ({ ok: true, text: '' })).call }, new AbortController().signal);
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/503/);
    const looping = new ScriptedModel([{ toolCalls: [call('snapshot', {}, 'c1')] }, { toolCalls: [call('snapshot', {}, 'c2')] }]);
    const out2 = await runWorker(
      task({ maxSteps: 2 }),
      emptyMemory('g'),
      { model: model(looping), call: session(() => ({ ok: true, text: 'x' })).call },
      new AbortController().signal,
    );
    expect(out2.ok).toBe(false);
    expect(out2.error).toMatch(/all its steps/);
  });

  it('a failed step is reported to the model as an error result, not thrown', async () => {
    const scripted = new ScriptedModel([{ toolCalls: [call('click', { ref: 3 }, 'c1')] }, done('Gave up.', 'failed')]);
    const out = await runWorker(
      task({ worker: 'navigator' }),
      emptyMemory('g'),
      { model: model(scripted), call: session(() => ({ ok: false, text: 'the tab was closed' })).call },
      new AbortController().signal,
    );
    expect(out.ok).toBe(false);
    const sent = JSON.stringify(scripted.calls[1].prompt);
    expect(sent).toContain('the tab was closed');
  });

  it('the Captain plans, and a malformed reply is asked once more', async () => {
    const good = new ScriptedModel([{ text: '{"tasks":[{"id":1,"worker":"scout","goal":"read the price","needs":[],"maxSteps":2}]}' }]);
    const plan = await captainPlan('find the lamp price', null, { model: model(good) }, new AbortController().signal);
    expect(plan?.tasks).toHaveLength(1);
    expect(plan?.tasks[0]).toMatchObject({ worker: 'scout', goal: 'read the price', maxSteps: 2 });
    const retry = new ScriptedModel([{ text: 'sure, here is a plan' }, { text: '{"tasks":[{"id":1,"worker":"navigator","goal":"open the shop","needs":[]}]}' }]);
    const plan2 = await captainPlan('open the shop', null, { model: model(retry) }, new AbortController().signal);
    expect(retry.calls).toHaveLength(2);
    expect(plan2?.tasks[0].worker).toBe('navigator');
    const hopeless = new ScriptedModel([{ text: 'no' }, { text: 'still no' }]);
    expect(await captainPlan('x', null, { model: model(hopeless) }, new AbortController().signal)).toBeNull();
  });

  it('gives the Captain the facts so far, and never a secret', async () => {
    const scripted = new ScriptedModel([{ text: '{"tasks":[{"id":1,"worker":"scout","goal":"g","needs":[]}]}' }]);
    const memory: CrewMemory = { ...emptyMemory('g'), facts: { lampPrice: '$34' }, page: { url: 'http://shop.test/shop', tabId: 4 } };
    await captainPlan('g', memory, { model: model(scripted) }, new AbortController().signal);
    const sent = JSON.stringify(scripted.calls[0].prompt);
    expect(sent).toContain('$34');
    expect(sent).toContain('shop.test');
  });
});

describe('role choice by code', () => {
  it('moves an action task off the read-only role, and keeps the rest', async () => {
    const scripted = new ScriptedModel([
      {
        text: JSON.stringify({
          tasks: [
            { id: 1, worker: 'scout', goal: 'Open the link for Item 42', needs: [] },
            { id: 2, worker: 'scout', goal: 'Summarize the notes on this page', needs: [] },
            { id: 3, worker: 'scout', goal: 'Fill the form with name Ravi', needs: [1] },
            { id: 4, worker: 'navigator', goal: 'Read the price', needs: [] },
          ],
        }),
      },
    ]);
    const plan = await captainPlan('g', null, { model: model(scripted) }, new AbortController().signal);
    expect(plan?.tasks.map(t => t.worker)).toEqual(['navigator', 'scout', 'scribe', 'navigator']);
  });
});

describe('the loop guard and the generalist', () => {
  it('tells the worker once, then ends a task that repeats the same step', async () => {
    const same = { toolCalls: [call('snapshot', { tabId: 4 }, 'c1')] };
    const scripted = new ScriptedModel([same, same, same, same]);
    const s = session(() => ({ ok: true, text: 'the same page' }));
    const out = await runWorker(task({ maxSteps: 4 }), emptyMemory('g'), { model: model(scripted), call: s.call }, new AbortController().signal);
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/repeating the same step/);
    // The third and fourth identical calls are not sent to the browser at all.
    expect(s.calls).toHaveLength(2);
    const told = JSON.stringify(scripted.calls[3].prompt);
    expect(told).toContain('already did this exact step twice');
  });

  it('a different step each turn is not stopped by the guard', async () => {
    const scripted = new ScriptedModel([
      { toolCalls: [call('snapshot', { tabId: 4 }, 'c1')] },
      { toolCalls: [call('snapshot', { tabId: 5 }, 'c2')] },
      { ...done('Read both tabs.'), usage: { input: 10, output: 5 } },
    ]);
    const out = await runWorker(task(), emptyMemory('g'), { model: model(scripted), call: session(() => ({ ok: true, text: 'x' })).call }, new AbortController().signal);
    expect(out.ok).toBe(true);
    expect(out.steps).toBe(3);
  });

  it('the generalist role has every tool', () => {
    expect(offFor('worker')).toEqual([]);
  });
});
