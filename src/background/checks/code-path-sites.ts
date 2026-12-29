// The by-code path on real sites, with no model in it: every step is a layer call, so a failure here is ours.
import { defineCheck } from './registry';
import { sleep, waitForLoad } from './helpers';
import { attach } from '../spike-session';

type Step = { name: string; route: unknown; note?: string };

/**
 * The steps each site gets. They are routes, not prose: this check measures what the by-code path can do on a real
 * page, so it must go through the same code the panel uses when it answers without the model.
 */
function github(): Step[] {
  return [
    { name: 'open github.com', route: { kind: 'navigate', url: 'https://github.com/', newTab: false } },
    { name: 'click the search button', route: { kind: 'click_text', text: 'Search or jump to' } },
    { name: 'type the query into the search box', route: { kind: 'type_text', field: 'Search', text: 'agent-raya' } },
    { name: 'send the search', route: { kind: 'press_enter' } },
  ];
}

function gmail(): Step[] {
  return [
    { name: 'open mail.google.com', route: { kind: 'navigate', url: 'https://mail.google.com/', newTab: false } },
    { name: 'find the search box', route: { kind: 'type_text', field: 'Search mail', text: 'from:github' }, note: 'a signed-out browser lands on the Google sign-in page, so this is expected to miss here' },
  ];
}

defineCheck({
  name: 'code-path-sites',
  title: 'Code path on real sites',
  description: 'Runs the by-code routes against GitHub and Gmail with no model calls, and reports each step.',
  async run(args: Record<string, unknown> = {}) {
    const { routeCommand } = await import('@src/raya/router');
    const { runRoute } = await import('@src/raya/router-exec');
    const results: unknown[] = [];
    // With a url, the check runs one script instead: open it, type into a named field, press Enter. That is how the
    // guard against sending a payment or login form is proven.
    const script: [string, Step[]][] = args.url
      ? [
          [
            String(args.url),
            [
              { name: 'open the page', route: { kind: 'navigate', url: String(args.url), newTab: false } },
              { name: `type into "${String(args.field ?? 'Password')}"`, route: { kind: 'type_text', field: String(args.field ?? 'Password'), text: 'secret-value' } },
              { name: 'press Enter', route: { kind: 'press_enter' } },
            ],
          ],
        ]
      : [
          ['github', github()],
          ['gmail', gmail()],
        ];
    for (const [site, steps] of script) {
      // A real window, not the smallest one: GitHub hides its search button below about 1000 px, and a check run at
      // that size would be measuring the window, not the path.
      const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
      const tabId = tab.id!;
      await chrome.windows.update(tab.windowId, { width: 1440, height: 900 }).catch(() => undefined);
      await attach(tabId);
      const started = performance.now();
      const out: { step: string; ok: boolean | 'handover'; ms: number; detail: string }[] = [];
      for (const step of steps) {
        const t0 = performance.now();
        if (!step.route) {
          out.push({ step: step.name, ok: 'handover', ms: 0, detail: step.note ?? 'no route' });
          continue;
        }
        // The route is the by-code path's own decision: if it does not recognise the command, nothing is done by code.
        const recognised = typeof step.route === 'object' ? step.route : routeCommand(String(step.route));
        if (!recognised) {
          out.push({ step: step.name, ok: 'handover', ms: 0, detail: 'routeCommand did not recognise it' });
          continue;
        }
        try {
          const answer = await runRoute(recognised as never, tabId, []);
          out.push({ step: step.name, ok: answer.ok, ms: Math.round(performance.now() - t0), detail: String(answer.message ?? '').slice(0, 220) });
        } catch (error) {
          const e = error as { code?: string; message?: string };
          out.push({ step: step.name, ok: false, ms: Math.round(performance.now() - t0), detail: `${e.code ?? 'ERROR'} ${String(e.message ?? error).slice(0, 200)}` });
        }
        // Real pages build their header after the document; a check that acts 600 ms in is measuring its own impatience.
        await sleep(step.name.startsWith('open ') ? 2500 : 800);
      }
      results.push({ site, totalMs: Math.round(performance.now() - started), steps: out });
      await chrome.tabs.remove(tabId).catch(() => undefined);
    }
    return results;
  },
});
