// Runs a Route from router.ts with plain Chrome calls. No model, no debugger, no API key. The URL policy applies:
// dangerous schemes never reach here (the router only builds http and https), and the user's blocked sites are refused.
import { isBlockedSite, isUrlAllowed } from '@src/browser-control';
import { copyText } from '@src/extension/downloads';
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
    case 'scroll':
      return route.to === 'top' || route.to === 'bottom' ? `scrolled to the ${route.to}` : `scrolled ${route.to}`;
    case 'media':
      return route.action === 'pause' ? 'paused the video' : 'played the video';
    case 'mute':
      return route.on ? 'muted the tab' : 'unmuted the tab';
    case 'copy_url':
      return 'copied the page address';
    case 'click_text':
      return `clicked "${route.text}"`;
    case 'type_text':
      return `typed into "${route.field}"`;
    case 'press_enter':
      return 'pressed Enter';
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

/** Runs a small function in the page and its frames. Refused on pages the URL policy or the user's blocked list keep out. */
async function inPage<R>(
  tabId: number,
  blocked: readonly string[],
  func: (...args: never[]) => R,
  args: unknown[] = [],
  allFrames = false,
): Promise<{ ok: true; results: R[] } | { ok: false; message: string }> {
  const tab = await chrome.tabs.get(tabId);
  const url = tab.url ?? '';
  if (!/^https?:/i.test(url) || !isUrlAllowed(url, [], []) || isBlockedSite(url, blocked)) {
    return { ok: false, message: 'I cannot do that on this page: it is a browser page or a site blocked in your Raya settings.' };
  }
  const out = await chrome.scripting.executeScript({
    target: { tabId, allFrames },
    func: func as (...a: unknown[]) => R,
    args,
  });
  return { ok: true, results: out.map(r => r.result as R) };
}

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
      case 'scroll': {
        const r = await inPage(
          tabId,
          blocked,
          (to: string) => {
            const doc = document.scrollingElement || document.documentElement;
            let el: Element = doc;
            // A page whose main area scrolls inside a box (not the window): use the largest box that scrolls.
            if (doc.scrollHeight <= doc.clientHeight + 4) {
              let best = 0;
              for (const e of Array.from(document.querySelectorAll('*'))) {
                const st = getComputedStyle(e);
                if (/(auto|scroll)/.test(st.overflowY) && e.scrollHeight > e.clientHeight + 4) {
                  const area = e.clientWidth * e.clientHeight;
                  if (area > best) {
                    best = area;
                    el = e;
                  }
                }
              }
            }
            const step = Math.max(200, Math.round(el.clientHeight * 0.8));
            const before = el.scrollTop;
            if (to === 'top') el.scrollTo({ top: 0 });
            else if (to === 'bottom') el.scrollTo({ top: el.scrollHeight });
            else el.scrollBy({ top: to === 'down' ? step : -step });
            return { moved: el.scrollTop !== before };
          },
          [route.to],
        );
        if (!r.ok) return { ok: false, message: r.message };
        const moved = r.results[0]?.moved;
        return {
          ok: true,
          message: moved
            ? `${route.to === 'top' || route.to === 'bottom' ? `Scrolled to the ${route.to}` : `Scrolled ${route.to}`}. Done by code, no AI used.`
            : `The page did not move${route.to === 'down' || route.to === 'bottom' ? ': it may already be at the bottom' : route.to === 'up' || route.to === 'top' ? ': it may already be at the top' : ''}.`,
        };
      }
      case 'media': {
        const r = await inPage(
          tabId,
          blocked,
          (action: string) => {
            const all = Array.from(document.querySelectorAll('video, audio')) as HTMLMediaElement[];
            let n = 0;
            for (const m of all) {
              if (action === 'pause' && !m.paused) {
                m.pause();
                n++;
              } else if (action === 'play' && m.paused && m.readyState > 0 && m.duration > 0) {
                void m.play().catch(() => undefined);
                n++;
              }
            }
            return { found: all.length, changed: n };
          },
          [route.action],
          true,
        );
        if (!r.ok) return { ok: false, message: r.message };
        const found = r.results.reduce((a, x) => a + (x?.found ?? 0), 0);
        const changed = r.results.reduce((a, x) => a + (x?.changed ?? 0), 0);
        if (!found) return { ok: false, message: 'I found no video or audio on this page.' };
        if (!changed) return { ok: true, message: route.action === 'pause' ? 'Nothing was playing.' : 'Nothing needed to start: it is already playing, or not ready.' };
        return { ok: true, message: `${route.action === 'pause' ? 'Paused' : 'Played'} the video. Done by code, no AI used.` };
      }
      case 'mute':
        await chrome.tabs.update(tabId, { muted: route.on });
        return { ok: true, message: `${route.on ? 'Muted' : 'Unmuted'} the tab. Done by code, no AI used.` };
      case 'click_text': {
        const found = await inPage(
          tabId,
          blocked,
          (needle: string) => {
            const norm = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
            const want = norm(needle);
            const nameOf = (el: Element): string => {
              const aria = norm(el.getAttribute('aria-label'));
              if (aria) return aria;
              const text = norm((el as HTMLElement).innerText);
              if (text) return text;
              const title = norm(el.getAttribute('title'));
              if (title) return title;
              const value = norm((el as HTMLInputElement).value);
              return value;
            };
            const candidates = Array.from(
              document.querySelectorAll('a, button, [role="button"], input[type="submit"], input[type="button"], summary'),
            ).filter(el => {
              const box = el.getBoundingClientRect();
              if (box.width < 1 || box.height < 1) return false;
              const style = getComputedStyle(el as HTMLElement);
              return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
            });
            let hits = candidates.filter(el => nameOf(el) === want);
            // A real site rarely names a control exactly what a person calls it: GitHub's search button is
            // "Search or jump to, type / to search". When nothing matches exactly, one control that starts with the
            // words, or failing that contains them, is that control; two or more stay ambiguous and go to the AI.
            if (hits.length === 0) {
              const prefixed = candidates.filter(el => nameOf(el).startsWith(want));
              const partial = prefixed.length === 1 ? prefixed : candidates.filter(el => nameOf(el).includes(want));
              if (partial.length === 1) hits = partial;
              else if (prefixed.length > 1 || partial.length > 1) return { count: (prefixed.length > 1 ? prefixed : partial).length };
            }
            if (hits.length !== 1) return { count: hits.length };
            const target = hits[0] as HTMLElement;
            // A control that submits a form is never clicked by code: the confirmation gate lives on the AI path, and a
            // code click here would send the form with no card and no mode check. It goes to the AI instead.
            const tag = target.tagName.toLowerCase();
            const type = (target.getAttribute('type') ?? '').toLowerCase();
            const submits =
              (tag === 'button' && (type === 'submit' || (type === '' && !!target.closest('form')))) ||
              (tag === 'input' && (type === 'submit' || type === 'image'));
            if (submits) return { count: 1, blocked: 'submit' };
            target.click();
            return { count: 1 };
          },
          [route.text],
        );
        if (!found.ok) return { ok: false, message: found.message };
        const count = found.results[0]?.count ?? 0;
        if (found.results[0]?.blocked === 'submit')
          return {
            ok: false,
            message: `"${route.text}" submits a form, so it needs the AI and its confirmation before anything is sent.`,
          };
        if (count === 1) return { ok: true, message: `Clicked "${route.text}". Done by code, no AI used.` };
        return {
          ok: false,
          message:
            count === 0
              ? `Nothing on the page is named "${route.text}", so this needs the AI.`
              : `${count} things on the page are named "${route.text}", so this needs the AI.`,
        };
      }
      case 'type_text': {
        const typed = await inPage(
          tabId,
          blocked,
          (args: { value: string; field: string }) => {
            const norm = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
            const want = norm(args.field);
            const labelOf = (el: Element): string => {
              const direct = norm(el.getAttribute('aria-label')) || norm(el.getAttribute('placeholder')) || norm(el.getAttribute('name'));
              if (direct) return direct;
              const id = el.getAttribute('id');
              if (id) {
                const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
                if (label) return norm(label.textContent);
              }
              const wrapping = el.closest('label');
              return wrapping ? norm(wrapping.textContent) : '';
            };
            const fields = Array.from(
              document.querySelectorAll('input:not([type="hidden"]), textarea, [contenteditable="true"]'),
            ).filter(el => {
              const input = el as HTMLInputElement;
              if (input.disabled || input.readOnly) return false;
              const box = el.getBoundingClientRect();
              return box.width >= 1 && box.height >= 1;
            });
            let hits = fields.filter(el => labelOf(el) === want);
            // Same rule as a click: a field named with more words than the person used is still that field, as long
            // as exactly one field starts with (or, failing that, contains) what was asked for.
            if (hits.length === 0) {
              const prefixed = fields.filter(el => labelOf(el).startsWith(want));
              const partial = prefixed.length === 1 ? prefixed : fields.filter(el => labelOf(el).includes(want));
              if (partial.length === 1) hits = partial;
              else if (prefixed.length > 1 || partial.length > 1) return { count: (prefixed.length > 1 ? prefixed : partial).length };
            }
            if (hits.length !== 1) return { count: hits.length };
            const el = hits[0] as HTMLInputElement;
            // A password, a card number, a code or a PIN is the user's step, never a code step: the AI path refuses these
            // with a hand-over card, and typing one here would skip that.
            const secret = /password|passwd|card|cvv|cvc|security code|one[- ]?time|otp|\bpin\b|ssn|social security/i;
            const looksSecret =
              (el.getAttribute('type') ?? '').toLowerCase() === 'password' ||
              secret.test(labelOf(el)) ||
              secret.test(el.getAttribute('autocomplete') ?? '');
            if (looksSecret) return { count: 1, blocked: 'secret' };
            el.focus();
            if (el.isContentEditable) {
              el.textContent = args.value;
            } else {
              // React and friends keep their own value: the native setter is what their listeners notice.
              const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
              if (setter) setter.call(el, args.value);
              else el.value = args.value;
            }
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return { count: 1 };
          },
          [{ value: route.text, field: route.field }],
        );
        if (!typed.ok) return { ok: false, message: typed.message };
        const count = typed.results[0]?.count ?? 0;
        if (typed.results[0]?.blocked === 'secret')
          return { ok: false, message: `"${route.field}" is a secret field, so typing there is your step, not Raya's.` };
        if (count === 1) return { ok: true, message: `Typed into "${route.field}". Done by code, no AI used.` };
        return {
          ok: false,
          message:
            count === 0
              ? `There is no field named "${route.field}", so this needs the AI.`
              : `${count} fields are named "${route.field}", so this needs the AI.`,
        };
      }
      case 'press_enter': {
        const sent = await inPage(
          tabId,
          blocked,
          () => {
            const active = document.activeElement as HTMLElement | null;
            const tag = active?.tagName.toLowerCase() ?? '';
            const editable = active?.isContentEditable === true;
            const field = tag === 'input' || tag === 'textarea' || editable;
            if (!active || !field) return { ok: false, reason: 'no field has the focus' };
            const input = active as HTMLInputElement;
            const form = input.form ?? active.closest('form');
            // A payment or login form is never submitted by code: those fields belong to the confirmation gate and
            // the AI path, and a code Enter here would send them with no card and no mode check.
            const names = [
              input.name,
              input.id,
              input.getAttribute('autocomplete'),
              input.getAttribute('placeholder'),
              active.getAttribute('aria-label'),
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();
            const sensitiveName = /card|cc-|cvv|cvc|expiry|expiration|password|passwd|otp|one-time|security code/.test(names);
            const formText = (form?.innerHTML ?? '').toLowerCase();
            const formSensitive =
              !!form?.querySelector('input[type="password"]') ||
              /autocomplete="(cc-|current-password|new-password)/.test(formText) ||
              /payment|checkout|sign in|log in|login/i.test(form?.getAttribute('action') ?? '');
            if (sensitiveName || formSensitive) return { ok: false, reason: 'sensitive' };
            const described = (input.name || input.getAttribute('placeholder') || input.getAttribute('aria-label') || 'the field').slice(0, 60);
            if (form) {
              // The page's own path: a submit request runs its validation and its submit handlers, exactly as the
              // button would.
              if (typeof form.requestSubmit === 'function') {
                form.requestSubmit();
                return { ok: true, how: 'submit', field: described };
              }
              form.submit();
              return { ok: true, how: 'submit', field: described };
            }
            // No form: the field's own key handlers are what submit it, so send the event they expect.
            for (const type of ['keydown', 'keypress', 'keyup']) {
              active.dispatchEvent(
                new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }),
              );
            }
            return { ok: true, how: 'keys', field: described };
          },
        );
        if (!sent.ok) return { ok: false, message: sent.message };
        const first = sent.results[0] as { ok: boolean; reason?: string; how?: string; field?: string } | undefined;
        if (!first?.ok)
          return {
            ok: false,
            message:
              first?.reason === 'sensitive'
                ? 'That field is part of a payment or login form, so sending it needs the AI and its confirmation.'
                : 'Nothing has the focus, so there is nothing for Enter to send.',
          };
        return {
          ok: true,
          message: `Pressed Enter in "${first.field}" (${first.how === 'submit' ? 'the form submitted itself' : 'sent the key the field listens for'}). Done by code, no AI used.`,
        };
      }
      case 'copy_url': {
        const tab = await chrome.tabs.get(tabId);
        const url = tab.url ?? '';
        if (!/^https?:/i.test(url) || isBlockedSite(url, blocked)) return { ok: false, message: 'I cannot copy the address of this page.' };
        const copied = await copyText(url);
        return {
          ok: true,
          message: copied ? `Copied ${url}. Done by code, no AI used.` : `The browser did not let me use the clipboard. The address is ${url}`,
        };
      }
      default:
        // A route kind this build does not know: say so rather than letting the caller read an undefined answer.
        return { ok: false, message: 'That is not something the code path can do yet, so it needs the AI.' };
    }
  } catch (error) {
    return { ok: false, message: `That did not work: ${(error as Error).message}` };
  }
}
