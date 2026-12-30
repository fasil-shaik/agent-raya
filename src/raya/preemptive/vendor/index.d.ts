/** Optional context for one draft. The default is a new English conversation on a keyboard. */
export interface Context {
  touch?: boolean;
  language?: string;
  reply?: string;
  previousMessages?: number;
  hasQuote?: boolean;
  thinking?: boolean;
  tools?: number;
}

export interface Edit {
  /** Milliseconds on a monotonic clock. Defaults to performance.now(). */
  at?: number;
  source?: 'typed' | 'pasted' | 'composed' | 'dictated' | 'app';
  /** Selection after this edit, in UTF-16 code units. Defaults to the end of the draft. */
  selectionStart?: number;
  selectionEnd?: number;
}

export type Signal =
  | { kind: 'files'; ready: number; pending?: number; failed?: number }
  | { kind: 'mouse'; away: number; moved: number }
  | { kind: 'options'; chosen: number }
  | {
      kind:
        | 'on_send'
        | 'off_send'
        | 'away'
        | 'back'
        | 'hidden'
        | 'shown'
        | 'open'
        | 'closed'
        | 'waiting'
        | 'sendable';
    };

export interface Prediction {
  /** Score of the draft exactly as supplied. */
  typed: number;
  /** Score of the draft with the predicted suffix appended. Zero if no suffix is available. */
  finished: number;
  /** Missing part of the last word, or the empty string. */
  ending: string;
}

export interface Prompter {
  /** Supply the entire field after an edit or a selection change. Returns the score as typed. */
  update(text: string, edit?: Edit): number;
  /** Supply a change outside the text. Returns the score as typed. */
  observe(signal: Signal, at?: number): number;
  /** Read the current score without adding a new event. */
  score(at?: number): number;
  /** Read the two scores and the optional completion without changing the draft. */
  predict(at?: number): Prediction;
  /** Forget this draft and its context. Supply new context for the next draft, if needed. */
  reset(context?: Context): void;
}

/** Fetch and verify the model when needed, then create an independent draft. */
export function createPrompter(context?: Context): Promise<Prompter>;

/** Supply your own trusted, parsed parameter file. This path runs entirely offline. */
export function createPrompterFromWeights(weights: object, context?: Context): Prompter;
