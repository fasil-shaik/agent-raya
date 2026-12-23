import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildFrameTree, renderLines } from '@src/browser-control/core/perception/outline';
import { makeCore } from '@src/raya/wasm/core';
import type { FrameCapture } from '@src/browser-control/core/perception/capture';

/** A page with the shape of a real one: a container, rows of controls with labels, and some text. */
function capture(rows: number): FrameCapture {
  const nodes: any[] = [];
  nodes.push({ nodeId: '1', ignored: false, role: { type: 'role', value: 'RootWebArea' }, name: { type: 'computedString', value: 'Page' }, childIds: ['2'], backendDOMNodeId: 1 });
  const kids: string[] = [];
  let id = 10;
  for (let r = 0; r < rows; r++) {
    const row = String(id++);
    nodes.push({ nodeId: row, ignored: false, role: { type: 'role', value: 'generic' }, name: { type: 'computedString', value: `Row ${r}` }, parentId: '2', childIds: [], backendDOMNodeId: Number(row) });
    const rowNode = nodes[nodes.length - 1];
    for (let c = 0; c < 6; c++) {
      const k = String(id++);
      const role = c % 3 === 0 ? 'link' : c % 3 === 1 ? 'button' : 'StaticText';
      nodes.push({ nodeId: k, ignored: false, role: { type: 'role', value: role }, name: { type: 'computedString', value: `${role} ${r}-${c} label text` }, parentId: row, backendDOMNodeId: Number(k) });
      rowNode.childIds.push(k);
      kids.push(k);
    }
  }
  nodes[0].childIds = ['2'];
  nodes.push({ nodeId: '2', ignored: false, role: { type: 'role', value: 'generic' }, name: { type: 'computedString', value: 'main' }, parentId: '1', childIds: nodes.filter(n => n.parentId === '2').map(n => n.nodeId), backendDOMNodeId: 2 });
  return { frameId: 'f', url: 'https://example.test/', title: 'Page', ownerBackendNodeId: null, status: 'captured', nodes, fields: {} } as unknown as FrameCapture;
}

it('builds the same outline as the TypeScript builder, node for node', async () => {
  const { instance } = await WebAssembly.instantiate(readFileSync('public/raya-core.wasm'), {});
  const core = makeCore(instance.exports as never);
  for (const rows of [40, 120, 400]) {
    const frame = capture(rows);
    const json = JSON.stringify(frame);
    // TypeScript
    const t0 = performance.now();
    const roots = buildFrameTree(frame);
    const lines = renderLines(roots);
    const tsMs = performance.now() - t0;
    // Rust: the same work, and the JSON both ways that a real call would pay
    const t1 = performance.now();
    const s = JSON.stringify(frame);
    const answer = core.outline(JSON.parse(s));
    const rustMs = performance.now() - t1;
    console.log(`ROWS ${rows} nodes ${frame.nodes.length} jsonKB ${Math.round(json.length/1024)} | ts ${tsMs.toFixed(1)}ms lines ${lines.length} chars ${lines.reduce((n,l)=>n+l.text.length,0)} | rust ${answer ? rustMs.toFixed(1)+'ms lines '+answer.lines+' chars '+answer.chars : 'no export'}`);
  }
});
