// The command router: a plain-code fast path in front of the model. When the whole message is one explicit
// navigation or tab command ("go to youtube.com", "back", "close tab", "search for cats on youtube"), it is parsed
// here and run without any model call. Anything else (ambiguous, multi-step, unknown site name) returns null and goes
// to the AI as before. It is deliberately conservative: a wrong guess costs more than a model call.
// Mirrored by rust/src/router.rs; rust/oracles/router.cases.json is generated from this file and the Rust tests
// compare against it.

export type Route =
  | { kind: 'navigate'; url: string; newTab: boolean }
  | { kind: 'search'; url: string; engine: string; query: string; newTab: boolean }
  | { kind: 'back' }
  | { kind: 'forward' }
  | { kind: 'reload' }
  | { kind: 'new_tab' }
  | { kind: 'close_tab' }
  | { kind: 'next_tab' }
  | { kind: 'prev_tab' }
  | { kind: 'switch_tab'; index: number }
  | { kind: 'scroll'; to: 'up' | 'down' | 'top' | 'bottom' }
  | { kind: 'media'; action: 'play' | 'pause' }
  | { kind: 'mute'; on: boolean }
  | { kind: 'copy_url' }
  /** Click the one element whose accessible name is exactly this text. Resolved on the page; not unique means the AI. */
  | { kind: 'click_text'; text: string }
  /** Type into the one field whose label, placeholder or name is exactly this. */
  | { kind: 'type_text'; text: string; field: string }
  /** Press Enter in the field that has the focus, through the page's own submit path. Never on a payment or login form. */
  | { kind: 'press_enter' };

const MAX_LEN = 200;
const FILLER_LEAD = new Set([
  'please', 'hey', 'hi', 'hello', 'raya', 'can', 'could', 'would', 'you', 'kindly', 'just', 'now', 'ok', 'okay', 'will',
]);
const CHAIN = new Set(['and', 'then', 'also', 'after', 'afterwards', 'before', 'once', 'while', 'but', 'so']);
/** Words that point at a place or a thing rather than name it: a code click on these would guess. */
const AMBIGUOUS_TARGET = new Set([
  'first', 'second', 'third', 'fourth', 'fifth', 'last', 'next', 'previous', 'prev', 'result', 'results', 'link', 'links',
  'button', 'buttons', 'menu', 'option', 'options', 'it', 'that', 'this', 'them', 'there', 'here', 'one', 'any', 'all',
]);
const ACTION = new Set([
  'click', 'open', 'book', 'buy', 'find', 'tell', 'summarize', 'summarise', 'compare', 'fill', 'send', 'add', 'select',
  'download', 'read', 'show', 'pick', 'order', 'sign', 'log', 'login', 'pay', 'check', 'get', 'copy', 'save', 'type',
  'enter', 'tap', 'press',
]);

