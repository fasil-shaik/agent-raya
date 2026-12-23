// The Rust core against the TypeScript rule: the same calls, the same decisions, the same state.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Guards } from '@src/agent/guards';
import type { Result } from '@src/browser-control';
import { loadCore, makeCore } from '../core';
import type { Core } from '../core';

async function loadBuiltCore(): Promise<Core> {
  const bytes = readFileSync('public/raya-core.wasm');
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return makeCore(instance.exports as never);
}

type Call = { tool: string; args: Record<string, unknown>; result?: Result; isError?: boolean };

const CASES: Record<string, Call[]> = {
  'one ordinary call': [{ tool: 'click', args: { ref: 'n1' }, result: { ok: true } as Result }],
  'the same call three times': [
    { tool: 'click', args: { ref: 'n1' }, result: { ok: true } as Result },
    { tool: 'click', args: { ref: 'n1' }, result: { ok: true } as Result },
    { tool: 'click', args: { ref: 'n1' }, result: { ok: true } as Result },
  ],
  'five errors in a row': Array.from({ length: 5 }, () => ({ tool: 'click', args: { ref: 'n2' }, isError: true })),
  'a click that does nothing, three times': Array.from({ length: 3 }, () => ({
    tool: 'click',
    args: { target: { ref: 'n3' } },
    result: { ok: true, receipt: { effect: { verdict: 'none', signals: ['no change'] }, postcondition: { status: 'unmet' } } } as unknown as Result,
  })),
  'a different intent does not make it a different call': [
    { tool: 'click', args: { ref: 'n4', intent: 'one' }, result: { ok: true } as Result },
    { tool: 'click', args: { ref: 'n4', intent: 'two' }, result: { ok: true } as Result },
    { tool: 'click', args: { ref: 'n4', intent: 'three' }, result: { ok: true } as Result },
  ],
};

describe('the Rust core', () => {
  it('decides every case exactly as the TypeScript rule does', async () => {
    const core = await loadBuiltCore();
    for (const [name, calls] of Object.entries(CASES)) {
      const ts = new Guards();
      let state: unknown = structuredClone(ts.state);
      for (const call of calls) {
        const expected = ts.record(call.tool, call.args, call.result, call.isError === true);
        const answer = core.guardRecord({ state: structuredClone(state), tool: call.tool, args: call.args, result: call.result ?? null, isError: call.isError === true });
        expect(answer, name).not.toBeNull();
        expect(answer!.verdict, name).toEqual(expected);
        expect(answer!.state, name).toEqual(ts.state);
        state = answer!.state;
      }
    }
  });

  it('comes back with an error, not a crash, on a request it cannot read', async () => {
    const core = await loadBuiltCore();
    // A state the Rust side cannot deserialize: it answers with null rather than throwing at the caller.
    expect(core.guardRecord({ state: { nonsense: true }, tool: 'click', args: {}, result: null, isError: false })).toBeNull();
  });

  it('gives up quietly when the file cannot be loaded, so the TypeScript rule still decides', async () => {
    const originalChrome = globalThis.chrome;
    const originalFetch = globalThis.fetch;
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { getURL: () => 'chrome-extension://test/raya-core.wasm' },
      storage: { local: { set: async () => undefined } },
    };
    globalThis.fetch = (async () => ({ ok: false })) as unknown as typeof fetch;
    try {
      expect(await loadCore()).toBeNull();
    } finally {
      globalThis.chrome = originalChrome;
      globalThis.fetch = originalFetch;
    }
  });
});
