import { resolveFontsConfig, type FontsUserConfig, type ResolvedFontsConfig } from "./lib/fonts.js";
import type { FolioIconName } from "./assets/icons/index.js";
import {
  resolveWatermarkConfig,
  type FolioWatermarkOptions,
  type FolioWatermarkTargets,
  type ResolvedFolioWatermark,
} from "./lib/watermark.js";

export type { FolioWatermarkOptions, FolioWatermarkTargets, ResolvedFolioWatermark };

export type FolioAccent = "gray" | "green" | "cream" | "dark";

export interface FolioLocaleMeta {
  code: string;
  label: string;
  lang?: string;
  dir?: "ltr" | "rtl";
}

export interface FolioSiteRuntime {
  title: string;
  titleByLocale: Record<string, string>;
  description: string;
  defaultLocale: string;
  locales: Record<string, FolioLocaleMeta>;
  trailingSlash: "always" | "never" | "ignore";
}

export interface FolioNavItem {
  href: string;
  label: string;
  translations?: Record<string, string>;
}

export interface FolioFooterLink {
  href: string;
  label: string;
  translations?: Record<string, string>;
  icon?: FolioIconName;
  external?: boolean;
}

export interface FolioRelatedPostsOptions {
  /** Maximum number of recommendations shown (default `6`). */
  limit?: number;
  /**
   * Optional legacy-path / moved-category aliases for 404 URL prediction.
   * Maps old path prefixes (e.g. `"/docs/old-guide"`) to current category paths
   * (e.g. `"docs/user"`).
   */
  pathAliases?: Record<string, string>;
}

export interface FolioFooterAnalyticsOptions {
  /** Umami public share URL (e.g. `https://analytics.example.com/share/<slug>`). */
  shareUrl?: string;
  /** Umami website UUID (optional for share-only stats; used as `data-website-id` on scripts). */
  websiteId?: string;
  /** Umami tracking script URLs injected after `window.load` during idle time. */
  scripts?: string[];
  /** Display total pageviews in the footer (default `true`). */
  showViews?: boolean;
  /** Display past-hour visitors in the footer (default `true`). */
  showOnline?: boolean;
  /** Client-side stats cache TTL in milliseconds (default `0`, fetching once per page entry with no polling). */
  cacheTtlMs?: number;
}

export interface ResolvedFolioFooterAnalytics {
  shareUrl?: string;
  analyticsOrigin?: string;
  shareSlug?: string;
  websiteId?: string;
  scripts: string[];
  showViews: boolean;
  showOnline: boolean;
  cacheTtlMs: number;
}

export interface FolioFooterOptions {
  copyright?: string;
  brand?: {
    label: string;
    href?: string;
  };
  poweredBy?:
    | boolean
    | {
        label: string;
        href?: string;
      };
  links?: FolioFooterLink[];
  socials?: FolioFooterLink[];
  relatedPosts?: boolean | FolioRelatedPostsOptions;
  rss?: boolean;
  sitemap?: boolean;
  analytics?: false | FolioFooterAnalyticsOptions;
}

export interface FolioCategoryNode {
  name?: string;
  translations?: Record<string, string>;
  path: string;
  children?: FolioCategoryNode[];
}

export interface FolioCategoriesOptions {
  tree: FolioCategoryNode[];
  basePath?: string;
  contentPrefix?: string;
  skipTopLevel?: string[];
  /**
   * Build-time check for content pages that do not match any node in `tree`.
   * - `"warn"` (default): logs uncategorized routes during `astro build`.
   * - `"error"`: fails the build if any eligible content page is uncategorized.
   * - `"off"`: disables the check.
   */
  onUncategorized?: "off" | "warn" | "error";
}

export interface FolioArchivesOptions {
  /** Base path for the chronological archive route (default `"/archives"`). */
  basePath?: string;
  /** Optional content prefix filter (defaults to `categories.contentPrefix` if configured). */
  contentPrefix?: string;
  /** Top-level directory names to exclude (defaults to `categories.skipTopLevel` if configured). */
  skipTopLevel?: string[];
}

