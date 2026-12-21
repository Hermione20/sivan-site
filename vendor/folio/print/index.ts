/**
 * Starlight Folio — print export helpers and route conflict guard.
 */

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

/**
 * Normalizes a docs collection entry id into its `/print/[...slug]` parameter.
 */
export function printSlugFromDocId(id: string): string {
  return id.replace(/^\/+|\/+$/g, "");
}

/**
 * Builds the public `/print/...` URL for a given docs collection entry id.
 */
export function printHrefForDocId(id: string): string {
  const slug = printSlugFromDocId(id);
  return `/print/${slug}/`;
}

/**
 * Checks whether a docs collection entry should emit a print route and print trigger.
 * Draft pages and password-protected pages are always excluded.
 */
export function isPrintableEntry(data: {
  printable?: boolean;
  draft?: boolean;
  contentPassword?: string;
}): boolean {
  return data.printable === true && data.draft !== true && data.contentPassword === undefined;
}

/**
 * Verifies that the consumer project does not define a colliding file or directory
 * under `src/pages/` for an injected Folio route (such as `print`, `search`, or `categories`).
 *
 * Throws an actionable error instead of silently shadowing user routes.
 */
export function assertNoRouteConflict(srcDir: URL | string, routeSegment: string): void {
  const baseDir = typeof srcDir === "string" ? srcDir : fileURLToPath(srcDir);
  const clean = routeSegment.replace(/^\/+|\/+$/g, "");
  if (!clean) return;

  const pagesDir = join(baseDir, "pages");
  const candidates = [
    join(pagesDir, clean),
    join(pagesDir, `${clean}.astro`),
    join(pagesDir, `${clean}.ts`),
    join(pagesDir, `${clean}.js`),
    join(pagesDir, `${clean}.md`),
    join(pagesDir, `${clean}.mdx`),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      throw new Error(
        `[starlight-theme-folio] Route conflict detected: "${candidate}" collides with the injected "/${clean}" route. ` +
          `Remove or rename that file, or disable the corresponding Folio feature option.`
      );
    }
  }
}
