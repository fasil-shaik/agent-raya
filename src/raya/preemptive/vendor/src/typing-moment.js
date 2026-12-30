/** Encode text, edits, and chat context in the same order used in training. */
/** The model reads this many letters from the end of the draft, at most. */
export const LETTER_WINDOW = 64;
/** A longer draft's window starts at a multiple of this, so it stays put while someone types on. */
const LETTER_STRIDE = 32;
/** And this many from the end of the reply above. */
export const REPLY_WINDOW = 160;
export const EVENT_WINDOW = 24;
export const LETTER_KINDS = 128;
export const EVENT_NUMBERS = 4;
export const WAIT_NUMBERS = 3;
const SPACE = 2;
const NEW_LINE = 3;
const DIGIT = 4;
const LETTER_A = 5;
const ENYE = 31;
const FIRST_PUNCTUATION = 32;
const PUNCTUATION = '.,?!:;\'"-_/\\()[]{}@#&+=*%$<>|~^`\u00BF\u00A1\u2026';
const EMOJI = 67;
const HAN = 68;
const KANA = 69;
const HANGUL = 70;
const OTHER = 71;
const FIRST_HASHED = 72;
const IS_UPPER = 128;
const IS_ACCENTED = 256;
/** U+00C0 to U+017F by the letter each is built on; `*` is none. */
const LATIN_BASES =
  'aaaaaaaceeeeiiiidnooooo*ouuuuy*saaaaaaaceeeeiiiidnooooo*ouuuuy*y' +
  'aaaaaaccccccccddddeeeeeeeeeegggggggghhhhiiiiiiiiiiiijjkkkllllllllllnnnnnnnnnoooooooorrrrrrssssssssttttttuuuuuuuuuuuuwwyyyzzzzzzs';
