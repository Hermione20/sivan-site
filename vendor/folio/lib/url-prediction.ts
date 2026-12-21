/**
 * Pure, browser-safe 404 URL prediction & subcategory suggestion engine.
 *
 * Implements BrushUp's URL normalization, boundary-prefix detection, directory
 * prefix + IDF token + 2-gram Dice + category affinity hybrid scoring, and
 * "Best match" confidence gating — while preserving non-ASCII / CJK slugs and
 * supporting multi-locale Starlight sites with optional `baseUrl` and `contentPrefix`.
 */

import type { FolioSiteRuntime } from "../options.js";
import { resolveLocaleFromPath, stripBasePath } from "./locale.js";
import {
  buildDfMap,
  commonPrefixDepth,
  idfWeight,
  pairRowsWithFixedFirst,
  pairSimilarHeightRows,
  pickFallbackDocsByCategory,
  recencyBonus,
  tokenizeUrlSegments,
  toRecommendation,
  type IndexedRelatedDoc,
  type RelatedRecommendation,
} from "./related.js";

export interface Normalized404Path {
  lowerDecoded: string;
  canonicalRaw: string;
  cleaned: string;
  matchedCat: string;
}

export interface Scored404Item {
  doc: IndexedRelatedDoc;
  score: number;
  signalScore: number;
  boundaryPrefix: boolean;
  exactSlug: boolean;
  slugSim: number;
}

export interface Prediction404Result {
  norm: Normalized404Path;
  scored: Scored404Item[];
  topGap: number;
  confident: boolean;
}

export interface NotFoundCategoryChild {
  path: string;
  name: string;
  n: number;
}

export interface NotFoundCategoryNode {
  name: string;
  n: number;
  children: NotFoundCategoryChild[];
}

export interface NotFoundCategoryGrid {
  categoryPath: string;
  node: NotFoundCategoryNode;
  items: NotFoundCategoryChild[];
  focusedPath?: string;
  hasMore: boolean;
  totalCount: number;
  cols: 1 | 2 | 3;
}

export interface Normalize404Options {
  contentPrefix?: string;
  categoriesBasePath?: string;
  sortedKeys?: string[];
}

export interface Predict404Options {
  contentPrefix?: string;
  categoriesBasePath?: string;
  now?: number;
}

function charBigrams(s: string): string[] {
  const lower = s.toLowerCase();
  const out: string[] = [];
  for (let i = 0; i < lower.length - 1; i += 1) {
    out.push(lower.slice(i, i + 2));
  }
  return out;
}

/** Character 2-gram Dice similarity in `[0, 1]`, resilient to typos and truncation. */
export function diceBigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const bigramsA = charBigrams(a);
  const bigramsB = charBigrams(b);
  if (!bigramsA.length || !bigramsB.length) return 0;

  const counts = new Map<string, number>();
  for (const bg of bigramsB) counts.set(bg, (counts.get(bg) ?? 0) + 1);

  let hit = 0;
  for (const bg of bigramsA) {
    const n = counts.get(bg) ?? 0;
    if (n > 0) {
      hit += 1;
      counts.set(bg, n - 1);
    }
  }
  return (2 * hit) / (bigramsA.length + bigramsB.length);
}

/**
 * Builds a normalized prefix -> categoryPath lookup table from configured
 * category paths, optional `contentPrefix`, `categoriesBasePath`, and user `pathAliases`.
 */
export function buildCategoryPrefixes(
  categoryPaths: readonly string[],
  options: {
    contentPrefix?: string;
    categoriesBasePath?: string;
    pathAliases?: Record<string, string>;
  } = {}
): Record<string, string> {
  const map: Record<string, string> = {};
  const cleanContent = (options.contentPrefix ?? "").replace(/^\/+|\/+$/g, "").toLowerCase();
  const cleanCatBase = (options.categoriesBasePath ?? "/categories")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  const singularContent =
    cleanContent.length > 2 && cleanContent.endsWith("s") ? cleanContent.slice(0, -1) : "";

  for (const rawPath of categoryPaths) {
    const catPath = rawPath.replace(/^\/+|\/+$/g, "");
    if (!catPath) continue;
    const lowerCat = catPath.toLowerCase();
    map[`/${lowerCat}`] = catPath;
    if (cleanCatBase) {
      map[`/${cleanCatBase}/${lowerCat}`] = catPath;
    }
    if (cleanContent) {
      map[`/${cleanContent}/${lowerCat}`] = catPath;
      if (singularContent) {
        map[`/${singularContent}/${lowerCat}`] = catPath;
        const short = lowerCat.split("/").slice(1).join("/");
        if (short && !map[`/${singularContent}/${short}`]) {
          map[`/${singularContent}/${short}`] = catPath;
        }
      }
    }
  }

  if (options.pathAliases) {
    for (const [rawKey, rawTarget] of Object.entries(options.pathAliases)) {
      const key = `/${rawKey.trim().replace(/^\/+|\/+$/g, "")}`.toLowerCase();
      const target = rawTarget.trim().replace(/^\/+|\/+$/g, "");
      if (key.length > 1 && target) {
        map[key] = target;
      }
    }
  }

  return map;
}