export interface FolioTagsOptions {
  /** Base path for the tag index & detail routes (default `"/tags"`). */
  basePath?: string;
  /** Optional content prefix filter (defaults to `categories.contentPrefix` if configured). */
  contentPrefix?: string;
  /** Top-level directory names to exclude (defaults to `categories.skipTopLevel` if configured). */
  skipTopLevel?: string[];
}

export interface FolioMindmapOptions {
  /** Base path for the standalone fullscreen MindMap workbench route (default `"/mindmap"`). */
  basePath?: string;
}

export interface FolioMarkdownOptions {
  includes?: boolean;
  marker?: boolean;
  abbreviations?: boolean;
  imageZoom?: boolean;
  figureMath?: boolean;
  mermaid?: boolean;
  mindmap?: boolean;
  tableLayout?: boolean;
  richTable?: boolean;
}

export interface FolioPerfOptions {
  prosePatch?: "off" | "warn" | "apply";
  contentVisibility?: boolean;
  headingLinks?: boolean;
  katexOutput?: "mathml" | "html" | "htmlAndMathml";
  imageAttrs?: boolean;
}

export interface FolioOgFontSpec {
  name: string;
  path: string;
  weight?: 400 | 500 | 600 | 700;
  style?: "normal" | "italic";
}

export interface FolioOgOptions {
  outDir?: string;
  scale?: number;
  concurrency?: number;
  brand?: string;
  tagline?: string;
  siteUrl?: string;
  fonts?: FolioOgFontSpec[];
}

export interface FolioBuildOptions {
  og?: false | FolioOgOptions;
  dataStore?: "auto" | "externalize" | "off";
  optimizeSvg?: boolean;
}

export interface FolioJsonLdOptions {
  organizationName?: string;
  alternateNames?: string[];
  authorName?: string;
  authorUrl?: string;
  contactEmail?: string;
  addressCountry?: string;
  sameAs?: string[];
  logo?: string;
}

export interface FolioRobotsOptions {
  extraRules?: string[];
}

export interface FolioRssOptions {
  title?: string;
  description?: string;
  limit?: number;
  contentPrefix?: string;
}

export interface FolioSeoVerification {
  google?: string;
  baidu?: string;
  bing?: string;
  yandex?: string;
}

export interface FolioSeoOptions {
  dedupTitle?: boolean;
  homeTitle?: string;
  ogMeta?: boolean;
  defaultOgImage?: string;
  jsonLd?: boolean | FolioJsonLdOptions;
  chinaSocialMeta?: boolean;
  robots?: boolean | FolioRobotsOptions;
  rss?: boolean | FolioRssOptions;
  noindexUnlisted?: boolean;
  keywords?: string | string[];
  verification?: FolioSeoVerification;
}

export interface FolioGeoAuthor {
  name?: string;
  email?: string;
  url?: string;
  github?: string;
}

export interface FolioGeoContentSource {
  dir: string;
  prefix?: string;
  locale?: string;
}

export interface FolioLlmsOptions {
  siteName?: string;
  tagline?: string;
  summary?: string;
  whenToUse?: string[];
  notFor?: string;
  navLinks?: { label: string; href: string }[];
  recentLimit?: number;
  contentPrefix?: string;
  extraSources?: FolioGeoContentSource[];
}

export interface FolioMcpOptions {
  endpoint?: string;
  docHref?: string;
  outDir?: string;
  siteName?: string;
  alias?: string;
  description?: string;
  contentPrefix?: string;
  extraSources?: FolioGeoContentSource[];
}

export interface FolioGeoOptions {
  rawMarkdown?: boolean;
  llms?: boolean | FolioLlmsOptions;
  mcp?: boolean | FolioMcpOptions;
  author?: FolioGeoAuthor;
  restrictedPolicy?: string;
  restrictedPolicySummary?: string[];
}