/** Letters that mean another: curly quotes, dashes, full-width and Arabic marks. */
const SAME_AS = {
  0x00_a0: ' ',
  0x06_0c: ',',
  0x06_1f: '?',
  0x20_13: '-',
  0x20_14: '-',
  0x20_18: "'",
  0x20_19: "'",
  0x20_1c: '"',
  0x20_1d: '"',
  0x30_02: '.',
  0xff_01: '!',
  0xff_0c: ',',
  0xff_1f: '?',
};
/** A kind that parts words: a space, a new line or a mark. */
export function isGapKind(kind) {
  return kind === SPACE || kind === NEW_LINE || (kind >= FIRST_PUNCTUATION && kind < EMOJI);
}
export function isLetterKind(kind) {
  return kind >= LETTER_A && kind <= ENYE;
}
/** One UTF-16 unit as the model reads it: its kind in the low 7 bits, then upper case, then an accent. */
export function letterOf(unit) {
  if (unit >= 97 && unit <= 122) return LETTER_A + unit - 97;
  if (unit >= 65 && unit <= 90) return (LETTER_A + unit - 65) | IS_UPPER;
  if (unit === 32 || unit === 9) return SPACE;
  if (unit === 10 || unit === 13) return NEW_LINE;
  if (unit >= 48 && unit <= 57) return DIGIT;
  const mark = PUNCTUATION.indexOf(String.fromCharCode(unit));
  if (mark !== -1) return FIRST_PUNCTUATION + mark;
  if (unit === 0xd1) return ENYE | IS_UPPER;
  if (unit === 0xf1) return ENYE;
  if (unit >= 0xc0 && unit <= 0x1_7f) {
    const base = LATIN_BASES.charCodeAt(unit - 0xc0);
    if (base === 42) return OTHER;
    return (LETTER_A + base - 97) | IS_ACCENTED | (unit < 0xdf ? IS_UPPER : 0);
  }
  const same = SAME_AS[unit];
  if (same !== undefined) return letterOf(same.charCodeAt(0));
  if ((unit >= 0xd8_00 && unit <= 0xdf_ff) || (unit >= 0x26_00 && unit <= 0x27_bf)) return EMOJI;
  if (unit >= 0x34_00 && unit <= 0x9f_ff) return HAN;
  if (unit >= 0x30_40 && unit <= 0x30_ff) return KANA;
  if ((unit >= 0xac_00 && unit <= 0xd7_af) || (unit >= 0x11_00 && unit <= 0x11_ff)) return HANGUL;
  if (unit < 0x03_70 || unit >= 0x20_00) return OTHER;
  return FIRST_HASHED + (unit % (LETTER_KINDS - FIRST_HASHED));
}
export function lettersOf(text) {
  const letters = new Uint16Array(text.length);
  for (let index = 0; index < text.length; index += 1) letters[index] = letterOf(text.charCodeAt(index));
  return letters;
}
/** The word that the draft ends in the middle of. `flags`: its next letter's. */
export function openWordOf(letters) {
  let from = letters.length;
  const kindBefore = () => (letters[from - 1] ?? 0) & (LETTER_KINDS - 1);
  while (from > 0 && isLetterKind(kindBefore())) from -= 1;
  const word = letters.subarray(from);
  if (word.length === 0 || (from > 0 && !isGapKind(kindBefore()))) return undefined;
  return { flags: word.every((letter) => (letter & IS_UPPER) !== 0) ? IS_UPPER : 0 };
}
/** The letter itself, for one of `isLetterKind`: no accent but the one of "ñ". */
export function textOfLetter(letter) {
  const kind = letter & (LETTER_KINDS - 1);
  const lower = kind === ENYE ? '\u00F1' : String.fromCharCode(97 + kind - LETTER_A);
  return (letter & IS_UPPER) === 0 ? lower : lower.toUpperCase();
}
const EVENT_OF_MARK = {
  away: 12,
  back: 13,
  closed: 15,
  hidden: 18,
  off_send: 17,
  on_send: 16,
  open: 14,
  sendable: 20,
  shown: 19,
  waiting: 21,
};
const EVENT_OF_SOURCE = { app: 5, composed: 2, dictated: 4, pasted: 3, typed: 1 };
// Recent edits used for typing speed and deletion frequency.
const RECENT = 12;
const LONG_PAUSE_MS = 1000;
/** Track one draft and encode its current state. */
export function createTypingReader(chat) {
  const kinds = [];
  const numbers = [];
  const letterGaps = [];
  const removals = [];
  let clock = 0;
  let changedAt = 0;
  let edits = 0;
  let longestPause = 0;
  let latePauses = 0;
  let length = 0;
  let caret = 0;
  let selected = 0;
  let options = 0;
  let files = { failed: 0, pending: 0, ready: 0 };
  let isAway = false;
  let isHidden = false;
  let isOpen = false;
  let isOnSend = false;
  let isWaiting = false;
  /** Time of steps that were left out. */
  let skipped = 0;
  function change() {
    if (edits > 0) {
      longestPause = Math.max(longestPause, clock - changedAt);
      if (clock - changedAt >= LONG_PAUSE_MS) latePauses += 1;
    }
    changedAt = clock;
  }
  // Return true if the event changes the recurrent input.
  function read(step) {
    // Pressing Send can blur the field. Ignore that blur and let the pointer
    // network handle mouse movement separately from field events.
    if (step.kind === 'mouse' || (step.kind === 'away' && isOnSend)) {
      skipped += step.ms;
      return false;
    }
    const ms = step.ms + skipped;
    skipped = 0;
    clock += ms;
    let kind = 0;
    let added = 0;
    let removed = 0;
    switch (step.kind) {
      case 'away':
      case 'back':
        kind = EVENT_OF_MARK[step.kind];
        isAway = step.kind === 'away';
        break;
      case 'caret':
        kind = step.selected > 0 ? 9 : 8;
        caret = step.at + step.selected;
        ({ selected } = step);
        break;
      case 'closed':
      case 'open':
        kind = EVENT_OF_MARK[step.kind];
        isOpen = step.kind === 'open';
        break;
      case 'edit':
        ({ added, removed } = step);
        kind = added === 0 ? 6 : removed > 0 ? 7 : EVENT_OF_SOURCE[step.source];
        length += added - removed;
        caret = step.at + added;
        selected = 0;
        if (added > 0 && (step.source === 'typed' || step.source === 'composed')) {
          letterGaps.push(ms);
          if (letterGaps.length > RECENT) letterGaps.shift();
        }
        removals.push(removed > 0 ? 1 : 0);
        if (removals.length > RECENT) removals.shift();
        change();
        edits += 1;
        break;
      case 'files': {
        const before = files.failed + files.pending + files.ready;
        files = { failed: step.failed, pending: step.pending, ready: step.ready };
        kind = 10;
        added = Math.max(0, step.failed + step.pending + step.ready - before);
        removed = Math.max(0, before - step.failed - step.pending - step.ready);
        if (added > 0 || removed > 0 || step.added !== undefined) change();
        break;
      }
      case 'hidden':
      case 'shown':
        kind = EVENT_OF_MARK[step.kind];
        isHidden = step.kind === 'hidden';
        break;
      case 'off_send':
      case 'on_send':
        kind = EVENT_OF_MARK[step.kind];
        isOnSend = step.kind === 'on_send';
        break;
      case 'options':
        kind = 11;
        options = step.chosen;
        change();
        break;
      case 'sendable':
        kind = EVENT_OF_MARK.sendable;
        break;
      case 'waiting':
        kind = EVENT_OF_MARK.waiting;
        isWaiting = true;
        break;
    }
    kinds.push(kind);
    numbers.push(soft(ms, 8), soft(added, 6), soft(removed, 6), soft(length - caret, 6));
    if (kinds.length > EVENT_WINDOW) {
      kinds.shift();
      numbers.splice(0, EVENT_NUMBERS);
    }
    return true;
  }
  // Calculate context features for the current text and event history.
  function moment(letters) {
    let words = 0;
    let hasLines = false;
    let isInWord = false;
    for (const letter of letters) {
      const isGap = letter === SPACE || letter === NEW_LINE;
      if (!isGap && !isInWord) words += 1;
      isInWord = !isGap;
      if (letter === NEW_LINE) hasLines = true;
    }
    const letterGap = middle(letterGaps);
    const { reply } = chat;
    const lang = chat.lang.slice(0, 2);
    const context = Float32Array.of(
      Number(chat.isTouch),
      Number(chat.isFirstMessage),
      soft(roundedDown(chat.earlier), 4),
      Number(reply !== undefined),
      Number(reply?.hasAsked === true),
      soft(roundedDown(reply?.length ?? 0), 10),
      Number(chat.hasQuote),
      Number(chat.isThinking),
      soft(roundedDown(chat.apps), 2),
      Number(lang === 'en'),
      Number(lang === 'es'),
      Number(lang === 'pt'),
      soft(letters.length, 8),
      soft(words, 6),
      Number(hasLines),
      soft(length - caret, 6),
      Number(selected > 0),
      soft(files.ready, 2),
      Number(files.pending > 0),
      Number(files.failed > 0),
      soft(options, 2),
      Number(isAway),
      Number(isHidden),
      Number(isOpen),
      Number(isOnSend),
      Number(isWaiting),
      soft(letterGap, 8),
      soft(longestPause, 12),
      soft(clock, 14),
      soft(latePauses, 4),
      removals.length === 0 ? 0 : removals.reduce((sum, one) => sum + one, 0) / removals.length,
      soft(clock - changedAt, 10),
      soft(edits, 8),
      Number(kinds.length < 2),
    );
    const from = windowStart(letters.length);
    return {
      context,
      eventKinds: Uint8Array.from(kinds),
      eventNumbers: Float32Array.from(numbers),
      letterGap,
      letters: letters.slice(from),
      reply: lettersOf(from === 0 ? (reply?.end ?? '') : ''),
      sinceChange: clock - changedAt,
    };
  }
  return { moment, read };
}
/** How long nothing has happened since the moment's step, as the model reads it. */
export function waitNumbers({ letterGap, sinceChange }, waited) {
  return [
    soft(waited, 8),
    Math.log((waited + 30) / (letterGap + 30)) / 4,
    soft(sinceChange + waited, 10),
  ];
}
export function windowStart(length) {
  return length <= LETTER_WINDOW
    ? 0
    : Math.ceil((length - LETTER_WINDOW) / LETTER_STRIDE) * LETTER_STRIDE;
}
function middle(values) {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}
// Bucket chat counts by powers of two.
function roundedDown(count) {
  return count < 1 ? 0 : 2 ** Math.floor(Math.log2(count));
}
// Compress large counts and durations.
function soft(value, scale) {
  return Math.log1p(Math.max(0, value)) / scale;
}
