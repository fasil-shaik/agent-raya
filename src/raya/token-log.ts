// Agent Raya, milestone 2 (element index to save tokens).
//
// The layer reports each step's savings in SnapshotData.tokens (see src/browser-control/core/perception/tokens.ts).
// TokenLog accumulates those per session, so the side panel can answer "how many tokens did this run save?" and the
// log can persist to chrome.storage later (toJSON/fromJSON; the shape is plain data).
import type { TokenSavings } from '@src/browser-control';

/** One step's numbers, copied from SnapshotData.tokens. Step numbers are 1-based, in record order. */
export interface StepRecord extends TokenSavings {
  step: number;
}

export interface TokenTotals {
  steps: number;
  sent: number;
  /** What the same steps would have cost as full outlines. */
  full: number;
  saved: number;
  /** Whole-percent share saved overall (0 when nothing was recorded). */
  savedPct: number;
}

/** A run longer than this has bigger problems than its log; the oldest steps drop out of the detail list. */
const MAX_STEPS = 1_000;

export class TokenLog {
  #steps: StepRecord[] = [];

  static fromJSON(json: unknown): TokenLog {
    const log = new TokenLog();
    if (!Array.isArray(json)) return log;
    for (const item of json) log.#push(sanitize(item));
    return log;
  }

  get size(): number {
    return this.#steps.length;
  }

  /** Adds one step from a snapshot result's tokens field and returns the stored record. */
  record(tokens: TokenSavings): StepRecord {
    return this.#push(sanitize(tokens));
  }

  totals(): TokenTotals {
    const sent = this.#steps.reduce((sum, s) => sum + s.sent, 0);
    const full = this.#steps.reduce((sum, s) => sum + s.full, 0);
    const saved = full - sent;
    return {
      steps: this.#steps.length,
      sent,
      full,
      saved,
      savedPct: full === 0 ? 0 : Math.round((saved / full) * 100),
    };
  }

  toJSON(): StepRecord[] {
    return [...this.#steps];
  }

  #push(record: StepRecord): StepRecord {
    const next = { ...record, step: record.step > 0 ? record.step : (this.#steps.at(-1)?.step ?? 0) + 1 };
    this.#steps.push(next);
    if (this.#steps.length > MAX_STEPS) this.#steps.shift();
    return next;
  }
}

const nonNegativeInt = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

/** Coerces anything (a tokens field, a stored record, garbage) into a sane record. */
function sanitize(input: unknown): StepRecord {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const sent = nonNegativeInt(raw.sent);
  const full = Math.max(nonNegativeInt(raw.full), sent);
  const saved = full - sent;
  return {
    step: nonNegativeInt(raw.step),
    sent,
    full,
    saved,
    savedPct: full === 0 ? 0 : Math.round((saved / full) * 100),
  };
}
