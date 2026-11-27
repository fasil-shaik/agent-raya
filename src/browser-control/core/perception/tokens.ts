// Rough token accounting for what a step sends the model. One estimator for the whole app: the layer reports
// per-step savings in SnapshotData.tokens, and src/raya/outline-stats.ts re-exports it for Raya's reporting.
import type { TokenSavings } from '../../protocol/results';

/** Rough estimate for English UI text: about 4 characters per token. Good enough to compare step sizes. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Compares what a step sent the model with what the full outline would have cost. */
export function tokenSavings(fullText: string, sentText: string): TokenSavings {
  const full = estimateTokens(fullText);
  const sent = estimateTokens(sentText);
  const saved = full - sent;
  return { sent, full, saved, savedPct: full === 0 ? 0 : Math.round((saved / full) * 100) };
}
