/**
 * Shared filtering, sorting, and tag/archive grouping utilities for
 * Starlight Folio's injected `/archives` and `/tags` routes.
 */

import type { FolioSiteRuntime, ResolvedFolioOptions } from "../options.js";
import { resolveDeepestCategoryName } from "./categories.js";
import { resolveLocaleFromDocId } from "./locale.js";

export interface ArchiveTagDoc {
  id: string;
  data: {
    title: string;
    description?: string;
    draft?: boolean;
    unlisted?: boolean;
    template?: string;
    pubDatetime?: Date | string;
    modDatetime?: Date | string;
    tags?: string[];
  };
}

export interface TagBucket {
  tag: string;
  slug: string;
  posts: ArchiveTagDoc[];
}

export function getDocPubTime(raw?: Date | string): number {
  if (!raw) return 0;
  const t = raw instanceof Date ? raw.getTime() : Date.parse(String(raw));
  return Number.isFinite(t) ? t : 0;
}

export function sortDocsByDateDesc<T extends ArchiveTagDoc>(docs: readonly T[]): T[] {
  return [...docs].sort((a, b) => {
    const diff = getDocPubTime(b.data.pubDatetime) - getDocPubTime(a.data.pubDatetime);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

/**
 * URL-safe single path segment for `[tag]` dynamic routes.
 * Preserves Unicode CJK/Latin tags verbatim while replacing path separators.
 */
export function toTagRouteParam(tag: string): string {
  return tag.trim().replace(/[/\\?#%]+/g, "-");
}

export function filterDocsForFeed<T extends ArchiveTagDoc>(
  docs: readonly T[],
  options: {
    localeCode: string;
    site: FolioSiteRuntime;
    contentPrefix?: string;
    skipTopLevel?: readonly string[];
  }
): T[] {
  const prefix = (options.contentPrefix ?? "").replace(/^\/+|\/+$/g, "");
  const skip = new Set(options.skipTopLevel ?? []);
  return sortDocsByDateDesc(
    docs.filter(entry => {
      if (entry.data.draft === true || entry.data.unlisted === true) return false;
      if (entry.data.template === "splash") return false;
      const { locale, strippedId } = resolveLocaleFromDocId(entry.id, options.site);
      if (locale.code !== options.localeCode) return false;
      if (!strippedId || strippedId === "index") return false;
      if (prefix && strippedId !== prefix && !strippedId.startsWith(`${prefix}/`)) return false;
      const firstSeg = strippedId.split("/")[0] ?? "";
      if (skip.has(firstSeg)) return false;
      return true;
    })
  );
}

export function collectTagBuckets(docs: readonly ArchiveTagDoc[], lang: string): TagBucket[] {
  const bySlug = new Map<string, TagBucket>();
  for (const doc of docs) {
    const tags = doc.data.tags;
    if (!Array.isArray(tags) || tags.length === 0) continue;
    const seenInDoc = new Set<string>();
    for (const rawTag of tags) {
      const tag = String(rawTag ?? "").trim();
      if (!tag) continue;
      const slug = toTagRouteParam(tag);
      if (!slug || seenInDoc.has(slug)) continue;
      seenInDoc.add(slug);
      let bucket = bySlug.get(slug);
      if (!bucket) {
        bucket = { tag, slug, posts: [] };
        bySlug.set(slug, bucket);
      }
      bucket.posts.push(doc);
    }
  }
  const localeForSort = lang.toLowerCase().startsWith("zh") ? "zh-Hans-CN" : "en";
  return [...bySlug.values()]
    .map(bucket => ({ ...bucket, posts: sortDocsByDateDesc(bucket.posts) }))
    .sort((a, b) => b.posts.length - a.posts.length || a.tag.localeCompare(b.tag, localeForSort));
}

export function mapDocToPostRow(
  doc: ArchiveTagDoc,
  baseUrl: string,
  lang: string,
  config: ResolvedFolioOptions
): {
  id: string;
  href: string;
  title: string;
  description?: string;
  pubDatetime?: Date | string;
  categoryName?: string;
} {
  const cleanId = doc.id.replace(/\/index$/, "");
  const categoryName = config.categories
    ? resolveDeepestCategoryName(
        config.categories.tree,
        doc.id,
        lang,
        config.categories.contentPrefix,
        config.site
      )
    : "";
  return {
    id: doc.id,
    href: `${baseUrl}/${cleanId}`,
    title: doc.data.title,
    description: doc.data.description,
    pubDatetime: doc.data.pubDatetime,
    categoryName: categoryName || undefined,
  };
}
