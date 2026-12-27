// The by-code path on real sites, with no model in it: every step is a layer call, so a failure here is ours.
import { defineCheck } from './registry';
import { sleep, waitForLoad } from './helpers';
import { attach } from '../spike-session';

type Step = { name: string; run: (call: (tool: string, args?: Record<string, unknown>) => Promise<any>) => Promise<string> };

/** A ref the snapshot printed for a control whose text matches, or null. */
function refFor(snapshot: string, pattern: RegExp): string | null {
  const line = snapshot.split('\n').find(l => pattern.test(l));
  return line?.match(/\[(\w+)\]/)?.[1] ?? null;
}

function github(): Step[] {
  let searchRef: string | null = null;
  return [
    { name: 'navigate to github.com', run: async call => (await call('navigate', { url: 'https://github.com/' })).url ?? 'ok' },
    { name: 'snapshot the home page', run: async call => {
        const snap = await call('snapshot', {});
        const text = snap.page?.snapshot ?? '';
        searchRef = refFor(text, /search or jump to|"Search"/i);
        return `${text.split('\n').length} lines, search control ${searchRef ?? 'not found'} :: ${text.replace(/\n/g, ' | ').slice(0, 260)}`;
      } },
    { name: 'open the search box', run: async call => {
        if (!searchRef) throw new Error('no search control in the snapshot');
        await call('click', { target: { ref: searchRef }, intent: 'open search' });
        return 'clicked';
      } },
    { name: 'type the query', run: async call => {
        const snap = await call('snapshot', {});
        const box = refFor(snap.page?.snapshot ?? '', /textbox|searchbox/i);
        if (!box) throw new Error('no search field after opening it');
        await call('set', { target: { ref: box }, value: 'agent-raya', intent: 'search' });
        return `typed into ${box}`;
      } },
    { name: 'press Enter', run: async call => {
        await call('press', { key: 'Enter' });
        return 'sent';
      } },
    { name: 'snapshot the results', run: async call => {
        await sleep(1200);
        const snap = await call('snapshot', {});
        const text = snap.page?.snapshot ?? '';
        return `${text.split('\n').length} lines, agent-raya ${/agent-raya/i.test(text) ? 'present' : 'absent'}`;
      } },
    { name: 'open the repository', run: async call => {
        const snap = await call('snapshot', {});
        const link = refFor(snap.page?.snapshot ?? '', /link .*agent-raya/i);
        if (!link) throw new Error('no agent-raya link in the results');
        await call('click', { target: { ref: link }, intent: 'open the repository' });
        await sleep(1500);
        const after = await call('snapshot', {});
        return `landed on ${after.page?.url ?? 'unknown'}`;
      } },
  ];
}

function gmail(): Step[] {
  return [
    { name: 'navigate to mail.google.com', run: async call => (await call('navigate', { url: 'https://mail.google.com/' })).url ?? 'ok' },
    { name: 'snapshot the page', run: async call => {
        const snap = await call('snapshot', {});
        const text = snap.page?.snapshot ?? '';
        return `url ${snap.page?.url ?? '?'}, ${text.split('\n').length} lines, signed in ${/compose|inbox/i.test(text)}`;
      } },
    { name: 'find the search box', run: async call => {
        const snap = await call('snapshot', {});
        const text = snap.page?.snapshot ?? '';
        const box = refFor(text, /search/i);
        if (!box) throw new Error('no search control: the page is not a signed-in inbox');
        return `search control ${box}`;
      } },
  ];
}

defineCheck({
  name: 'code-path-sites',
  title: 'Code path on real sites',
  description: 'Runs the by-code path against GitHub and Gmail with no model calls, and reports each step.',
  async run() {
    const { session } = await (await import('../layer')).layer();
    // Every call needs the tab it acts on: the layer does not guess, and a page it was not given is not touched.
    let tabId = 0;
    const call = (tool: string, args: Record<string, unknown> = {}) => session.call(tool, { tabId, ...args } as never);
    const results: unknown[] = [];
    for (const [site, steps] of [['github', github()], ['gmail', gmail()]] as [string, Step[]][]) {
      const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
      tabId = tab.id!;
      // The layer acts on tabs it has attached to; without this every call answers about nothing.
      await attach(tabId);
      const started = performance.now();
      const out: { step: string; ok: boolean; ms: number; detail: string }[] = [];
      for (const step of steps) {
        const t0 = performance.now();
        try {
          const detail = await step.run(call);
          out.push({ step: step.name, ok: true, ms: Math.round(performance.now() - t0), detail: String(detail).slice(0, 200) });
        } catch (error) {
          const e = error as { code?: string; message?: string };
          out.push({ step: step.name, ok: false, ms: Math.round(performance.now() - t0), detail: `${e.code ?? 'ERROR'} ${String(e.message ?? error).slice(0, 200)}` });
          break;
        }
      }
      results.push({ site, totalMs: Math.round(performance.now() - started), steps: out });
      await chrome.tabs.remove(tabId).catch(() => undefined);
    }
    return results;
  },
});
