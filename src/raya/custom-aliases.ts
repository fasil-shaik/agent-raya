// The user's own site shortcuts: "remember gk as keep.google.com", "forget gk", "show my shortcuts". They are kept in
// chrome.storage.local and used by the router, so "open gk" is done by code with no model call. Only http and https
// addresses are accepted, and the URL policy and the blocked-site list still apply when a shortcut is opened.
import { resolveAddress, setCustomAliases } from './router';

const KEY = 'raya.aliases';
const MAX_ALIASES = 100;
const RESERVED = new Set(['the', 'and', 'then', 'tab', 'page', 'new', 'next', 'previous', 'back', 'forward', 'it', 'a']);

export type ShortcutCommand =
  | { kind: 'remember'; name: string; url: string }
  | { kind: 'forget'; name: string }
  | { kind: 'list' }
  | { kind: 'refused'; reason: string };

/** The shortcut command in a message, or null when it is anything else. */
export function parseShortcutCommand(text: string): ShortcutCommand | null {
  const t = text.trim().replace(/[.!]+$/, '');
  if (/^(?:show|list)\s+(?:my\s+)?shortcuts$/i.test(t)) return { kind: 'list' };
  const f = /^forget\s+(?:the\s+)?(?:shortcut\s+)?([a-z0-9-]{1,20})$/i.exec(t);
  if (f) return { kind: 'forget', name: f[1].toLowerCase() };
  const m = /^(?:please\s+)?remember\s+(?:the\s+)?(?:shortcut\s+)?([a-z0-9-]{1,20})\s+(?:as|is|=|->)\s+(\S+)$/i.exec(t);
  if (!m) return null;
  const name = m[1].toLowerCase();
  if (RESERVED.has(name)) return { kind: 'refused', reason: `"${name}" is a word Raya uses itself. Pick another name.` };
  const url = resolveAddress(m[2]);
  if (!url) return { kind: 'refused', reason: `I could not use "${m[2]}" as a web address. Use a full address such as https://example.com.` };
  return { kind: 'remember', name, url };
}

let loaded = false;
let cache: Record<string, string> = {};

function apply(map: unknown): void {
  cache = map && typeof map === 'object' ? { ...(map as Record<string, string>) } : {};
  setCustomAliases(cache);
}

/** Reads the shortcuts into the router, and keeps them current when another part of the extension changes them. */
export async function loadAliases(): Promise<Record<string, string>> {
  const area = globalThis.chrome?.storage?.local;
  if (!area) return cache;
  apply((await area.get(KEY))[KEY]);
  if (!loaded) {
    loaded = true;
    globalThis.chrome.storage.onChanged.addListener((changes, name) => {
      if (name === 'local' && KEY in changes) apply(changes[KEY].newValue);
    });
  }
  return cache;
}

/** Runs a shortcut command; the answer is the sentence for the chat. */
export async function runShortcutCommand(cmd: ShortcutCommand): Promise<{ ok: boolean; message: string }> {
  if (cmd.kind === 'refused') return { ok: false, message: cmd.reason };
  const area = globalThis.chrome?.storage?.local;
  const current = await loadAliases();
  if (cmd.kind === 'list') {
    const names = Object.keys(current).sort();
    return {
      ok: true,
      message: names.length ? `Your shortcuts: ${names.map(n => `${n} = ${current[n]}`).join('; ')}.` : 'You have no shortcuts yet. Say "remember gk as https://keep.google.com" to add one.',
    };
  }
  if (cmd.kind === 'forget') {
    if (!(cmd.name in current)) return { ok: false, message: `You have no shortcut named "${cmd.name}".` };
    const next = { ...current };
    delete next[cmd.name];
    await area?.set({ [KEY]: next });
    apply(next);
    return { ok: true, message: `Forgot the shortcut "${cmd.name}". Done by code, no AI used.` };
  }
  if (!(cmd.name in current) && Object.keys(current).length >= MAX_ALIASES) {
    return { ok: false, message: `You already have ${MAX_ALIASES} shortcuts. Forget one first.` };
  }
  const next = { ...current, [cmd.name]: cmd.url };
  await area?.set({ [KEY]: next });
  apply(next);
  return { ok: true, message: `Remembered: "open ${cmd.name}" now opens ${cmd.url}. Done by code, no AI used.` };
}
