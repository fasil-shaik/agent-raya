// Whether a draft stands on its own, or leans on the page the user is looking at.
//
// The reason this matters: a run reads the active tab and attaches an outline of it to the user's message before the
// model is asked. An early start, made before Send, has no such outline. So a reused early answer is right for a
// question that carries all of its own context and can be wrong for "summarise this page", because that answer was
// written by a model that never saw the page.
//
// The rule is by code, not by a model, so it is the same every time and cheap to test. It is deliberately blunt: a
// draft it cannot place is treated as leaning on the page. Being wrong that way costs the head start and nothing else;
// being wrong the other way shows an answer about a page the model never read.

/** Names for the thing on screen. */
const NAMES_PAGE =
  /\b(this|that|the|your|current)\s+(page|tab|site|website|web ?page|screen|window|article|post|thread|form|list|table|menu|cart|checkout|document|pdf)\b/i;

/** Pointing at the page without naming it. */
const POINTS_HERE = /\bhere\b|\bthis one\b|\bthat one\b|\bon (it|this|that)\b|\bin (it|this|that)\b/i;

/** Asking Raya to do something, which is the page's business, not a question's. */
const ASKS_FOR_ACTION =
  /^\s*(click|tap|scroll|fill|type|enter|press|open|go|navigate|visit|download|upload|book|buy|order|add|remove|select|choose|submit|search|find|copy|paste|save|delete|close|switch|drag|hover|check|tick|uncheck|log ?in|sign ?in|sign ?up|refresh|reload)\b/i;

/** A short draft that leans on a bare pronoun has nothing else to stand on. */
const BARE_PRONOUN = /\b(it|its|this|that|these|those|they|them|their)\b/i;

/**
 * True when the draft carries its own context: a question or a statement that does not point at the page. Only such a
 * draft may be started early.
 */
export function isSelfContained(text: string): boolean {
  const draft = text.trim();
  if (!draft) return false;
  if (NAMES_PAGE.test(draft)) return false;
  if (POINTS_HERE.test(draft)) return false;
  if (ASKS_FOR_ACTION.test(draft)) return false;
  // A short question with a bare "it" or "this" is pointing at something the early start cannot see.
  if (draft.length < 80 && BARE_PRONOUN.test(draft)) return false;
  return true;
}
