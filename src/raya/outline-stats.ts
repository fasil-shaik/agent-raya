// Agent Raya, milestone 2 (element index to save tokens).
//
// The browser-control perception tier already turns a page into a compact outline with durable element refs, and
// after an action it can send the model only the changes since the last outline (see
// src/browser-control/core/perception/diff.ts). These helpers put rough numbers on that saving, so Raya can log
// tokens per step and prove milestone 2 with data instead of a guess.
//
// estimateTokens and tokenSavings are the layer's own estimator (src/browser-control/core/perception/tokens.ts),
// re-exported here so Raya's reporting and the layer's SnapshotData.tokens always agree.
import { estimateTokens } from '@src/browser-control';
export { estimateTokens, tokenSavings } from '@src/browser-control';
export type { TokenSavings } from '@src/browser-control';

export interface TextStats {
  lines: number;
  chars: number;
  estimatedTokens: number;
}

export function textStats(text: string): TextStats {
  return {
    lines: text ? text.split('\n').length : 0,
    chars: text.length,
    estimatedTokens: estimateTokens(text),
  };
}

export interface DiffSavings {
  // Same idea as the layer's TokenSavings, kept for Day 4's API; diffSavings returns savedFraction (0-1).
  /** Resending the whole outline after the action. */
  full: TextStats;
  /** Sending only the rendered changes since the last outline. */
  changes: TextStats;
  /** Estimated tokens saved on the step, and the same saving as a share of the full outline. */
  savedTokens: number;
  savedFraction: number;
}

/** Compares resending a full outline with sending only the changes rendered from a snapshot diff. */
export function diffSavings(fullOutline: string, renderedChanges: string): DiffSavings {
  const full = textStats(fullOutline);
  const changes = textStats(renderedChanges);
  const savedTokens = full.estimatedTokens - changes.estimatedTokens;
  return {
    full,
    changes,
    savedTokens,
    savedFraction: full.estimatedTokens === 0 ? 0 : savedTokens / full.estimatedTokens,
  };
}
