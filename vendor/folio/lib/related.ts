/**
 * Unified, browser-safe related-content recommendation engine for Starlight Folio.
 *
 * Serves both normal document pages (`kind: "doc"`) and 404 pages (`kind: "notFound"`)
 * with BrushUp-aligned hybrid scoring (URL path + IDF slug Jaccard + IDF tag Jaccard +
 * category hierarchy + recency), height-balanced 2-column row pairing, strict locale &
 * visibility filtering, and O(N) build-time caching.
 *
 * Intentionally avoids Node built-ins (`node:fs`, `node:path`) so the exact same
 * module runs both during SSR and in the browser on static `/404.html` pages.
 */

import type { FolioSiteRuntime } from "../options.js";
import {
  normalizeBaseUrl,
  resolveLocaleFromDocId,
  resolveLocaleFromPath,
  stripBasePath,
} from "./locale.js";

export const DEFAULT_RELATED_LIMIT = 6;

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export const DEFAULT_RELATED_WEIGHTS = {
  url: 45,
  tag: 35,
  cat: 20,
  recency: 2,
} as const;

const SLUG_STOP_WORDS = new Set([
  "posts",
  "post",
  "chapter",
  "part",
  "paper",
  "index",
  "html",
  "htm",
]);

export interface RelatedCandidateInput {
  id: string;
  data: {
    title?: string;
    description?: string;
    tags?: string[];
    draft?: boolean;
    unlisted?: boolean;
    contentPassword?: string;
    template?: string;
    pubDatetime?: Date | string;
    modDatetime?: Date | string | null;
    lastUpdated?: Date | boolean;
  };
}

export interface IndexedRelatedDoc {
  id: string;
  strippedId: string;
  localeCode: string;
  href: string;
  title: string;
  description?: string;
  tags: string[];
  /** Deepest matched category path (e.g. `"docs/user"`), or `""` when uncategorized. */
  categoryPath: string;
  /** Localized display name of the deepest matched category, when configured. */
  categoryName?: string;
  /** Ordered ancestor paths (`["docs", "docs/user"]`). */
  categoryAncestors: string[];
  /** Locale-stripped directory segments (excluding filename). */
  dirSegments: string[];
  timestamp: number;
}

export type RelatedContext =
  | {
      kind: "doc";
      id: string;
      tags?: string[];
      localeCode?: string;
      categoryPath?: string;
      categoryAncestors?: string[];
    }
  | {
      kind: "notFound";
      pathname: string;
      localeCode?: string;
    };

export interface RelatedRecommendation {
  id: string;
  href: string;
  title: string;
  description?: string;
  categoryPath: string;
  categoryName?: string;
  isBestMatch?: boolean;
}

export interface IndexRelatedOptions {
  site: FolioSiteRuntime;
  baseUrl?: string;
  /** Optional resolver returning ordered category ancestor paths for a document id. */
  resolveCategoryAncestors?: (docId: string) => string[];
  /** Optional resolver returning the localized deepest category label for a document id & locale. */
  resolveCategoryName?: (docId: string, localeCode: string) => string;
}

export interface RankRelatedOptions {
  site: FolioSiteRuntime;
  baseUrl?: string;
  limit?: number;
  now?: number;
}

/** Splits a URL path or slug into lowercase non-numeric, non-stopword tokens. */
export function tokenizeUrlSegments(input: string): string[] {
  return String(input || "")
    .toLowerCase()
    .split(/[-_/.\s]+/)
    .filter(tok => tok.length > 0 && !/^\d+$/.test(tok) && !SLUG_STOP_WORDS.has(tok));
}

/** Counts document frequency (DF) across token groups for IDF down-weighting. */
export function buildDfMap(tokenGroups: readonly Iterable<string>[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const group of tokenGroups) {
    for (const tok of new Set(group)) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
  }
  return df;
}

/** Smooth inverse document frequency weight: `1 / log2(2 + df)`. */
export function idfWeight(dfMap: ReadonlyMap<string, number>, token: string): number {
  return 1 / Math.log2(2 + (dfMap.get(token) ?? 0));
}