export interface FolioUserOptions {
  accents?: FolioAccent[];
  prefs?: boolean;
  answers?: boolean;
  print?: boolean;
  watermark?: false | FolioWatermarkOptions;
  encrypted?: boolean;
  search?: "page" | "native";
  categories?: false | FolioCategoriesOptions;
  archives?: boolean | FolioArchivesOptions;
  tags?: boolean | FolioTagsOptions;
  mindmap?: boolean | FolioMindmapOptions;
  nav?: FolioNavItem[];
  footer?: FolioFooterOptions;
  langPref?: boolean;
  fonts?: FontsUserConfig;
  markdown?: FolioMarkdownOptions;
  perf?: FolioPerfOptions;
  build?: FolioBuildOptions;
  seo?: FolioSeoOptions;
  geo?: FolioGeoOptions;
}

export interface ResolvedFolioSeoOptions {
  dedupTitle: boolean;
  homeTitle?: string;
  ogMeta: boolean;
  defaultOgImage?: string;
  jsonLd: false | FolioJsonLdOptions;
  chinaSocialMeta: boolean;
  robots: false | Required<FolioRobotsOptions>;
  rss:
    | false
    | {
        title?: string;
        description?: string;
        limit: number;
        contentPrefix: string;
      };
  noindexUnlisted: boolean;
  keywords?: string;
  verification: FolioSeoVerification;
}

export interface ResolvedFolioGeoOptions {
  rawMarkdown: boolean;
  llms:
    | false
    | (Omit<FolioLlmsOptions, "recentLimit" | "contentPrefix" | "extraSources"> & {
        recentLimit: number;
        contentPrefix: string;
        extraSources: FolioGeoContentSource[];
      });
  mcp:
    | false
    | (Omit<FolioMcpOptions, "docHref" | "contentPrefix" | "extraSources"> & {
        docHref: string;
        contentPrefix: string;
        extraSources: FolioGeoContentSource[];
      });
  author: FolioGeoAuthor;
  restrictedPolicy?: string;
  restrictedPolicySummary?: string[];
}

export interface ResolvedFolioOptions {
  accents: FolioAccent[];
  prefs: boolean;
  answers: boolean;
  print: boolean;
  watermark: false | ResolvedFolioWatermark;
  encrypted: boolean;
  search: "page" | "native";
  categories: false | Required<FolioCategoriesOptions>;
  archives: false | Required<FolioArchivesOptions>;
  tags: false | Required<FolioTagsOptions>;
  mindmap: false | Required<FolioMindmapOptions>;
  nav: FolioNavItem[];
  footer: Required<
    Omit<FolioFooterOptions, "brand" | "copyright" | "poweredBy" | "relatedPosts" | "analytics">
  > & {
    copyright?: string;
    brand?: { label: string; href?: string };
    poweredBy: false | { label: string; href?: string };
    relatedPosts: false | { limit: number; pathAliases: Record<string, string> };
    analytics: false | ResolvedFolioFooterAnalytics;
  };
  langPref: boolean;
  fonts: ResolvedFontsConfig;
  markdown: Required<FolioMarkdownOptions>;
  perf: Required<FolioPerfOptions>;
  build: {
    og:
      | false
      | (Required<Omit<FolioOgOptions, "tagline" | "siteUrl">> & {
          tagline?: string;
          siteUrl?: string;
        });
    dataStore: "auto" | "externalize" | "off";
    optimizeSvg: boolean;
  };
  seo: ResolvedFolioSeoOptions;
  geo: ResolvedFolioGeoOptions;
  site: FolioSiteRuntime;
}

const VALID_ACCENTS: readonly FolioAccent[] = ["gray", "green", "cream", "dark"];

const DEFAULT_SITE_RUNTIME: FolioSiteRuntime = {
  title: "Starlight Folio",
  titleByLocale: {},
  description: "",
  defaultLocale: "root",
  locales: {},
  trailingSlash: "ignore",
};