/** Named sites. Fixed on purpose: a guessed "<name>.com" could be somebody else's site. */
export const SITE_ALIASES: Record<string, string> = {
  google: 'https://www.google.com',
  youtube: 'https://www.youtube.com',
  yt: 'https://www.youtube.com',
  gh: 'https://github.com',
  gm: 'https://mail.google.com',
  ig: 'https://www.instagram.com',
  wa: 'https://web.whatsapp.com',
  whatsapp: 'https://web.whatsapp.com',
  wiki: 'https://www.wikipedia.org',
  gpt: 'https://chatgpt.com',
  so: 'https://stackoverflow.com',
  hn: 'https://news.ycombinator.com',
  fb: 'https://www.facebook.com',
  li: 'https://www.linkedin.com',
  ddg: 'https://duckduckgo.com',
  gdrive: 'https://drive.google.com',
  gcal: 'https://calendar.google.com',
  gmaps: 'https://maps.google.com',
  gmail: 'https://mail.google.com',
  github: 'https://github.com',
  wikipedia: 'https://www.wikipedia.org',
  reddit: 'https://www.reddit.com',
  amazon: 'https://www.amazon.com',
  linkedin: 'https://www.linkedin.com',
  facebook: 'https://www.facebook.com',
  instagram: 'https://www.instagram.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  netflix: 'https://www.netflix.com',
  maps: 'https://maps.google.com',
  drive: 'https://drive.google.com',
  docs: 'https://docs.google.com/document',
  spreadsheet: 'https://docs.google.com/spreadsheets',
  spreadsheets: 'https://docs.google.com/spreadsheets',
  sheets: 'https://docs.google.com/spreadsheets',
  slides: 'https://docs.google.com/presentation',
  mail: 'https://mail.google.com',
  meet: 'https://meet.google.com',
  photos: 'https://photos.google.com',
  keep: 'https://keep.google.com',
  calendar: 'https://calendar.google.com',
  stackoverflow: 'https://stackoverflow.com',
  hackernews: 'https://news.ycombinator.com',
  chatgpt: 'https://chatgpt.com',
  gemini: 'https://gemini.google.com',
  bing: 'https://www.bing.com',
  duckduckgo: 'https://duckduckgo.com',
};

/** The user's own shortcuts ("remember gk as https://keep.google.com"). Set by custom-aliases.ts; they win over built-ins. */
let customAliases: Record<string, string> = {};
export function setCustomAliases(map: Record<string, string>): void {
  customAliases = map;
}

const ENGINES: Record<string, string> = {
  google: 'https://www.google.com/search?q=',
  youtube: 'https://www.youtube.com/results?search_query=',
  wikipedia: 'https://en.wikipedia.org/w/index.php?search=',
  bing: 'https://www.bing.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  amazon: 'https://www.amazon.com/s?k=',
  github: 'https://github.com/search?q=',
  reddit: 'https://www.reddit.com/search/?q=',
};

/** Short names for search sites, so "search cats on yt" works like "on youtube". */
const ENGINE_ALIAS: Record<string, string> = { yt: 'youtube', gh: 'github', wiki: 'wikipedia', ddg: 'duckduckgo' };
const engineOf = (w: string): string | undefined => {
  const name = ENGINE_ALIAS[w] ?? w;
  return ENGINES[name] ? name : undefined;
};

const FILE_LIKE = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'png', 'jpg', 'jpeg', 'gif', 'zip', 'mov', 'mp3',
  'mp4', 'json', 'js', 'ts', 'py', 'md', 'exe', 'html', 'htm', 'sh', 'rs', 'java', 'cpp', 'bat', 'dll', 'log', 'svg',
]);

const lower = (s: string): string => s.replace(/[A-Z]/g, c => String.fromCharCode(c.charCodeAt(0) + 32));
const bare = (t: string): string => lower(t.replace(/[,;:]+$/, ''));

function isAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 126 || s.charCodeAt(i) < 33) return false;
  return true;
}

function validHost(host: string): { ok: boolean; local: boolean } {
  if (!host) return { ok: false, local: false };
  if (host === 'localhost') return { ok: true, local: true };
  const labels = host.split('.');
  if (labels.length < 2) return { ok: false, local: false };
  for (const l of labels) {
    if (!l || l.length > 63 || l.startsWith('-') || l.endsWith('-')) return { ok: false, local: false };
    for (const ch of l) if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '-')) return { ok: false, local: false };
  }
  const last = labels[labels.length - 1];
  if (labels.every(l => l.length > 0 && l.length <= 3 && [...l].every(c => c >= '0' && c <= '9'))) {
    return labels.length === 4 && labels.every(l => Number(l) <= 255) ? { ok: true, local: true } : { ok: false, local: false };
  }
  if (last.length < 2 || last.length > 24 || ![...last].every(c => c >= 'a' && c <= 'z')) return { ok: false, local: false };
  return { ok: true, local: false };
}

