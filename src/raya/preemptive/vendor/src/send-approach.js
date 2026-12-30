// The pointer network sees distance, direction, speed and how long the pointer
// has rested. Keep aggregate totals and only the last 200 ms of the path.
const WINDOW_MS = 200;
const STEP_MS = 50;

export function createSendApproach() {
  let clock = 0;
  let typedAt = 0;
  let wasOnSend = false;
  let first, before;
  let recent = [];
  let farthest = 0;
  let distance = 0;
  let count = 0;

  function read(step) {
    clock += step.ms;
    if (step.kind === 'mouse') {
      farthest = Math.max(farthest, step.away);
      distance += step.moved;
      count++;
      const point = { at: clock, away: step.away, distance };
      first ??= point;
      if (recent.at(-1)?.at === clock) recent.pop();
      recent.push(point);
      while (recent[0].at <= clock - WINDOW_MS) before = recent.shift();
    } else if (step.kind === 'edit' || step.kind === 'off_send' || step.kind === 'on_send') {
      recent = [];
      first = before = undefined;
      count = distance = farthest = 0;
      if (step.kind === 'edit') {
        typedAt = clock;
        wasOnSend = false;
      } else if (step.kind === 'off_send') wasOnSend = true;
    }
  }

  function numbers(waited) {
    if (!first) return null;
    const now = recent.at(-1);
    const time = clock + waited;
    const from = before ?? first;
    const took = Math.max(STEP_MS, now.at - from.at);
    const came = from.away - now.away;
    const speed = came / took;
    const path = Math.max(1, distance - (before?.distance ?? 0));
    return Float32Array.of(
      Math.log1p(now.away) / 8,
      (farthest - now.away) / Math.max(1, farthest),
      Math.max(-1, Math.min(1, came / path)),
      Math.asinh(4 * speed) / 4,
      Math.log1p(path / took) / 2,
      Math.log1p(time - now.at) / 10,
      Math.log1p(time - first.at) / 10,
      Math.log1p(distance) / 10,
      Math.log1p(farthest - now.away) / 8,
      Math.log1p(count) / 5,
      Math.log1p(time - typedAt) / 12,
      Math.log1p(speed <= 0.01 ? 10_000 : now.away / speed) / 10,
      Number(wasOnSend),
    );
  }

  return { read, numbers };
}