/** Number of consecutive matching leading segments between two arrays. */
export function commonPrefixDepth(a: readonly string[], b: readonly string[]): number {
  const len = Math.min(a.length, b.length);
  let i = 0;
  while (i < len && a[i] === b[i]) i += 1;
  return i;
}

/** IDF-weighted Jaccard similarity in `[0, 1]`. */
export function weightedJaccard(
  setA: ReadonlySet<string>,
  setB: ReadonlySet<string>,
  weightOf: (token: string) => number
): number {
  if (!setA.size && !setB.size) return 0;
  const union = new Set<string>([...setA, ...setB]);
  let inter = 0;
  let total = 0;
  for (const tok of union) {
    const w = weightOf(tok);
    total += w;
    if (setA.has(tok) && setB.has(tok)) inter += w;
  }
  return total > 0 ? inter / total : 0;
}

/**
 * Category hierarchy score:
 * - Same deepest category -> `100%` of `maxWeight`
 * - Same parent chain (`>= 2` shared levels) -> `50%`
 * - Same top-level category (`1` shared level) -> `20%`
 */
export function categoryTierScore(catA: string, catB: string, maxWeight: number): number {
  if (!catA || !catB) return 0;
  if (catA === catB) return maxWeight;
  const common = commonPrefixDepth(
    catA.split("/").filter(Boolean),
    catB.split("/").filter(Boolean)
  );
  if (common >= 2) return maxWeight * 0.5;
  if (common === 1) return maxWeight * 0.2;
  return 0;
}

/** FNV-1a + avalanche 32-bit unsigned hash. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Compact deterministic PRNG (`mulberry32`) for reproducible build-time ordering. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth linear recency bonus in `[0, 1]` decaying over 365 days. */
export function recencyBonus(date: number, now = Date.now()): number {
  if (!date) return 0;
  const age = now - date;
  if (age <= 0) return 1;
  return Math.max(0, 1 - age / YEAR_MS);
}

function estimateTextUnits(s = ""): number {
  let u = 0;
  for (let i = 0; i < s.length; i += 1) u += s.charCodeAt(i) > 127 ? 2 : 1;
  return u;
}

function estimateCardHeight<T>(
  item: T,
  textOf: (item: T) => { title?: string; desc?: string }
): number {
  const { title = "", desc = "" } = textOf(item);
  const tu = estimateTextUnits(title);
  const du = estimateTextUnits(desc);
  const titleLines = tu > 0 ? Math.ceil(tu / 44) : 0;
  const descLines = du > 0 ? Math.min(2, Math.ceil(du / 60)) : 0;
  return (titleLines + descLines) * 1000 + tu + Math.min(du, 120);
}

/**
 * Pairs items with similar estimated card heights onto the same 2-column row to
 * avoid awkward whitespace when a tall card sits next to a short card.
 * Pass a seeded `rand` (e.g. `mulberry32(seed)`) for deterministic SSR builds.
 */
export function pairSimilarHeightRows<T>(
  items: readonly T[],
  textOf: (item: T) => { title?: string; desc?: string },
  rand: () => number = Math.random
): T[] {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  if (pool.length <= 2) return pool;

  const sorted = pool
    .map(item => ({ item, h: estimateCardHeight(item, textOf) }))
    .sort((a, b) => b.h - a.h)
    .map(entry => entry.item);

  const tail = sorted.length % 2 === 1 ? sorted.pop() : undefined;
  const rows: T[][] = [];
  for (let i = 0; i < sorted.length; i += 2) {
    rows.push(rand() < 0.5 ? [sorted[i], sorted[i + 1]] : [sorted[i + 1], sorted[i]]);
  }
  for (let i = rows.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  const out = rows.flat();
  if (tail !== undefined) out.push(tail);
  return out;
}

/**
 * Keeps `first` pinned in slot 0 (e.g. top-ranked doc or 404 Top 1), picks the
 * closest-height partner from `rest` for slot 1, and pairs remaining items by height.
 */
export function pairRowsWithFixedFirst<T>(
  first: T,
  rest: readonly T[],
  textOf: (item: T) => { title?: string; desc?: string },
  rand: () => number = Math.random
): T[] {
  if (!rest.length) return [first];
  const targetH = estimateCardHeight(first, textOf);
  let partnerIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < rest.length; i += 1) {
    const diff = Math.abs(estimateCardHeight(rest[i], textOf) - targetH);
    if (diff < bestDiff) {
      bestDiff = diff;
      partnerIdx = i;
    }
  }
  const partner = rest[partnerIdx];
  const remaining = rest.filter((_, i) => i !== partnerIdx);
  return [first, partner, ...pairSimilarHeightRows(remaining, textOf, rand)];
}

