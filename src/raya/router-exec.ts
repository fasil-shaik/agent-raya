// Runs a Route from router.ts with plain Chrome calls. No model, no debugger, no API key. The URL policy applies:
// dangerous schemes never reach here (the router only builds http and https), and the user's blocked sites are refused.
import { isBlockedSite, isUrlAllowed } from '@src/browser-control';
import type { Route } from './router';

/** Waits for a tab to finish loading, so the next step (or the AI) starts from the page that was reached. */
async function waitLoaded(tabId: number, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  await new Promise(r => setTimeout(r, 200));
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId).catch(() => undefined);
    if (!tab || tab.status === 'complete') return;
    await new Promise(r => setTimeout(r, 150));
  }
}

/** A step in plain words, for the note the AI gets and for the chat. */
export function describeRoute(route: Route): string {
  switch (route.kind) {
    case 'navigate':
      return `opened ${hostOf(route.url)}${route.newTab ? ' in a new tab' : ''}`;
    case 'search':
      return `searched ${route.engine} for "${route.query}"`;
    case 'back':
      return 'went back';
    case 'forward':
      return 'went forward';
    case 'reload':
      return 'reloaded the page';
    case 'new_tab':
      return 'opened a new tab';
    case 'close_tab':
      return 'closed the tab';
    case 'next_tab':
      return 'switched to the next tab';
    case 'prev_tab':
      return 'switched to the previous tab';
    case 'switch_tab':
      return `switched to tab ${route.index}`;
  }
}

export interface RouteResult {
  ok: boolean;
  message: string;
  /** The tab the user is on after this step (it changes when a step opens or switches tabs). */
  tabId?: number;
}

async function neighbour(tabId: number, step: 1 | -1 | number, absolute = false): Promise<chrome.tabs.Tab | undefined> {
  const tab = await chrome.tabs.get(tabId);
  const tabs = (await chrome.tabs.query({ windowId: tab.windowId })).sort((a, b) => a.index - b.index);
  if (absolute) return tabs[step - 1];
  const at = tabs.findIndex(t => t.id === tabId);
  if (at < 0 || tabs.length < 2) return undefined;
  return tabs[(at + step + tabs.length) % tabs.length];
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export async function runRoute(route: Route, tabId: number, blocked: readonly string[]): Promise<RouteResult> {
  try {
    switch (route.kind) {
      case 'navigate':
      case 'search': {
        if (!isUrlAllowed(route.url, [], []) || isBlockedSite(route.url, blocked)) {
          return { ok: false, message: `I did not open ${hostOf(route.url)}: that site is blocked in your Raya settings.` };
        }
        let at = tabId;
        if (route.newTab) {
          const created = await chrome.tabs.create({ url: route.url });
          if (created.id !== undefined) {
            at = created.id;
            await waitLoaded(created.id);
          }
        } else {
          await chrome.tabs.update(tabId, { url: route.url });
          await waitLoaded(tabId);
        }
        return {
          ok: true,
          tabId: at,
          message:
            route.kind === 'search'
              ? `Searched ${route.engine} for "${route.query}". Done by code, no AI used.`
              : `Opened ${hostOf(route.url)}${route.newTab ? ' in a new tab' : ''}. Done by code, no AI used.`,
        };
      }
      case 'back':
        await chrome.tabs.goBack(tabId);
        await waitLoaded(tabId);
        return { ok: true, message: 'Went back. Done by code, no AI used.' };
      case 'forward':
        await chrome.tabs.goForward(tabId);
        await waitLoaded(tabId);
        return { ok: true, message: 'Went forward. Done by code, no AI used.' };
      case 'reload':
        await chrome.tabs.reload(tabId);
        await waitLoaded(tabId);
        return { ok: true, message: 'Reloaded the page. Done by code, no AI used.' };
      case 'new_tab': {
        const created = await chrome.tabs.create({});
        return { ok: true, tabId: created.id, message: 'Opened a new tab. Done by code, no AI used.' };
      }
      case 'close_tab':
        await chrome.tabs.remove(tabId);
        return { ok: true, message: 'Closed the tab. Done by code, no AI used.' };
      case 'next_tab':
      case 'prev_tab': {
        const t = await neighbour(tabId, route.kind === 'next_tab' ? 1 : -1);
        if (t?.id === undefined) return { ok: false, message: 'There is no other tab in this window.' };
        await chrome.tabs.update(t.id, { active: true });
        return { ok: true, tabId: t.id, message: 'Switched tab. Done by code, no AI used.' };
      }
      case 'switch_tab': {
        const t = await neighbour(tabId, route.index, true);
        if (t?.id === undefined) return { ok: false, message: `This window has no tab ${route.index}.` };
        await chrome.tabs.update(t.id, { active: true });
        return { ok: true, tabId: t.id, message: `Switched to tab ${route.index}. Done by code, no AI used.` };
      }
    }
  } catch (error) {
    return { ok: false, message: `That did not work: ${(error as Error).message}` };
  }
}