/** An address the user typed: http(s) URL or a bare domain. Anything doubtful is null. */
export function resolveAddress(token: string): string | null {
  let t = token;
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")) || (t[0] === '<' && t.endsWith('>')))) t = t.slice(1, -1);
  if (!t || !isAscii(t) || /[<>"\\^`{|}]/.test(t)) return null;
  const lt = lower(t);
  let scheme = '';
  let rest = t;
  if (lt.startsWith('https://')) { scheme = 'https'; rest = t.slice(8); }
  else if (lt.startsWith('http://')) { scheme = 'http'; rest = t.slice(7); }
  else if (t.includes('://') || lt.startsWith('javascript:') || lt.startsWith('data:') || lt.startsWith('mailto:')) return null;
  let cut = rest.length;
  for (const ch of ['/', '?', '#']) { const i = rest.indexOf(ch); if (i >= 0 && i < cut) cut = i; }
  const authority = rest.slice(0, cut);
  const tail = rest.slice(cut);
  if (authority.includes('@')) return null;
  let host = lower(authority);
  let port = '';
  const colon = host.lastIndexOf(':');
  if (colon >= 0) {
    port = host.slice(colon + 1);
    host = host.slice(0, colon);
    if (!port || port.length > 5 || ![...port].every(c => c >= '0' && c <= '9')) return null;
  }
  const v = validHost(host);
  if (!v.ok) return null;
  if (!scheme) {
    const tld = host.slice(host.lastIndexOf('.') + 1);
    if (!v.local && FILE_LIKE.has(tld)) return null;
    scheme = v.local ? 'http' : 'https';
  }
  return `${scheme}://${host}${port ? ':' + port : ''}${tail}`;
}

/** encodeURIComponent for UTF-8 text, spelled out so the Rust port matches. */
export function encodeQuery(q: string): string {
  return encodeURIComponent(q);
}

const NAV_VERBS: string[][] = [
  ['go', 'to'], ['goto'], ['navigate', 'to'], ['open'], ['visit'], ['take', 'me', 'to'], ['head', 'to'], ['load'], ['browse', 'to'],
];
const NOISE_TAIL = new Set(['website', 'site', 'homepage', 'page']);

const SIMPLE: [string[][], Route][] = [
  [[['back'], ['go', 'back'], ['navigate', 'back'], ['previous', 'page'], ['go', 'to', 'previous', 'page'], ['go', 'to', 'the', 'previous', 'page'], ['go', 'back', 'a', 'page']], { kind: 'back' }],
  [[['forward'], ['go', 'forward'], ['navigate', 'forward'], ['next', 'page'], ['go', 'to', 'next', 'page'], ['go', 'to', 'the', 'next', 'page']], { kind: 'forward' }],
  [[['reload'], ['refresh'], ['reload', 'page'], ['refresh', 'page'], ['reload', 'the', 'page'], ['refresh', 'the', 'page'], ['reload', 'this', 'page'], ['refresh', 'this', 'page'], ['reload', 'tab'], ['refresh', 'tab'], ['reload', 'this', 'tab'], ['refresh', 'this', 'tab']], { kind: 'reload' }],
  [[['close', 'tab'], ['close', 'this', 'tab'], ['close', 'the', 'tab'], ['close', 'current', 'tab'], ['close', 'the', 'current', 'tab']], { kind: 'close_tab' }],
  [[['new', 'tab'], ['open', 'new', 'tab'], ['open', 'a', 'new', 'tab'], ['open', 'an', 'empty', 'tab'], ['open', 'a', 'blank', 'tab']], { kind: 'new_tab' }],
  [[['next', 'tab'], ['switch', 'to', 'next', 'tab'], ['switch', 'to', 'the', 'next', 'tab'], ['go', 'to', 'next', 'tab'], ['go', 'to', 'the', 'next', 'tab']], { kind: 'next_tab' }],
  [[['previous', 'tab'], ['prev', 'tab'], ['last', 'tab'], ['switch', 'to', 'previous', 'tab'], ['switch', 'to', 'the', 'previous', 'tab'], ['go', 'to', 'previous', 'tab'], ['go', 'to', 'the', 'previous', 'tab']], { kind: 'prev_tab' }],
  [[['scroll', 'down'], ['scroll', 'down', 'a', 'bit'], ['scroll', 'down', 'a', 'little'], ['page', 'down'], ['scroll', 'the', 'page', 'down']], { kind: 'scroll', to: 'down' }],
  [[['scroll', 'up'], ['scroll', 'up', 'a', 'bit'], ['scroll', 'up', 'a', 'little'], ['page', 'up'], ['scroll', 'the', 'page', 'up']], { kind: 'scroll', to: 'up' }],
  [[['scroll', 'to', 'top'], ['scroll', 'to', 'the', 'top'], ['scroll', 'top'], ['go', 'to', 'top'], ['go', 'to', 'the', 'top'], ['scroll', 'to', 'top', 'of', 'page'], ['scroll', 'to', 'the', 'top', 'of', 'the', 'page']], { kind: 'scroll', to: 'top' }],
  [[['scroll', 'to', 'bottom'], ['scroll', 'to', 'the', 'bottom'], ['scroll', 'bottom'], ['go', 'to', 'bottom'], ['go', 'to', 'the', 'bottom'], ['scroll', 'to', 'bottom', 'of', 'page'], ['scroll', 'to', 'the', 'bottom', 'of', 'the', 'page']], { kind: 'scroll', to: 'bottom' }],
  [[['pause'], ['pause', 'video'], ['pause', 'the', 'video'], ['pause', 'music'], ['pause', 'the', 'music'], ['pause', 'it']], { kind: 'media', action: 'pause' }],
  [[['play', 'video'], ['play', 'the', 'video'], ['resume'], ['resume', 'video'], ['resume', 'the', 'video'], ['resume', 'playing']], { kind: 'media', action: 'play' }],
  [[['mute'], ['mute', 'tab'], ['mute', 'this', 'tab'], ['mute', 'the', 'tab']], { kind: 'mute', on: true }],
  [[['unmute'], ['unmute', 'tab'], ['unmute', 'this', 'tab'], ['unmute', 'the', 'tab']], { kind: 'mute', on: false }],
  [[['copy', 'url'], ['copy', 'the', 'url'], ['copy', 'this', 'url'], ['copy', 'current', 'url'], ['copy', 'the', 'current', 'url'], ['copy', 'page', 'url'], ['copy', 'link'], ['copy', 'the', 'link'], ['copy', 'this', 'link'], ['copy', 'page', 'link'], ['copy', 'current', 'link'], ['copy', 'the', 'current', 'link'], ['copy', 'current', 'page', 'url'], ['copy', 'the', 'page', 'url']], { kind: 'copy_url' }],
];

function startsWith(lt: string[], prefix: string[]): boolean {
  return prefix.length <= lt.length && prefix.every((p, i) => lt[i] === p);
}
const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

export function routeCommand(text: string, defaultEngine = 'google'): Route | null {
  let s = text.trim();
  if (!s || s.length > MAX_LEN || s.includes('\n')) return null;
  while (s.length && '.!?'.includes(s[s.length - 1])) s = s.slice(0, -1);
  let tokens = s.split(/\s+/).filter(Boolean);
  while (tokens.length && FILLER_LEAD.has(bare(tokens[0]))) tokens = tokens.slice(1);
  for (;;) {
    const n = tokens.length;
    const last = n ? bare(tokens[n - 1]) : '';
    if (last === 'please' || last === 'now' || last === 'thanks') tokens = tokens.slice(0, -1);
    else if (n >= 2 && last === 'me' && bare(tokens[n - 2]) === 'for') tokens = tokens.slice(0, -2);
    else if (n >= 2 && last === 'you' && bare(tokens[n - 2]) === 'thank') tokens = tokens.slice(0, -2);
    else break;
  }
  if (!tokens.length || tokens.length > 20) return null;
  const lt = tokens.map(bare);

  for (const [forms, route] of SIMPLE) if (forms.some(f => sameList(f, lt))) return route;

  // Tab by number: "switch to tab 3", "go to tab 3".
  for (const prefix of [['switch', 'to', 'tab'], ['go', 'to', 'tab'], ['select', 'tab'], ['switch', 'to', 'the', 'tab']]) {
    if (startsWith(lt, prefix) && lt.length === prefix.length + 1) {
      const d = lt[prefix.length];
      if (/^[0-9]{1,2}$/.test(d) && Number(d) >= 1) return { kind: 'switch_tab', index: Number(d) };
    }
  }

  // Search.
  for (const prefix of [['search', 'the', 'web', 'for'], ['search', 'for'], ['search'], ['google']]) {
    if (!startsWith(lt, prefix) || lt.length === prefix.length) continue;
    let q = tokens.slice(prefix.length);
    let ql = lt.slice(prefix.length);
    let engine = defaultEngine;
    let newTab = false;
    if (ql.length >= 3 && ql[ql.length - 1] === 'tab' && ql[ql.length - 2] === 'new' && ['in', 'on'].includes(ql[ql.length - 3] === 'a' ? 'in' : ql[ql.length - 3])) {
      // "... in a new tab" handled below
    }
    // "... in a new tab" / "... in new tab"
    const nt = ql.length >= 4 && sameList(ql.slice(-3), ['a', 'new', 'tab']) && ql[ql.length - 4] === 'in';
    const nt2 = ql.length >= 3 && sameList(ql.slice(-2), ['new', 'tab']) && ql[ql.length - 3] === 'in';
    if (nt) { newTab = true; q = q.slice(0, -4); ql = ql.slice(0, -4); }
    else if (nt2) { newTab = true; q = q.slice(0, -3); ql = ql.slice(0, -3); }
    // "search youtube for X", "search yt for X": the site comes first.
    if (prefix[0] === 'search' && prefix.length === 1 && ql.length >= 3 && ql[1] === 'for' && engineOf(ql[0])) {
      engine = engineOf(ql[0])!;
      q = q.slice(2);
      ql = ql.slice(2);
    }
    if (ql.length >= 3 && ['on', 'in', 'at'].includes(ql[ql.length - 2]) && engineOf(ql[ql.length - 1]) && ql.length - 2 >= 1) {
      engine = engineOf(ql[ql.length - 1])!;
      q = q.slice(0, -2);
      ql = ql.slice(0, -2);
    }
    if (!q.length || q.length > 12) return null;
    for (let i = 0; i < ql.length; i++) {
      const w = ql[i];
      if (['then', 'after', 'afterwards', 'before', 'once', 'also'].includes(w)) return null;
      if (w === 'and' && i + 1 < ql.length && ACTION.has(ql[i + 1])) return null;
      if (w === 'and' && i + 1 >= ql.length) return null;
      if (/[;,]$/.test(q[i]) && i < q.length - 1) return null;
    }
    const query = q.join(' ');
    if (!isAscii(query.replace(/ /g, '')) && /[\u0000-\u001f]/.test(query)) return null;
    return { kind: 'search', url: ENGINES[engine] + encodeQuery(query), engine, query, newTab };
  }

  // Navigation: one explicit target, nothing else.
  let rest: string[] | null = null;
  for (const v of NAV_VERBS) if (startsWith(lt, v)) { rest = tokens.slice(v.length); break; }
  let newTab = false;
  if (rest) {
    let rl = rest.map(bare);
    // "open a new tab with/to X"
    if (lt[0] === 'open' && rl.length >= 4 && rl[0] === 'a' && rl[1] === 'new' && rl[2] === 'tab' && ['with', 'to'].includes(rl[3])) {
      rest = rest.slice(4); rl = rl.slice(4); newTab = true;
    }
    // "... in a new tab"
    if (rl.length >= 4 && sameList(rl.slice(-4), ['in', 'a', 'new', 'tab'])) { rest = rest.slice(0, -4); rl = rl.slice(0, -4); newTab = true; }
    else if (rl.length >= 3 && sameList(rl.slice(-3), ['in', 'new', 'tab'])) { rest = rest.slice(0, -3); rl = rl.slice(0, -3); newTab = true; }
    if (rl.length && rl[0] === 'the') { rest = rest.slice(1); rl = rl.slice(1); }
    if (rl.length >= 2 && NOISE_TAIL.has(rl[rl.length - 1])) { rest = rest.slice(0, -1); rl = rl.slice(0, -1); }
    if (rl.length >= 2 && rl[rl.length - 1] === 'page' && rl[rl.length - 2] === 'home') { rest = rest.slice(0, -2); rl = rl.slice(0, -2); }
    // "google sheets", "google docs": the brand word and a Google site name.
    if (rl.length === 2 && rl[0] === 'google' && rl[1] !== 'google' && SITE_ALIASES[rl[1]]?.includes('google.com')) { rest = rest.slice(1); rl = rl.slice(1); }
    if (rest.length !== 1) return null;
    if (CHAIN.has(rl[0]) && !SITE_ALIASES[rl[0]] && !customAliases[rl[0]]) return null;
    const alias = customAliases[rl[0]] ?? SITE_ALIASES[rl[0]];
    if (alias) return { kind: 'navigate', url: alias, newTab };
    const url = resolveAddress(rest[0]);
    return url ? { kind: 'navigate', url, newTab } : null;
  }
  // Enter in the focused field: "press enter", "hit enter", "send it", "submit the search". The page decides whether
  // the field is safe to send; anything that is not a text field in a form goes to the AI.
  const enterForms: string[][] = [
    ['press', 'enter'],
    ['press', 'the', 'enter'],
    ['press', 'return'],
    ['hit', 'enter'],
    ['hit', 'the', 'enter'],
    ['send', 'it'],
    ['submit', 'the', 'search'],
    ['send', 'the', 'search'],
  ];
  if (enterForms.some(f => sameList(f, lt))) return { kind: 'press_enter' };

  // Click by name: "click Item 42", "click the Send button". Only the phrase is parsed here; the page decides whether
  // exactly one element carries that name, and anything else goes to the AI.
  for (const prefix of [['click', 'on', 'the'], ['click', 'the'], ['click', 'on'], ['click'], ['press', 'the'], ['tap']]) {
    if (!startsWith(lt, prefix) || lt.length <= prefix.length) continue;
    let target = tokens.slice(prefix.length);
    let tl = lt.slice(prefix.length);
    if (tl.length >= 2 && ['button', 'link', 'tab'].includes(tl[tl.length - 1])) { target = target.slice(0, -1); tl = tl.slice(0, -1); }
    if (!target.length || target.length > 8) continue;
    if (tl.some(w => CHAIN.has(w))) continue;
    // "the first result", "that link", "it": a place or a pronoun, not a name. Only a real name is worth a code click.
    if (tl.some(w => AMBIGUOUS_TARGET.has(w))) continue;
    if (tl.every(w => /^[0-9]+$/.test(w))) continue;
    return { kind: 'click_text', text: target.join(' ').replace(/[.!?]+$/, '') };
  }

  // Typing: "type Ravi in Name", "type ravi@example.com into Email", "fill Name with Ravi".
  const typeForms: Array<[string[], 'type' | 'fill']> = [
    [['type'], 'type'],
    [['enter'], 'type'],
    [['fill', 'in'], 'fill'],
    [['fill'], 'fill'],
  ];
  for (const [prefix, form] of typeForms) {
    if (!startsWith(lt, prefix) || lt.length <= prefix.length + 1) continue;
    const restTokens = tokens.slice(prefix.length);
    const restLower = lt.slice(prefix.length);
    const split = form === 'type' ? [' into ', ' in ', ' inside '] : [' with '];
    let at = -1;
    let sep = '';
    for (const candidate of split) {
      const i = ` ${restLower.join(' ')} `.lastIndexOf(candidate);
      if (i > 0 && (at < 0 || i > at)) { at = i; sep = candidate.trim(); }
    }
    if (at < 0) continue;
    const joined = restTokens.join(' ');
    const before = joined.slice(0, at).trim();
    const after = joined.slice(at + sep.length).trim();
    const [value, field] = form === 'type' ? [before, after] : [after, before];
    if (!value || !field || value.length > 200 || field.length > 60) continue;
    // A value or a field that carries the next clause is not a value or a field: let the chain split there.
    const carries = (v: string) =>
      /\bthen\b/i.test(v) || /\band\s+(click|open|type|enter|fill|tap|press|go|search|select)\b/i.test(v);
    if (carries(value) || carries(field)) continue;
    return { kind: 'type_text', text: value, field };
  }

  // A lone address with no verb.
  if (tokens.length === 1 && (lt[0].includes('.') || lt[0].includes('://'))) {
    const url = resolveAddress(tokens[0]);
    if (url) return { kind: 'navigate', url, newTab: false };
  }
  return null;
}

/** The search engine of the site a navigate step opened, when the site has one ("youtube" opens youtube, so search means youtube search). */
function siteEngineOf(step: Route | undefined): string {
  if (step?.kind !== 'navigate') return 'google';
  for (const [name, url] of Object.entries(SITE_ALIASES)) if (url === step.url && ENGINES[name]) return name;
  return 'google';
}

export interface Chain {
  /** The leading explicit steps, in order, each run by code. */
  steps: Route[];
  /** What is left for the AI ('' when the code handled everything). */
  rest: string;
}

// Words that join steps: "and then", "then", "and", "after that", a comma, a semicolon, a full stop.
const JOINER = /(?:,\s*)?\s+(?:and\s+then|and\s+also|then|and|after\s+that|afterwards)\s+|,\s+|;\s+|\.\s+/gi;

/**
 * Splits a chained request into steps. Each leading clause that is a whole explicit command becomes a step run by
 * code; the first clause that is not one, and everything after it, is left for the AI. The longest clause that
 * routes wins, so "search salt and pepper" is one search, not a search plus "pepper". Returns null when the first
 * clause is not a command at all (the whole message goes to the AI as before).
 */
export function routeChain(text: string): Chain | null {
  const whole = text.trim();
  if (!whole || whole.length > 400 || whole.includes('\n')) return null;
  const steps: Route[] = [];
  let pos = 0;
  while (pos < whole.length) {
    const rest = whole.slice(pos);
    const joins = [...rest.matchAll(JOINER)].map(m => ({ at: m.index ?? 0, len: m[0].length }));
    const ends = [{ at: rest.length, len: 0 }, ...joins.slice().reverse()];
    let hit: { route: Route; next: number } | null = null;
    // "open YouTube, search X": a search with no engine named searches the site the last step opened.
    const onSite = siteEngineOf(steps[steps.length - 1]);
    for (const e of ends) {
      const clause = rest.slice(0, e.at).trim();
      if (!clause) continue;
      const route = routeCommand(clause, onSite);
      // After other steps, "play the video" means pick a video: that needs the AI, not a pause/play of what is there.
      if (route && !(route.kind === 'media' && steps.length > 0)) {
        hit = { route, next: pos + e.at + e.len };
        break;
      }
    }
    if (!hit) break;
    steps.push(hit.route);
    pos = hit.next;
    if (steps.length >= 6) break;
  }
  if (!steps.length) return null;
  return { steps, rest: whole.slice(pos).trim() };
}