/**
 * Strips configured `baseUrl` and active locale prefix from a request pathname
 * so URL prediction operates uniformly across root and non-root locales.
 */
export function stripBaseAndLocalePath(
  pathname: string,
  site: FolioSiteRuntime,
  baseUrl?: string
): { localeCode: string; localePath: string } {
  const localeCtx = resolveLocaleFromPath(pathname, site, baseUrl);
  let clean = stripBasePath(pathname, baseUrl).replace(/^\/+|\/+$/g, "");
  if (localeCtx.prefix) {
    if (clean === localeCtx.prefix) clean = "";
    else if (clean.startsWith(`${localeCtx.prefix}/`)) {
      clean = clean.slice(localeCtx.prefix.length + 1);
    }
  }
  return {
    localeCode: localeCtx.code,
    localePath: clean ? `/${clean}` : "/",
  };
}

/**
 * Decodes a 404 path, probes optional `contentPrefix`, resolves category prefixes
 * and legacy aliases, and trims trailing Markdown link fragments / punctuation
 * without stripping legitimate non-ASCII or CJK slug characters.
 */
export function normalize404Path(
  rawInput: string,
  prefixes: Record<string, string>,
  options: Normalize404Options = {}
): Normalized404Path {
  const sortedKeys =
    options.sortedKeys ?? Object.keys(prefixes).sort((a, b) => b.length - a.length);
  const cleanContent = (options.contentPrefix ?? "").replace(/^\/+|\/+$/g, "").toLowerCase();
  const cleanCatBase = (options.categoriesBasePath ?? "/categories")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();

  let decoded = String(rawInput || "").trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    /* keep raw string if percent-encoding is malformed */
  }
  decoded = decoded.replace(/^https?:\/\/[^/]+/i, "");
  if (!decoded.startsWith("/")) decoded = `/${decoded}`;

  let lowerDecoded = decoded.replace(/\/+$/, "").toLowerCase();
  if (lowerDecoded && cleanContent) {
    const knownRoots = [cleanContent, cleanCatBase].filter(Boolean);
    if (cleanContent.endsWith("s") && cleanContent.length > 2) {
      knownRoots.push(cleanContent.slice(0, -1));
    }
    const hasKnownRoot = knownRoots.some(
      root => lowerDecoded === `/${root}` || lowerDecoded.startsWith(`/${root}/`)
    );
    if (!hasKnownRoot) {
      const probe = `/${cleanContent}${lowerDecoded}`;
      if (
        sortedKeys.some(k => probe === k || probe.startsWith(`${k}/`) || probe.startsWith(`${k} `))
      ) {
        lowerDecoded = probe;
      }
    }
  }

  let canonicalRaw = lowerDecoded;
  let matchedCat = "";
  for (const k of sortedKeys) {
    if (
      lowerDecoded === k ||
      lowerDecoded.startsWith(`${k}/`) ||
      lowerDecoded.startsWith(`${k} `)
    ) {
      matchedCat = prefixes[k];
      const basePrefix = cleanContent ? `/${cleanContent}/` : "/";
      canonicalRaw = `${basePrefix}${matchedCat}${lowerDecoded.slice(k.length)}`;
      break;
    }
  }

  const cleaned = canonicalRaw
    .replace(/\/+$/, "")
    // Strip Markdown link fragments or glued URLs at the end of a pasted link
    .replace(/\]?\(?https?:\/\/.*$/, "")
    // Strip template placeholders like `$p` / `$u.html`
    .replace(/\/?\s*\$[pu](?:\.html)?$/i, "")
    // Strip trailing whitespace and CJK/ASCII punctuation while preserving CJK/Unicode word chars
    .replace(/[\s\u3000-\u303f\uff00-\uffef、，。！？；："'‘’“”【】（）<>《》?.,;:!)\]}>]+$/g, "")
    .replace(/\/+$/, "");

  return { lowerDecoded, canonicalRaw, cleaned, matchedCat };
}

function stripLeadingRootSegments(
  inputPath: string,
  contentPrefix: string,
  categoriesBasePath: string
): string[] {
  const segs = inputPath
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(s => s && s !== "404" && s !== "404.html" && s !== "index.html");
  if (!segs.length) return segs;

  const first = segs[0].toLowerCase();
  const singularContent =
    contentPrefix.length > 2 && contentPrefix.endsWith("s") ? contentPrefix.slice(0, -1) : "";
  if (
    (contentPrefix && first === contentPrefix) ||
    (singularContent && first === singularContent) ||
    (categoriesBasePath && first === categoriesBasePath)
  ) {
    return segs.slice(1);
  }
  return segs;
}

/**
 * Scores all same-locale candidate documents against a broken URL and computes
 * whether the top match passes the confidence gate for a "Best match" badge.
 */
export function predict404Posts(
  rawInput: string,
  prefixes: Record<string, string>,
  docs: readonly IndexedRelatedDoc[],
  options: Predict404Options = {}
): Prediction404Result {
  const cleanContent = (options.contentPrefix ?? "").replace(/^\/+|\/+$/g, "").toLowerCase();
  const cleanCatBase = (options.categoriesBasePath ?? "/categories")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  const now = options.now ?? Date.now();
  const sortedKeys = Object.keys(prefixes).sort((a, b) => b.length - a.length);
  const norm = normalize404Path(rawInput, prefixes, {
    contentPrefix: cleanContent,
    categoriesBasePath: cleanCatBase,
    sortedKeys,
  });

  const segs = stripLeadingRootSegments(norm.cleaned, cleanContent, cleanCatBase);
  const inputSlug = segs[segs.length - 1] ?? "";
  const inputDirs = segs.slice(0, -1);
  const inputTokens = new Set(tokenizeUrlSegments(segs.join("/")));

  const docMeta = docs.map(doc => {
    const docPath = `/${doc.strippedId.replace(/^\/+|\/+$/g, "").toLowerCase()}`;
    const pSegs = stripLeadingRootSegments(docPath, cleanContent, cleanCatBase);
    return {
      docPath,
      docShortPath: pSegs.length ? `/${pSegs.join("/")}` : docPath,
      pSlug: pSegs[pSegs.length - 1] ?? "",
      pDirs: pSegs.slice(0, -1),
      tokens: new Set(tokenizeUrlSegments(pSegs.join("/"))),
    };
  });
  const tokenDf = buildDfMap(docMeta.map(m => m.tokens));

  const scored: Scored404Item[] = docs.map((doc, idx) => {
    const { docPath, docShortPath, pSlug, pDirs, tokens: pTokens } = docMeta[idx];

    let boundaryPrefix = false;
    const bases = docShortPath !== docPath ? [docPath, docShortPath] : [docPath];
    outer: for (const base of bases) {
      if (base.length <= 1) continue;
      for (const cand of [norm.lowerDecoded, norm.canonicalRaw, norm.cleaned]) {
        if (cand.startsWith(base)) {
          const restAfterBase = cand.slice(base.length);
          const nextChar = restAfterBase.slice(0, 1);
          // Match exact path, glued trailing punctuation/CJK junk (e.g. `/slug）` or `/slug打不开`),
          // or trailing slash + punctuation — never let a parent directory index (`/docs/user`)
          // false-match a broken child path (`/docs/user/installtion`).
          if (
            !nextChar ||
            (nextChar !== "/" && !/[a-z0-9_-]/i.test(nextChar)) ||
            (nextChar === "/" &&
              !/[a-z0-9\u00c0-\u024f\u4e00-\u9fff]/i.test(restAfterBase.slice(1)))
          ) {
            boundaryPrefix = true;
            break outer;
          }
        }
      }
    }

    const exactSlug = Boolean(inputSlug && inputSlug === pSlug);
    const maxDir = Math.max(inputDirs.length, pDirs.length);
    const dirScore = maxDir > 0 ? (commonPrefixDepth(inputDirs, pDirs) / maxDir) * 28 : 0;

    let interW = 0;
    let sumW = 0;
    for (const t of inputTokens) sumW += idfWeight(tokenDf, t);
    for (const t of pTokens) {
      const w = idfWeight(tokenDf, t);
      sumW += w;
      if (inputTokens.has(t)) interW += 2 * w;
    }
    const tokenScore = sumW > 0 ? (interW / sumW) * 24 : 0;
    const slugSim = diceBigramSimilarity(inputSlug, pSlug);
    const bigramScore = slugSim * 18;

    let catScore = 0;
    if (norm.matchedCat && doc.categoryPath) {
      if (doc.categoryPath === norm.matchedCat) catScore = 12;
      else if (
        doc.categoryPath.startsWith(`${norm.matchedCat}/`) ||
        norm.matchedCat.startsWith(`${doc.categoryPath}/`)
      ) {
        catScore = 7;
      } else if (doc.categoryPath.split("/")[0] === norm.matchedCat.split("/")[0]) {
        catScore = 2;
      }
    }

    const signalScore =
      (boundaryPrefix ? 95 + Math.min(5, pSlug.length / 10) : 0) +
      (exactSlug ? 45 : 0) +
      dirScore +
      tokenScore +
      bigramScore +
      catScore;
    const score = signalScore + recencyBonus(doc.timestamp, now) * 2;

    return { doc, score, signalScore, boundaryPrefix, exactSlug, slugSim };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score || b.doc.timestamp - a.doc.timestamp || a.doc.id.localeCompare(b.doc.id)
  );

  const t1 = scored[0];
  const t2 = scored[1];
  // Fix single-document locale edge case where no runner-up exists
  const topGap = t1 ? (t2 ? t1.score - t2.score : t1.score) : 0;
  const confident = Boolean(
    t1 &&
    t1.signalScore > 0 &&
    (t1.boundaryPrefix ||
      (t1.exactSlug && topGap >= 8) ||
      (t1.slugSim >= 0.72 && topGap >= 6) ||
      (t1.slugSim >= 0.58 && t1.score >= 42 && topGap >= 6))
  );

  return { norm, scored, topGap, confident };
}

/**
 * Selects up to `limit` 404 recommendations with height-balanced 2-column row
 * pairing. Preserves top-level-category round-robin fallback when URL clues are absent.
 */
export function select404Recommendations(
  prediction: Prediction404Result,
  limit: number,
  rand: () => number = Math.random
): RelatedRecommendation[] {
  const maxItems = Math.max(1, limit);
  const { scored, confident } = prediction;
  if (!scored.length) return [];

  const matched = scored.filter(item => item.signalScore > 0);
  if (matched.length === 0) {
    const fallbackDocs = pickFallbackDocsByCategory(
      scored.map(item => item.doc),
      maxItems
    );
    const paired = pairSimilarHeightRows(
      fallbackDocs,
      doc => ({ title: doc.title, desc: doc.description }),
      rand
    );
    return paired.map(doc => toRecommendation(doc));
  }

  const pickedDocs: IndexedRelatedDoc[] = matched.slice(0, maxItems).map(item => item.doc);
  if (pickedDocs.length < maxItems) {
    const chosenIds = new Set(pickedDocs.map(doc => doc.id));
    const remaining = scored.filter(item => !chosenIds.has(item.doc.id)).map(item => item.doc);
    pickedDocs.push(...pickFallbackDocsByCategory(remaining, maxItems - pickedDocs.length));
  }

  const [first, ...rest] = pickedDocs;
  const paired = first
    ? pairRowsWithFixedFirst(
        first,
        rest,
        doc => ({ title: doc.title, desc: doc.description }),
        rand
      )
    : [];

  return paired.map((doc, idx) => toRecommendation(doc, idx === 0 && confident));
}

/**
 * Resolves the "More in this category" subcategory card grid for a 404 URL when
 * it matches a configured category or its parent branch.
 */
export function predict404Categories(
  norm: Normalized404Path,
  cats: Record<string, NotFoundCategoryNode>
): NotFoundCategoryGrid | undefined {
  const category = norm.matchedCat || undefined;
  if (!category) return undefined;

  const directNode = cats[category];
  const chipCategory = directNode?.children.length
    ? category
    : category.includes("/")
      ? category.split("/").slice(0, -1).join("/")
      : undefined;
  const chipNode = chipCategory ? cats[chipCategory] : undefined;
  const children = chipNode?.children ?? [];
  if (!chipCategory || !chipNode || !children.length) return undefined;

  const last = norm.cleaned.split("/").filter(Boolean).pop() ?? "";
  const focused =
    children.find(ch => ch.path === category) ??
    children.find(ch => ch.path.split("/").pop() === last);
  const ordered = focused ? [focused, ...children.filter(ch => ch !== focused)] : children;
  const items = ordered.slice(0, 6);
  const hasMore = children.length > 6;
  const totalCount = items.length + (hasMore ? 1 : 0);
  const cols: 1 | 2 | 3 = totalCount <= 1 ? 1 : totalCount === 2 || totalCount === 4 ? 2 : 3;

  return {
    categoryPath: chipCategory,
    node: chipNode,
    items,
    focusedPath: focused?.path,
    hasMore,
    totalCount,
    cols,
  };
}
