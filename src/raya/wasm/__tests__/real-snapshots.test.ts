// Parity on real pages, not synthetic ones: the same snapshots, both paths, the same text.
import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { applyBudget, assignRefs, buildFrameTree, renderLines } from '@src/browser-control/core/perception/outline';
import type { FrameCapture } from '@src/browser-control/core/perception/capture';
import { makeCore } from '../core';

const BUDGET = 12_000;
const DIR = 'tests/fixtures/snapshots';

function typescriptPass(frame: FrameCapture, budget: number) {
  const roots = buildFrameTree(frame);
  let n = 0;
  assignRefs(roots, () => `n${++n}`);
  const lines = renderLines(roots);
  const cut = applyBudget(lines, budget);
  return { text: cut.lines.map(l => l.text).join('\n'), cutLines: cut.cutLines, refs: n };
}

it('agrees with the TypeScript path on every captured page', async () => {
  const { instance } = await WebAssembly.instantiate(readFileSync('public/raya-core.wasm'), {});
  const core = makeCore(instance.exports as never);
  for (const file of readdirSync(DIR).filter(f => f.endsWith('.json'))) {
    const frame = JSON.parse(readFileSync(`${DIR}/${file}`, 'utf8')) as FrameCapture;
    const t0 = performance.now();
    const ts = typescriptPass(frame, BUDGET);
    const tsMs = performance.now() - t0;
    const json = JSON.stringify(frame);
    const med = (run: () => void) => { run(); const t: number[] = []; for (let i=0;i<3;i++){const s=performance.now();run();t.push(performance.now()-s);} t.sort((a,b)=>a-b); return t[1]; };
    const t1 = performance.now();
    const rust = core.perceive(frame, BUDGET);
    const rustMs = performance.now() - t1;
    const rustTextMs = med(() => core.perceiveText(json, BUDGET));
    const tsMedian = med(() => typescriptPass(frame, BUDGET));
    expect(rust, file).not.toBeNull();
    expect(rust!.text, `${file}: text`).toBe(ts.text);
    expect(rust!.cutLines, `${file}: cut lines`).toBe(ts.cutLines);
    console.log(`REAL ${file} nodes ${frame.nodes.length} kb ${Math.round(json.length/1024)} | ts ${tsMedian.toFixed(0)}ms | rust-obj ${rustMs.toFixed(0)}ms | rust-text ${rustTextMs.toFixed(0)}ms | lines ${ts.text.split('\n').length} chars ${ts.text.length}`);
  }
}, 180_000);
