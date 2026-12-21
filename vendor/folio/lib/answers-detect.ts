/**
 * Single source of truth for detecting collapsible answer blocks and mapping
 * reader answer preferences into print shell answer modes.
 *
 * Shared by `ReaderPrefs`, `Header`, `answers-appendix`, and `routes/print.astro`
 * so page-level answer presence is NEVER guessed from global config booleans.
 */

import type { AnswerMode } from "./reader-prefs.js";

export const ANSWER_BLOCK_SELECTOR = "details[data-answer]";

export type PrintAnswerMode = "open" | "closed" | "end";

const FENCED_CODE_RE = /(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const ANSWER_TAG_RE = /<details\b[^>]*\bdata-answer(?:\s*=|\s|>|\/)/i;

/**
 * Build-time / SSR detection of collapsible `<details data-answer>` blocks.
 *
 * - Prefers rendered HTML when available (fenced code examples are already
 *   HTML-escaped as `&lt;details` and therefore never cause false positives).
 * - When only raw Markdown/MDX source is available, strips fenced and inline
 *   code spans before matching `<details ... data-answer>`.
 */
export function hasAnswerBlocksInContent(renderedHtml?: string, rawBody?: string): boolean {
  if (renderedHtml && ANSWER_TAG_RE.test(renderedHtml)) {
    return true;
  }
  if (!rawBody) return false;
  const withoutFences = rawBody.replace(FENCED_CODE_RE, "\n").replace(INLINE_CODE_RE, "");
  return ANSWER_TAG_RE.test(withoutFences);
}

/** Authoritative DOM check for collapsible answer blocks in a rendered document. */
export function documentHasAnswerBlocks(scope: ParentNode = document): boolean {
  return scope.querySelector(ANSWER_BLOCK_SELECTOR) !== null;
}

/**
 * Maps the reader default answer preference into the print shell's 3-state mode:
 * - `"end"` -> `"end"` (appendix page)
 * - `"hidden"` -> `"closed"` (questions only, hide answers)
 * - `"expanded"`, `"collapsed"`, or unset -> `"open"` (print paper defaults to expanded)
 */
export function printAnswerModeFromPref(
  pref: AnswerMode | string | null | undefined
): PrintAnswerMode {
  if (pref === "end") return "end";
  if (pref === "hidden") return "closed";
  return "open";
}