/**
 * Diversified round-robin selector across top-level categories/directories for
 * fallback recommendations when URL/content clues are scarce.
 */
export function pickFallbackDocsByCategory(
  candidates: readonly IndexedRelatedDoc[],
  count: number
): IndexedRelatedDoc[] {
  if (count <= 0 || candidates.length === 0) return [];
  const buckets = new Map<string, IndexedRelatedDoc[]>();
  for (const doc of candidates) {
    const key = doc.categoryAncestors[0] || doc.dirSegments[0] || "_root";
    const arr = buckets.get(key) ?? [];
    arr.push(doc);
    buckets.set(key, arr);
  }

  const bucketList = [...buckets.values()];
  const chosen: IndexedRelatedDoc[] = [];
  let cursor = 0;
  while (chosen.length < count && bucketList.length > 0) {
    const idx = cursor % bucketList.length;
    const next = bucketList[idx].shift();
    if (next) chosen.push(next);
    if (bucketList[idx].length === 0) {
      bucketList.splice(idx, 1);
    } else {
      cursor += 1;
    }
  }
  return chosen;
}

function parseTimestamp(data: RelatedCandidateInput["data"]): number {
  const raw =
    data.modDatetime ??
    (data.lastUpdated instanceof Date ? data.lastUpdated : undefined) ??
    data.pubDatetime;
  if (!raw) return 0;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? 0 : raw.getTime();
  const parsed = Date.parse(String(raw));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function docHrefFromId(id: string, baseUrl: string): string {
  const clean = id.replace(/^\/+|\/+$/g, "").replace(/\.(mdx?|markdown)$/i, "");
  if (!clean || clean === "index") return `${baseUrl}/`;
  if (clean.endsWith("/index")) return `${baseUrl}/${clean.slice(0, -"/index".length)}/`;
  return `${baseUrl}/${clean}/`;
}

function splitDirsAndSlug(strippedId: string): { dirs: string[]; slug: string } {
  const segs = strippedId.split("/").filter(Boolean);
  return {
    dirs: segs.slice(0, -1),
    slug: segs[segs.length - 1] ?? "",
  };
}

const indexCache = new WeakMap<
  readonly RelatedCandidateInput[],
  Map<string, IndexedRelatedDoc[]>
>();

/**
 * Filters and indexes eligible documents once per collection reference.
 * Strictly excludes drafts, unlisted entries, splash pages, password-protected
 * pages, untitled entries, and root homepages.
 */
export function indexRelatedDocs(
  entries: readonly RelatedCandidateInput[],
  options: IndexRelatedOptions
): IndexedRelatedDoc[] {
  const base = normalizeBaseUrl(options.baseUrl);
  const cacheKey = `${base}|${options.resolveCategoryAncestors ? "cat" : "nocat"}|${
    options.resolveCategoryName ? "name" : "noname"
  }`;
  let byKey = indexCache.get(entries);
  if (byKey?.has(cacheKey)) {
    return byKey.get(cacheKey)!;
  }

  const out: IndexedRelatedDoc[] = [];
  for (const entry of entries) {
    const data = entry.data;
    if (!data?.title) continue;
    if (data.draft === true || data.unlisted === true) continue;
    if (data.template === "splash") continue;
    if (typeof data.contentPassword === "string" && data.contentPassword.trim() !== "") continue;

    const { locale, strippedId } = resolveLocaleFromDocId(entry.id, options.site);
    const cleanStripped = strippedId.replace(/\/index$/, "");
    if (!cleanStripped || cleanStripped === "index") continue;

    const ancestors = options.resolveCategoryAncestors
      ? options.resolveCategoryAncestors(entry.id)
      : [];
    const categoryName = options.resolveCategoryName
      ? options.resolveCategoryName(entry.id, locale.code) || undefined
      : undefined;
    const segs = cleanStripped.split("/").filter(Boolean);
    const dirSegments = segs.length > 1 ? segs.slice(0, -1) : [];

    out.push({
      id: entry.id,
      strippedId: cleanStripped,
      localeCode: locale.code,
      href: docHrefFromId(entry.id, base),
      title: data.title,
      description: data.description?.trim() || undefined,
      tags: (data.tags ?? []).map(t => t.trim().toLowerCase()).filter(Boolean),
      categoryPath: ancestors[ancestors.length - 1] ?? "",
      categoryName,
      categoryAncestors: ancestors,
      dirSegments,
      timestamp: parseTimestamp(data),
    });
  }

  if (!byKey) {
    byKey = new Map();
    indexCache.set(entries, byKey);
  }
  byKey.set(cacheKey, out);
  return out;
}

export function toRecommendation(
  doc: IndexedRelatedDoc,
  isBestMatch?: boolean
): RelatedRecommendation {
  return {
    id: doc.id,
    href: doc.href,
    title: doc.title,
    description: doc.description,
    categoryPath: doc.categoryPath,
    categoryName: doc.categoryName,
    ...(isBestMatch ? { isBestMatch: true } : {}),
  };
}

/**
 * Ranks related documents for either a normal document page (`kind: "doc"`) or
 * a 404 page (`kind: "notFound"`).
 *
 * - Always returns strictly same-locale recommendations.
 * - Uses hybrid URL prefix + IDF slug Jaccard + IDF tag Jaccard + category hierarchy + recency scoring.
 * - Never returns more than `limit` items (default `6`) and never emits empty slots.
 */
export function rankRelatedDocs(
  pool: readonly IndexedRelatedDoc[],
  context: RelatedContext,
  options: RankRelatedOptions
): RelatedRecommendation[] {
  const limit = Math.max(1, options.limit ?? DEFAULT_RELATED_LIMIT);
  const now = options.now ?? Date.now();

  if (context.kind === "doc") {
    const currentResolved = resolveLocaleFromDocId(context.id, options.site);
    const targetLocaleCode = context.localeCode ?? currentResolved.locale.code;
    const currentClean = currentResolved.strippedId.replace(/\/index$/, "");
    const curPath = splitDirsAndSlug(currentClean);
    const curSlugTokens = new Set(tokenizeUrlSegments(curPath.slug));

    const existing = pool.find(d => d.id === context.id);
    const curTagList = (context.tags ?? existing?.tags ?? [])
      .map(t => t.trim().toLowerCase())
      .filter(Boolean);
    const curTagSet = new Set(curTagList);
    const currentCatPath = context.categoryPath ?? existing?.categoryPath ?? "";

    const candidates = pool.filter(
      doc => doc.id !== context.id && doc.localeCode === targetLocaleCode
    );
    if (candidates.length === 0) return [];

    const slugDf = buildDfMap([
      curSlugTokens,
      ...candidates.map(doc => tokenizeUrlSegments(splitDirsAndSlug(doc.strippedId).slug)),
    ]);
    const tagDf = buildDfMap([curTagList, ...candidates.map(doc => doc.tags)]);

    const scored: Array<{ doc: IndexedRelatedDoc; score: number }> = [];
    for (const doc of candidates) {
      const itemPath = splitDirsAndSlug(doc.strippedId);
      const dirRatio =
        commonPrefixDepth(curPath.dirs, itemPath.dirs) /
        Math.max(curPath.dirs.length, itemPath.dirs.length, 1);
      const slugRatio = weightedJaccard(
        curSlugTokens,
        new Set(tokenizeUrlSegments(itemPath.slug)),
        tok => idfWeight(slugDf, tok)
      );
      const urlScore = DEFAULT_RELATED_WEIGHTS.url * (0.58 * dirRatio + 0.42 * slugRatio);

      const tagScore =
        DEFAULT_RELATED_WEIGHTS.tag *
        weightedJaccard(curTagSet, new Set(doc.tags), tok => idfWeight(tagDf, tok));

      const catScore = categoryTierScore(
        currentCatPath,
        doc.categoryPath,
        DEFAULT_RELATED_WEIGHTS.cat
      );

      const relevance = urlScore + tagScore + catScore;
      if (relevance > 0) {
        const score =
          relevance + recencyBonus(doc.timestamp, now) * DEFAULT_RELATED_WEIGHTS.recency;
        scored.push({ doc, score });
      }
    }

    scored.sort(
      (a, b) =>
        b.score - a.score || b.doc.timestamp - a.doc.timestamp || a.doc.id.localeCompare(b.doc.id)
    );

    return scored.slice(0, limit).map(item => toRecommendation(item.doc));
  }

  // `kind === "notFound"`
  const localeCtx = resolveLocaleFromPath(context.pathname, options.site, options.baseUrl);
  const targetLocaleCode = context.localeCode ?? localeCtx.code;
  const sameLocale = pool.filter(doc => doc.localeCode === targetLocaleCode);
  if (sameLocale.length === 0) return [];

  let cleanPath = stripBasePath(context.pathname, options.baseUrl).replace(/^\/+|\/+$/g, "");
  if (localeCtx.prefix) {
    if (cleanPath === localeCtx.prefix) cleanPath = "";
    else if (cleanPath.startsWith(`${localeCtx.prefix}/`)) {
      cleanPath = cleanPath.slice(localeCtx.prefix.length + 1);
    }
  }
  const pathSegments = cleanPath
    .split("/")
    .filter(s => s && s !== "404" && s !== "404.html" && s !== "index.html");
  const pathTokens = new Set(tokenizeUrlSegments(pathSegments.join("/")));
  const tokenDf = buildDfMap(sameLocale.map(doc => tokenizeUrlSegments(doc.strippedId)));

  const scored: Array<{ doc: IndexedRelatedDoc; score: number }> = [];
  for (const doc of sameLocale) {
    const docSegments = doc.strippedId.split("/").filter(Boolean);
    const sharedPath = commonPrefixDepth(pathSegments, docSegments);

    let bestCatDepth = 0;
    if (pathSegments.length > 0 && doc.categoryAncestors.length > 0) {
      let acc = "";
      for (let i = 0; i < pathSegments.length; i += 1) {
        const seg = pathSegments[i].toLowerCase();
        acc = acc ? `${acc}/${seg}` : seg;
        if (doc.categoryAncestors.includes(acc)) {
          bestCatDepth = i + 1;
        }
      }
    }

    const docTokens = new Set(tokenizeUrlSegments(doc.strippedId));
    const tokenOverlap = weightedJaccard(pathTokens, docTokens, tok => idfWeight(tokenDf, tok));
    const score = bestCatDepth * 12 + sharedPath * 8 + tokenOverlap * 24;
    scored.push({ doc, score });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score || b.doc.timestamp - a.doc.timestamp || a.doc.id.localeCompare(b.doc.id)
  );

  const matched = scored.filter(s => s.score > 0);
  if (matched.length >= limit) {
    return matched.slice(0, limit).map(s => toRecommendation(s.doc));
  }

  const chosen: IndexedRelatedDoc[] = matched.map(s => s.doc);
  const chosenIds = new Set(chosen.map(d => d.id));
  const remaining = scored.filter(s => !chosenIds.has(s.doc.id)).map(s => s.doc);
  chosen.push(...pickFallbackDocsByCategory(remaining, limit - chosen.length));
  return chosen.map(doc => toRecommendation(doc));
}
