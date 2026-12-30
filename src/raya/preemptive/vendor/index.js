import { createTypingModel, readTables } from './src/typing-model.js';
import { loadWeights } from './src/weights.js';
import { createTypingReader, lettersOf, REPLY_WINDOW } from './src/typing-moment.js';
import { createSendApproach } from './src/send-approach.js';

const sources = new Set(['typed', 'pasted', 'composed', 'dictated', 'app']);
const marks = new Set([
  'on_send',
  'off_send',
  'away',
  'back',
  'hidden',
  'shown',
  'open',
  'closed',
  'waiting',
  'sendable',
]);

function count(n, name) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(name + ' must be a non-negative integer');
  return n;
}

function chatFor({
  touch = false,
  language = 'en',
  reply = '',
  previousMessages = reply ? 1 : 0,
  hasQuote = false,
  thinking = false,
  tools = 0,
}) {
  if (typeof reply !== 'string' || typeof language !== 'string')
    throw new TypeError('Expected a string for reply and language');
  const end = reply.trimEnd().slice(-REPLY_WINDOW);
  return {
    isTouch: Boolean(touch),
    lang: language.toLowerCase(),
    earlier: count(previousMessages, 'previousMessages'),
    isFirstMessage: previousMessages === 0,
    hasQuote: Boolean(hasQuote),
    isThinking: Boolean(thinking),
    apps: count(tools, 'tools'),
    reply: end
      ? { end, length: reply.length, hasAsked: /[?？؟][^\p{L}\p{N}]*$/u.test(reply.slice(-40)) }
      : undefined,
  };
}

// Bound the common prefix by the caret. Inserting an "a" into "aaa" is otherwise ambiguous.
function difference(before, after, limit, start, end, caret) {
  // Replacing "moon" with "sun" also replaces the shared "n".
  // Honor a known selection when both sides of the selection are intact.
  if (
    start < end &&
    caret >= start &&
    after.slice(0, start) === before.slice(0, start) &&
    after.slice(caret) === before.slice(end)
  ) {
    return { at: start, added: caret - start, removed: end - start };
  }
  const shorter = Math.min(before.length, after.length);
  let at = 0;
  while (at < Math.min(limit, shorter) && before[at] === after[at]) at++;
  let kept = 0;
  while (kept < shorter - at && before.at(-kept - 1) === after.at(-kept - 1)) kept++;
  return { at, added: after.length - at - kept, removed: before.length - at - kept };
}

let loading;

/** Download only on a cache miss. Concurrent fields share the same load. */
export async function createPrompter(context = {}) {
  loading ??= loadWeights()
    .then(readTables)
    .catch((error) => {
      loading = undefined;
      throw error;
    });
  return createSession(await loading, context);
}

/** Run a trusted local model without making a request. */
export function createPrompterFromWeights(weights, context = {}) {
  return createSession(readTables(weights), context);
}

/** Each field keeps independent draft state. */
function createSession(tables, context) {
  let model, reader, approach, reading, text, start, end, fileCount, lastAt, readAt;

  function reset(next = {}) {
    const chat = chatFor(next);
    model = createTypingModel(tables);
    reader = createTypingReader(chat);
    approach = createSendApproach();
    reading = lastAt = readAt = undefined;
    text = '';
    start = end = fileCount = 0;
    if (chat.reply) model.prepare(chat.reply.end);
  }

  function time(at) {
    if (!Number.isFinite(at) || at < 0 || (lastAt !== undefined && at < lastAt))
      throw new RangeError('Use nondecreasing timestamps in milliseconds');
    return at;
  }

  function record(event, at) {
    const step = { ...event, ms: lastAt === undefined ? 0 : Math.min(600_000, at - lastAt) };
    lastAt = at;
    approach.read(step);
    if (reader.read(step)) {
      reading = undefined;
      readAt = at;
    }
  }

  function predict(at = performance.now()) {
    time(at);
    if (!text.trim() && !fileCount) return { typed: 0, finished: 0, ending: '' };
    reading ??= model.read(reader.moment(lettersOf(text)));
    const scores = model.confidence(reading, at - readAt);
    const motion = approach.numbers(at - lastAt);
    const { typed, finished } = motion ? model.approach(motion, scores) : scores;
    return { typed, finished, ending: reading.ending };
  }

  function score(at) {
    return predict(at).typed;
  }

  function update(
    value,
    {
      at = performance.now(),
      source = 'typed',
      selectionStart = value.length,
      selectionEnd = selectionStart,
    } = {},
  ) {
    time(at);
    if (typeof value !== 'string' || !sources.has(source))
      throw new TypeError('Invalid field value or edit source');
    if (
      count(selectionStart, 'selectionStart') > count(selectionEnd, 'selectionEnd') ||
      selectionEnd > value.length
    )
      throw new RangeError('Selection outside the field');
    if (text !== value) {
      const limit =
        source === 'app' || source === 'dictated' ? text.length : Math.min(start, selectionStart);
      const edit = difference(text, value, limit, start, end, selectionStart);
      record({ kind: 'edit', source, ...edit }, at);
      text = value;
      start = end = edit.at + edit.added;
    }
    if (start !== selectionStart || end !== selectionEnd) {
      start = selectionStart;
      end = selectionEnd;
      record({ kind: 'caret', at: start, selected: end - start }, at);
    }
    return score(at);
  }

  function observe(signal, at = performance.now()) {
    time(at);
    const { kind } = signal;
    if (kind === 'files') {
      const { ready, pending = 0, failed = 0 } = signal;
      fileCount = count(ready, 'ready') + count(pending, 'pending') + count(failed, 'failed');
      record({ kind, ready, pending, failed }, at);
    } else if (kind === 'mouse') {
      const { away, moved } = signal;
      if (![away, moved].every((n) => Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER))
        throw new RangeError('Pointer distances must be non-negative pixels');
      record({ kind, away, moved }, at);
    } else if (kind === 'options') {
      record({ kind, chosen: count(signal.chosen, 'chosen') }, at);
    } else if (marks.has(kind)) {
      record({ kind }, at);
    } else throw new TypeError('Unknown signal');
    return score(at);
  }

  reset(context);
  return { update, observe, score, predict, reset };
}
