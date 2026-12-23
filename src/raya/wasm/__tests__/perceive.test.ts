// The perception pass in one crossing against the four TypeScript passes it replaces: same text, then the timing.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { applyBudget, assignRefs, buildFrameTree, renderLines } from '@src/browser-control/core/perception/outline';
import type { FrameCapture } from '@src/browser-control/core/perception/capture';
import { makeCore } from '../core';

/** A page with the shape of a real one: rows of controls, labels and text, and enough of them to matter. */
function capture(rows: number): FrameCapture {
  const nodes: any[] = [
    { nodeId: '1', ignored: false, role: { type: 'role', value: 'RootWebArea' }, name: { type: 'computedString', value: 'Page' }, childIds: ['2'], backendDOMNodeId: 1 },
  ];
  const mainKids: string[] = [];
  let id = 10;
  for (let r = 0; r < rows; r++) {
    const row = String(id++);
    const rowNode = {
      nodeId: row,
      ignored: false,
      role: { type: 'role', value: 'generic' },
      name: { type: 'computedString', value: `Row ${r}` },
      parentId: '2',
      childIds: [] as string[],
      backendDOMNodeId: Number(row),
    };
    nodes.push(rowNode);
    mainKids.push(row);
    for (let c = 0; c < 6; c++) {
      const k = String(id++);
      const role = c % 3 === 0 ? 'link' : c % 3 === 1 ? 'button' : 'StaticText';
      nodes.push({ nodeId: k, ignored: false, role: { type: 'role', value: role }, name: { type: 'computedString', value: `${role} ${r}-${c} label text` }, parentId: row, backendDOMNodeId: Number(k) });
      rowNode.childIds.push(k);
    }
  }
  nodes.push({ nodeId: '2', ignored: false, role: { type: 'role', value: 'generic' }, name: { type: 'computedString', value: 'main' }, parentId: '1', childIds: mainKids, backendDOMNodeId: 2 });
  return { frameId: 'f', url: 'https://example.test/', title: 'Page', ownerBackendNodeId: null, status: 'captured', nodes, fields: {} } as unknown as FrameCapture;
}

/** The TypeScript path as the run does it: tree, refs, lines, budget. */
function typescriptPass(frame: FrameCapture, budget: number) {
  const roots = buildFrameTree(frame);
  let n = 0;
  assignRefs(roots, () => `n${++n}`);
  const lines = renderLines(roots);
  const cut = applyBudget(lines, budget);
  return { text: cut.lines.map(l => l.text).join('\n'), lines: cut.lines.length, cutLines: cut.cutLines, cutRefs: cut.cutRefs };
}

it('gives the same text as the TypeScript passes, and says how long each takes', async () => {
  const { instance } = await WebAssembly.instantiate(readFileSync('public/raya-core.wasm'), {});
  const core = makeCore(instance.exports as never);
  const budget = 12_000;
  /** Median of five runs after one warm-up, so a cold JIT does not decide the answer. */
  const median = (run: () => void) => {
    run();
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      run();
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    return times[2];
  };
  for (const rows of [40, 120, 400]) {
    const frame = capture(rows);
    const frameJson = JSON.stringify(frame);
    const jsonKB = Math.round(frameJson.length / 1024);
    const ts = typescriptPass(frame, budget);
    const rust = core.perceive(frame, budget);
    const raw = core.perceiveText(frameJson, budget);
    expect(rust, `${rows} rows`).not.toBeNull();
    expect(rust!.text, `${rows} rows`).toBe(ts.text);
    expect(raw!.text, `${rows} rows raw`).toBe(ts.text);
    expect(rust!.cutLines).toBe(ts.cutLines);
    const tsMs = median(() => typescriptPass(frame, budget));
    const rustMs = median(() => core.perceive(frame, budget));
    const rawMs = median(() => core.perceiveText(frameJson, budget));
    console.log(
      `PASS rows ${rows} nodes ${frame.nodes.length} jsonKB ${jsonKB} | ts ${tsMs.toFixed(1)}ms | rust-object ${rustMs.toFixed(1)}ms | rust-text ${rawMs.toFixed(1)}ms | lines ${ts.lines} chars ${ts.text.length}`,
    );
  }
});
