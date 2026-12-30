import {
  EVENT_NUMBERS,
  isGapKind,
  isLetterKind,
  lettersOf,
  openWordOf,
  textOfLetter,
  WAIT_NUMBERS,
  waitNumbers,
} from './typing-moment.js';
// Keep the end-of-message logit on the same scale as the text features.
const OVER_SCALE = 4;
// Discard completions that run past this limit.
const LONGEST_ENDING = 14;
// Cap the length feature at eight characters.
const MANY_LETTERS = 8;
// Normalize log odds for the pointer network.
const ODDS_SCALE = 5;
// All instances share the decoded parameters. Each input has its own recurrent state.
export function createTypingModel(tables) {
  const table = (name) => {
    const found = tables.get(name);
    if (found === undefined) throw new Error(`typing model: no ${name}`);
    return found;
  };
  const letters = table('letter.weight');
  const kinds = table('kind.weight');
  const text = readNetwork(table, 'text');
  const events = readNetwork(table, 'event');
  const wait = table('wait.weight');
  const readLayer = (name) => ({
    bias: table(`${name}.bias`).values,
    weight: table(`${name}.weight`),
  });
  const look = table('look.weight');
  const into = readLayer('into');
  const start = readLayer('start');
  const next = readLayer('next');
  const over = readLayer('over');
  const gist = readLayer('gist');
  const still = readLayer('still');
  const mid = readLayer('mid');
  const out = readLayer('out');
  const way = readLayer('way');
  const odds = readLayer('odds');
  // Cache the previous reply and the initial state it produced.
  let above = {
    reply: new Uint16Array(0),
    state: new Float32Array(text.size),
  };
  // Cache the recurrent state after each character in the current window.
  let known = { letters: new Uint16Array(0), start: above.state, states: [] };
  // The two extra features encode case and accents.
  function readLetter(code, state) {
    const width = letters.columns;
    const letter = new Float32Array(width + 2);
    const from = (code & 127) * width;
    letter.set(letters.values.subarray(from, from + width));
    letter[width] = (code >> 7) & 1;
    letter[width + 1] = (code >> 8) & 1;
    return advance(text, letter, state);
  }
  // Combine the last state of the previous reply with an attention-weighted average.
  // A new conversation starts from a zero state.
  function startUnder(reply) {
    if (isSameWindow(reply, above.reply)) return above.state;
    let state = new Float32Array(text.size);
    if (reply.length > 0) {
      const states = Array.from(reply, (code) => (state = readLetter(code, state)));
      const scores = states.map((read) => dot(look, 0, read));
      const highest = Math.max(...scores);
      const shares = Float32Array.from(scores, (score) => Math.exp(score - highest));
      const all = shares.reduce((sum, share) => sum + share, 0);
      // The end of the reply, then the places in it that tell most.
      const said = new Float32Array(2 * text.size);
      said.set(state);
      for (let at = 0; at < text.size; at += 1) {
        let sum = 0;
        for (const [index, read] of states.entries()) sum += (shares[index] ?? 0) * (read[at] ?? 0);
        said[text.size + at] = sum / all;
      }
      state = layer(start, layer(into, said).map(Math.tanh)).map(Math.tanh);
    }
    above = { reply, state };
    return state;
  }
  // Extend one word greedily until a word boundary is more likely.
  function finish(typed, read) {
    const asTyped = { ending: '', state: read, sure: 0 };
    const word = openWordOf(typed);
    if (word === undefined) return asTyped;
    let { ending, state } = asTyped;
    let sure = 1;
    while (ending.length <= LONGEST_ENDING) {
      const { chance, gap, letter } = nextOf(layer(next, state));
      const [isOver = 0] = layer(over, state).map(sigmoid);
      const isWhole = isOver + (1 - isOver) * gap;
      if (isWhole >= 0.5) return { ending, state, sure: sure * isWhole };
      sure *= (1 - isOver) * chance;
      ending += textOfLetter(letter | word.flags);
      state = readLetter(letter | word.flags, state);
    }
    return asTyped;
  }
  return {
    // Pointer motion shifts the log odds of both candidates.
    approach(numbers, { finished, typed }) {
      const now = oddsOf(Math.max(finished, typed)) / ODDS_SCALE;
      const seen = layer(way, Float32Array.of(...numbers, now));
      const [more = 0] = layer(
        odds,
        seen.map((value) => Math.max(0, value)),
      );
      return {
        finished: finished === 0 ? 0 : sigmoid(oddsOf(finished) + more),
        typed: sigmoid(oddsOf(typed) + more),
      };
    },
    // Run only the scoring layers during a pause.
    confidence(reading, waited) {
      const waits = waitNumbers(reading, waited);
      const wide = Float32Array.from(reading.still);
      for (let row = 0; row < wide.length; row += 1) {
        let sum = wide[row] ?? 0;
        for (let column = 0; column < WAIT_NUMBERS; column += 1)
          sum += (wait.values[row * WAIT_NUMBERS + column] ?? 0) * (waits[column] ?? 0);
        wide[row] = Math.max(0, sum);
      }
      const middle = layer(mid, wide);
      for (let row = 0; row < middle.length; row += 1) middle[row] = Math.max(0, middle[row] ?? 0);
      const [typed = 0, finished = 0] = layer(out, middle).map(sigmoid);
      return { finished: reading.ending === '' ? 0 : finished, typed };
    },
    // Encode the previous reply before typing starts.
    prepare(reply) {
      startUnder(lettersOf(reply));
    },
    // Read an edit or a change to the surrounding context.
    read(moment) {
      const under = startUnder(moment.reply);
      // Reuse the unchanged prefix when the reply stays the same.
      let same = 0;
      const isSameReply = under === known.start;
      const most = isSameReply ? known.states.length : 0;
      while (same < most && moment.letters[same] === known.letters[same]) same += 1;
      const isSame = isSameReply && same === known.states.length && same === moment.letters.length;
      const states = known.states.slice(0, same);
      let state = states.at(-1) ?? under;
      for (const code of moment.letters.subarray(same)) states.push((state = readLetter(code, state)));
      // A caret or menu change leaves the previous completion valid.
      const finished = (isSame ? known.finished : undefined) ?? finish(moment.letters, state);
      known = { finished, letters: moment.letters, start: under, states };
      const input = new Float32Array(still.weight.columns);
      let at = 0;
      const tell = (numbers) => {
        input.set(numbers, at);
        at += numbers.length;
      };
      // Append the text summary and the end-of-message logit.
      const tellText = (read) => {
        tell(layer(gist, read).map(Math.tanh));
        tell(layer(over, read).map((isOver) => isOver / OVER_SCALE));
      };
      tellText(state);
      const event = new Float32Array(kinds.columns + EVENT_NUMBERS);
      state = new Float32Array(events.size);
      for (const [index, kind] of moment.eventKinds.entries()) {
        const from = kind * kinds.columns;
        event.set(kinds.values.subarray(from, from + kinds.columns));
        const first = index * EVENT_NUMBERS;
        event.set(moment.eventNumbers.subarray(first, first + EVENT_NUMBERS), kinds.columns);
        state = advance(events, event, state);
      }
      tell(state);
      tell(moment.context);
      const { ending, sure } = finished;
      tellText(finished.state);
      tell([Number(ending !== ''), sure, Math.min(ending.length, MANY_LETTERS) / MANY_LETTERS]);
      return {
        ending,
        letterGap: moment.letterGap,
        sinceChange: moment.sinceChange,
        still: layer(still, input),
      };
    },
  };
}
function advance(network, input, state) {
  const { fromInput, fromState, inputBias, size, stateBias } = network;
  const next = new Float32Array(size);
  for (let row = 0; row < size; row += 1) {
    const forget = sigmoid(
      dot(fromInput, row, input) +
        (inputBias[row] ?? 0) +
        dot(fromState, row, state) +
        (stateBias[row] ?? 0),
    );
    const keep = sigmoid(
      dot(fromInput, size + row, input) +
        (inputBias[size + row] ?? 0) +
        dot(fromState, size + row, state) +
        (stateBias[size + row] ?? 0),
    );
    const fresh = Math.tanh(
      dot(fromInput, 2 * size + row, input) +
        (inputBias[2 * size + row] ?? 0) +
        forget * (dot(fromState, 2 * size + row, state) + (stateBias[2 * size + row] ?? 0)),
    );
    next[row] = (1 - keep) * fresh + keep * (state[row] ?? 0);
  }
  return next;
}
function dot({ columns, values }, row, input) {
  let sum = 0;
  const from = row * columns;
  for (let column = 0; column < columns; column += 1)
    sum += (values[from + column] ?? 0) * (input[column] ?? 0);
  return sum;
}
function isSameWindow(one, other) {
  return one.length === other.length && one.every((code, index) => code === other[index]);
}
function layer({ bias, weight }, input) {
  const output = new Float32Array(weight.rows);
  for (let row = 0; row < weight.rows; row += 1)
    output[row] = dot(weight, row, input) + (bias[row] ?? 0);
  return output;
}
// Sum the probability of a word boundary and find the most likely next letter.
function nextOf(scores) {
  const highest = Math.max(...scores);
  let all = 0;
  let gap = 0;
  let letter = scores.findIndex((_, kind) => isLetterKind(kind));
  for (const [kind, score] of scores.entries()) {
    const chance = Math.exp(score - highest);
    all += chance;
    if (isGapKind(kind)) gap += chance;
    if (isLetterKind(kind) && score > (scores[letter] ?? 0)) letter = kind;
  }
  return { chance: Math.exp((scores[letter] ?? 0) - highest) / all, gap: gap / all, letter };
}
function oddsOf(confidence) {
  const sure = Math.min(1 - 1e-5, Math.max(1e-5, confidence));
  return Math.log(sure / (1 - sure));
}
function readNetwork(table, name) {
  const fromState = table(`${name}.weight_hh_l0`);
  return {
    fromInput: table(`${name}.weight_ih_l0`),
    fromState,
    inputBias: table(`${name}.bias_ih_l0`).values,
    size: fromState.columns,
    stateBias: table(`${name}.bias_hh_l0`).values,
  };
}
export function readTables({ data, tables }) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const read = new Map();
  let at = 0;
  for (const { name, scale, shape } of tables) {
    const [rows = 1, columns = 1] = shape;
    const values = new Float32Array(rows * columns);
    for (let index = 0; index < values.length; index += 1, at += 2)
      values[index] = view.getInt16(at, true) * scale;
    read.set(name, { columns, rows, values });
  }
  if (at !== bytes.length) throw new Error('Unexpected tensor data');
  return read;
}
function sigmoid(value) {
  return 1 / (1 + Math.exp(-value));
}