function parseUmamiShareUrl(raw: string): { origin: string; slug: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      `[starlight-theme-folio] footer.analytics.shareUrl "${raw}" is not a valid URL.`
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `[starlight-theme-folio] footer.analytics.shareUrl must use http:// or https:// (got "${parsed.protocol}").`
    );
  }
  const match = parsed.pathname.match(/^(.*)\/share\/([^/?#]+)\/?$/);
  if (!match || !match[2]) {
    throw new Error(
      `[starlight-theme-folio] footer.analytics.shareUrl "${raw}" must contain "/share/<slug>".`
    );
  }
  const basePath = match[1].replace(/\/+$/, "");
  return {
    origin: `${parsed.origin}${basePath}`,
    slug: decodeURIComponent(match[2]),
  };
}

function resolveFooterAnalytics(
  raw: FolioFooterOptions["analytics"]
): false | ResolvedFolioFooterAnalytics {
  if (!raw) return false;

  const shareUrl = raw.shareUrl?.trim() || undefined;
  let analyticsOrigin: string | undefined;
  let shareSlug: string | undefined;
  if (shareUrl) {
    const parsed = parseUmamiShareUrl(shareUrl);
    analyticsOrigin = parsed.origin;
    shareSlug = parsed.slug;
  }

  const scripts: string[] = [];
  for (const entry of raw.scripts ?? []) {
    const clean = entry?.trim();
    if (!clean) continue;
    let parsed: URL;
    try {
      parsed = new URL(clean);
    } catch {
      throw new Error(
        `[starlight-theme-folio] footer.analytics.scripts entry "${clean}" is not a valid URL.`
      );
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(
        `[starlight-theme-folio] footer.analytics.scripts entry "${clean}" must use http:// or https://.`
      );
    }
    if (!scripts.includes(parsed.href)) {
      scripts.push(parsed.href);
    }
  }

  const websiteId = raw.websiteId?.trim() || undefined;
  const cacheTtlMs = Number.isFinite(raw.cacheTtlMs)
    ? Math.max(0, Math.min(3_600_000, Math.round(raw.cacheTtlMs as number)))
    : 0;

  return {
    shareUrl,
    analyticsOrigin,
    shareSlug,
    websiteId,
    scripts,
    showViews: raw.showViews ?? true,
    showOnline: raw.showOnline ?? true,
    cacheTtlMs,
  };
}

export function resolveFolioOptions(user: FolioUserOptions = {}): ResolvedFolioOptions {
  const accents = (
    user.accents?.length
      ? user.accents.filter((a): a is FolioAccent => VALID_ACCENTS.includes(a))
      : [...VALID_ACCENTS]
  ) as FolioAccent[];

  if (accents.length === 0) {
    throw new Error("[starlight-theme-folio] `accents` must contain at least one valid scheme.");
  }

  const fonts = resolveFontsConfig(user.fonts);

  const categories = user.categories
    ? {
        tree: user.categories.tree,
        basePath: (user.categories.basePath ?? "/categories").replace(/\/+$/, ""),
        contentPrefix: (user.categories.contentPrefix ?? "").replace(/^\/+|\/+$/g, ""),
        skipTopLevel: user.categories.skipTopLevel ?? [],
        onUncategorized: user.categories.onUncategorized ?? ("warn" as const),
      }
    : false;

  const defaultFeedPrefix = categories ? categories.contentPrefix : "";
  const defaultFeedSkip = categories ? categories.skipTopLevel : [];

  const archives = user.archives
    ? {
        basePath: (
          (typeof user.archives === "object" ? user.archives.basePath : undefined) ?? "/archives"
        ).replace(/\/+$/, ""),
        contentPrefix: (
          (typeof user.archives === "object" ? user.archives.contentPrefix : undefined) ??
          defaultFeedPrefix
        ).replace(/^\/+|\/+$/g, ""),
        skipTopLevel:
          (typeof user.archives === "object" ? user.archives.skipTopLevel : undefined) ??
          defaultFeedSkip,
      }
    : false;

  const tags = user.tags
    ? {
        basePath: (
          (typeof user.tags === "object" ? user.tags.basePath : undefined) ?? "/tags"
        ).replace(/\/+$/, ""),
        contentPrefix: (
          (typeof user.tags === "object" ? user.tags.contentPrefix : undefined) ?? defaultFeedPrefix
        ).replace(/^\/+|\/+$/g, ""),
        skipTopLevel:
          (typeof user.tags === "object" ? user.tags.skipTopLevel : undefined) ?? defaultFeedSkip,
      }
    : false;

  const mindmap = user.mindmap
    ? {
        basePath: (
          (typeof user.mindmap === "object" ? user.mindmap.basePath : undefined) ?? "/mindmap"
        ).replace(/\/+$/, ""),
      }
    : false;

  const og = user.build?.og
    ? {
        outDir: user.build.og.outDir ?? "dist/og",
        scale: user.build.og.scale ?? 0.75,
        concurrency: Math.max(1, Math.min(8, user.build.og.concurrency ?? 4)),
        brand: user.build.og.brand ?? "Starlight Folio",
        tagline: user.build.og.tagline,
        siteUrl: user.build.og.siteUrl,
        fonts: user.build.og.fonts ?? [],
      }
    : false;

  const userSeo = user.seo ?? {};
  const keywords = Array.isArray(userSeo.keywords)
    ? userSeo.keywords.filter(Boolean).join(",") || undefined
    : userSeo.keywords?.trim() || undefined;

  const seo: ResolvedFolioSeoOptions = {
    dedupTitle: userSeo.dedupTitle ?? true,
    homeTitle: userSeo.homeTitle,
    ogMeta: userSeo.ogMeta ?? true,
    defaultOgImage: userSeo.defaultOgImage,
    jsonLd:
      userSeo.jsonLd === false
        ? false
        : typeof userSeo.jsonLd === "object" && userSeo.jsonLd !== null
          ? { ...userSeo.jsonLd }
          : {},
    chinaSocialMeta: userSeo.chinaSocialMeta ?? true,
    robots:
      userSeo.robots === false
        ? false
        : {
            extraRules:
              typeof userSeo.robots === "object" && userSeo.robots !== null
                ? (userSeo.robots.extraRules ?? [])
                : [],
          },
    rss:
      userSeo.rss === false
        ? false
        : {
            title:
              typeof userSeo.rss === "object" && userSeo.rss !== null
                ? userSeo.rss.title
                : undefined,
            description:
              typeof userSeo.rss === "object" && userSeo.rss !== null
                ? userSeo.rss.description
                : undefined,
            limit:
              typeof userSeo.rss === "object" && userSeo.rss !== null
                ? Math.max(1, userSeo.rss.limit ?? 50)
                : 50,
            contentPrefix:
              typeof userSeo.rss === "object" && userSeo.rss !== null
                ? (userSeo.rss.contentPrefix ?? "").replace(/^\/+|\/+$/g, "")
                : "",
          },
    noindexUnlisted: userSeo.noindexUnlisted ?? true,
    keywords,
    verification: userSeo.verification ?? {},
  };

  const userGeo = user.geo ?? {};
  const llms = userGeo.llms
    ? {
        ...(typeof userGeo.llms === "object" ? userGeo.llms : {}),
        recentLimit:
          typeof userGeo.llms === "object" ? Math.max(1, userGeo.llms.recentLimit ?? 15) : 15,
        contentPrefix:
          typeof userGeo.llms === "object"
            ? (userGeo.llms.contentPrefix ?? "").replace(/^\/+|\/+$/g, "")
            : "",
        extraSources: typeof userGeo.llms === "object" ? (userGeo.llms.extraSources ?? []) : [],
      }
    : false;

  const mcp = userGeo.mcp
    ? {
        ...(typeof userGeo.mcp === "object" ? userGeo.mcp : {}),
        docHref:
          typeof userGeo.mcp === "object" && userGeo.mcp.docHref
            ? userGeo.mcp.docHref.startsWith("/")
              ? userGeo.mcp.docHref
              : `/${userGeo.mcp.docHref}`
            : "/use-mcp",
        contentPrefix:
          typeof userGeo.mcp === "object"
            ? (userGeo.mcp.contentPrefix ?? "").replace(/^\/+|\/+$/g, "")
            : "",
        extraSources: typeof userGeo.mcp === "object" ? (userGeo.mcp.extraSources ?? []) : [],
      }
    : false;

  const geo: ResolvedFolioGeoOptions = {
    rawMarkdown: userGeo.rawMarkdown ?? false,
    llms,
    mcp,
    author: userGeo.author ?? {},
    restrictedPolicy: userGeo.restrictedPolicy,
    restrictedPolicySummary: userGeo.restrictedPolicySummary,
  };

  return {
    accents,
    prefs: user.prefs ?? true,
    answers: user.answers ?? false,
    print: user.print ?? false,
    watermark: resolveWatermarkConfig(user.watermark),
    encrypted: user.encrypted ?? false,
    search: user.search ?? "page",
    categories,
    archives,
    tags,
    mindmap,
    nav: user.nav ?? [],
    footer: {
      copyright: user.footer?.copyright,
      brand: user.footer?.brand,
      poweredBy:
        user.footer?.poweredBy === true
          ? { label: "Starlight Folio", href: "https://folio.hxcn.dev" }
          : typeof user.footer?.poweredBy === "object" && user.footer.poweredBy !== null
            ? user.footer.poweredBy
            : false,
      links: user.footer?.links ?? [],
      socials: user.footer?.socials ?? [],
      relatedPosts:
        user.footer?.relatedPosts === false
          ? false
          : {
              limit: Math.max(
                1,
                Math.min(
                  24,
                  typeof user.footer?.relatedPosts === "object"
                    ? (user.footer.relatedPosts.limit ?? 6)
                    : 6
                )
              ),
              pathAliases:
                typeof user.footer?.relatedPosts === "object" &&
                user.footer.relatedPosts.pathAliases
                  ? Object.fromEntries(
                      Object.entries(user.footer.relatedPosts.pathAliases)
                        .map(([rawKey, rawVal]) => {
                          const key = `/${rawKey.trim().replace(/^\/+|\/+$/g, "")}`.toLowerCase();
                          const val = rawVal.trim().replace(/^\/+|\/+$/g, "");
                          return key.length > 1 && val ? ([key, val] as const) : null;
                        })
                        .filter((entry): entry is readonly [string, string] => entry !== null)
                    )
                  : {},
            },
      rss: user.footer?.rss ?? false,
      sitemap: user.footer?.sitemap ?? false,
      analytics: resolveFooterAnalytics(user.footer?.analytics),
    },
    langPref: user.langPref ?? false,
    fonts,
    markdown: {
      includes: user.markdown?.includes ?? true,
      marker: user.markdown?.marker ?? true,
      abbreviations: user.markdown?.abbreviations ?? true,
      imageZoom: user.markdown?.imageZoom ?? true,
      figureMath: user.markdown?.figureMath ?? true,
      mermaid: user.markdown?.mermaid ?? true,
      mindmap: user.markdown?.mindmap ?? true,
      tableLayout: user.markdown?.tableLayout ?? true,
      richTable: user.markdown?.richTable ?? true,
    },
    perf: {
      prosePatch: user.perf?.prosePatch ?? "warn",
      contentVisibility: user.perf?.contentVisibility ?? true,
      headingLinks: user.perf?.headingLinks ?? false,
      katexOutput: user.perf?.katexOutput ?? "mathml",
      imageAttrs: user.perf?.imageAttrs ?? true,
    },
    build: {
      og,
      dataStore: user.build?.dataStore ?? "auto",
      optimizeSvg: user.build?.optimizeSvg ?? false,
    },
    seo,
    geo,
    site: { ...DEFAULT_SITE_RUNTIME },
  };
}
