import { describe, expect, it } from 'vitest';
import { type CrewMemory, emptyMemory, looksSecret, overLimit, putFact, sliceFor, STEP_LIMIT, type Task } from '../memory';
import { lookout } from '../lookout';
import { needsConfirm, parseTasks, ROLE_TOOLS } from '../roles';
import { blocked, checkTasks, type Deps, ready, runQueue, type WorkerResult } from '../bosun';

const task = (id: number, worker: Task['worker'], needs: number[] = []): Task => ({ id, worker, goal: `g${id}`, needs, status: 'todo', tries: 0, maxSteps: 4, result: null });
const mem = (tasks: Task[]): CrewMemory => ({ ...emptyMemory('goal'), tasks });
const ok = (r = 'ok'): WorkerResult => ({ ok: true, result: r, steps: 1, tokens: 100 });
const deps = (over: Partial<Deps> = {}): Deps & { saves: number } => {
  const d = {
    saves: 0,
    runWorker: async () => ok(),
    lookout: async () => true,
    captainReplan: async () => [],
    save: () => { d.saves++; },
    confirm: async () => true,
    needsConfirm: () => false,
    ...over,
  };
  return d as Deps & { saves: number };
};
const sig = () => new AbortController().signal;

describe('session memory', () => {
  it('refuses secrets', () => {
    expect(looksSecret('my password is hunter2')).toBe(true);
    expect(looksSecret('AIzaSyA1234567890123456789012345')).toBe(true);
    expect(() => putFact(emptyMemory('g'), 'k', 'Bearer abc')).toThrow();
    expect(putFact(emptyMemory('g'), 'price', '$34').facts.price).toBe('$34');
  });
  it('gives each role only its slice; the step limit is 15', () => {
    const m = mem([task(1, 'scout'), task(2, 'scribe')]);
    expect(sliceFor(m, 'scribe').tasks.map(t => t.id)).toEqual([2]);
    expect(overLimit({ ...m, stepCount: STEP_LIMIT })).toBe(true);
  });
});

describe('lookout', () => {
  it('decides by code', () => {
    expect(lookout({ urlIncludes: '/cart' }, { url: 'http://x/cart', text: '' }).verdict).toBe('pass');
    expect(lookout({ urlIncludes: '/cart' }, { url: 'http://x/shop', text: '' }).verdict).toBe('fail');
    expect(lookout({ textPresent: 'thanks' }, { url: '', text: 'Thanks!' }).verdict).toBe('pass');
    expect(lookout({}, { url: '', text: '' }).verdict).toBe('unsure');
  });
});

describe('roles', () => {
  it('captain has no browser tools; confirm words are caught', () => {
    expect(ROLE_TOOLS.captain).toEqual([]);
    expect(needsConfirm('delete the draft')).toBe(true);
    expect(needsConfirm('read the price')).toBe(false);
  });
  it('parses tasks and rejects bad ones', () => {
    expect(parseTasks('{"tasks":[{"id":1,"worker":"scout","goal":"read","needs":[]},{"id":2,"worker":"scribe","goal":"type","needs":[1]}]}')).toHaveLength(2);
    expect(parseTasks('nope')).toBeNull();
    expect(parseTasks('{"tasks":[{"id":1,"worker":"boss","goal":"x"}]}')).toBeNull();
    expect(parseTasks('{"tasks":[{"id":1,"worker":"scout","goal":"a","needs":[2]},{"id":2,"worker":"scout","goal":"b","needs":[1]}]}')).toBeNull();
  });
});

describe('bosun', () => {
  it('finds ready tasks and cycles', () => {
    const m = mem([task(1, 'scout'), task(2, 'scout'), task(3, 'scribe', [1, 2])]);
    expect(ready(m).map(t => t.id)).toEqual([1, 2]);
    expect(checkTasks([task(1, 'scout', [2]), task(2, 'scout', [1])])).toMatch(/circle/);
    expect(blocked(mem([{ ...task(1, 'scout'), status: 'failed' }, task(2, 'scout', [1])]))).toBe(true);
  });
  it('runs dependencies in order and independent tasks in parallel', async () => {
    const order: string[] = [];
    let live = 0, peak = 0;
    const d = deps({
      runWorker: async t => {
        live++; peak = Math.max(peak, live); order.push(`start${t.id}`);
        await new Promise(r => setTimeout(r, 10));
        live--; order.push(`end${t.id}`);
        return ok(`r${t.id}`);
      },
    });
    const out = await runQueue(mem([task(1, 'scout'), task(2, 'scout'), task(3, 'scribe', [1, 2])]), d, sig());
    expect(out.state).toBe('done');
    expect(peak).toBe(2);
    expect(order.indexOf('start3')).toBeGreaterThan(order.indexOf('end1'));
    expect(order.indexOf('start3')).toBeGreaterThan(order.indexOf('end2'));
    expect(d.saves).toBeGreaterThan(5); // state is saved after every change
    expect(out.tokens).toBe(300);
  });
  it('respects the parallel cap', async () => {
    let live = 0, peak = 0;
    const d = deps({ runWorker: async () => { live++; peak = Math.max(peak, live); await new Promise(r => setTimeout(r, 5)); live--; return ok(); } });
    await runQueue(mem([task(1, 'scout'), task(2, 'scout'), task(3, 'scout'), task(4, 'scout')]), d, sig(), { maxParallel: 1, maxSteps: 15, maxTokens: 9999 });
    expect(peak).toBe(1);
  });
  it('does not release the next task until the Lookout passes; two failures go to the Captain', async () => {
    let asked = 0;
    const d = deps({
      lookout: async t => t.id !== 1,
      captainReplan: async failed => { asked++; return [task(failed.id, 'scribe')]; },
    });
    const m = mem([task(1, 'scout'), task(2, 'scribe', [1])]);
    const out = await runQueue(m, d, sig());
    expect(asked).toBeGreaterThan(0);
    expect(out.memory.tasks.find(t => t.id === 2)?.status).not.toBe('done');
  });
  it('stops at the step limit and on cancel', async () => {
    const many = Array.from({ length: 20 }, (_, i) => task(i + 1, 'scout', i ? [i] : []));
    const out = await runQueue(mem(many), deps(), sig());
    expect(out.state).toBe('limit');
    expect(out.memory.stepCount).toBe(15);
    const ac = new AbortController();
    const d = deps({ runWorker: async () => { ac.abort(); return ok(); } });
    const c = await runQueue(mem([task(1, 'scout'), task(2, 'scout', [1])]), d, ac.signal);
    expect(c.state).toBe('cancelled');
    expect(c.memory.tasks.every(t => t.status === 'cancelled')).toBe(true);
  });
  it('stops at the token cap', async () => {
    const d = deps({ runWorker: async () => ({ ...ok(), tokens: 600 }) });
    const out = await runQueue(mem([task(1, 'scout'), task(2, 'scout', [1]), task(3, 'scout', [2])]), d, sig(), { maxParallel: 2, maxSteps: 15, maxTokens: 1000 });
    expect(out.state).toBe('limit');
  });
  it('asks before a risky task and cancels it on no', async () => {
    const d = deps({ needsConfirm: t => t.id === 1, confirm: async () => false });
    const out = await runQueue(mem([task(1, 'scribe')]), d, sig());
    expect(out.memory.tasks[0].status).toBe('cancelled');
  });
  it('a worker that throws is retried, not fatal', async () => {
    let n = 0;
    const d = deps({ runWorker: async () => { if (n++ === 0) throw new Error('boom'); return ok(); } });
    const out = await runQueue(mem([task(1, 'scout')]), d, sig());
    expect(out.state).toBe('done');
  });
});
