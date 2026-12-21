/**
 * Centralized locale resolution and path localization for Starlight Folio.
 *
 * Single source of truth consumed by injected routes (`/search`, `/print`,
 * `/categories`), chrome overrides (`Header`, `Footer`, `Head`, `Search`,
 * `LanguageSelect`), category matching, related-post filtering, and custom 404
 * pages. Eliminates scattered `Astro.currentLocale || "en"` and `/^zh/`
 * fallbacks so monolingual Chinese-root sites, multilingual root+prefix sites,
 * and prefixed-only sites all resolve deterministically.
 */

import type { FolioLocaleMeta, FolioSiteRuntime } from "../options.js";

export interface FolioLocaleContext {
  /** Locale key in Starlight config: `"root"` for unprefixed root, or `"zh"`, `"ja"`, etc. */
  code: string;
  /** URL segment prefix without slashes (`""` for unprefixed root locale). */
  prefix: string;
  /** BCP-47 language tag (e.g. `"en"`, `"zh-CN"`). */
  lang: string;
  /** Text direction (`"ltr"` or `"rtl"`). */
  dir: "ltr" | "rtl";
  /** Human-readable display label. */
  label: string;
  /** Whether more than one locale is configured on this site. */
  isMultilingual: boolean;
}

export interface StarlightRouteLocaleLike {
  lang?: string;
  locale?: string;
  dir?: "ltr" | "rtl";
  id?: string;
}

export interface AstroLocalsLike {
  starlightRoute?: StarlightRouteLocaleLike;
}

/** Normalizes a `BASE_URL` value into `""` (for `"/"`) or `"/subpath"` (no trailing slash). */
export function normalizeBaseUrl(baseUrl?: string): string {
  if (!baseUrl || baseUrl === "/") return "";
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/** Strips `baseUrl` from `pathname` and ensures a leading slash. */
export function stripBasePath(pathname: string, baseUrl?: string): string {
  const base = normalizeBaseUrl(baseUrl);
  let p = pathname || "/";
  if (!p.startsWith("/")) p = `/${p}`;
  if (base && (p === base || p.startsWith(`${base}/`))) {
    p = p.slice(base.length) || "/";
  }
  return p;
}

/** Returns all configured non-root locale keys (e.g. `["zh"]`). */
export function getNonRootLocaleCodes(site: FolioSiteRuntime): string[] {
  return Object.keys(site.locales ?? {}).filter(code => code !== "root");
}

/** True when a BCP-47 language tag refers to Chinese (`zh`, `zh-CN`, `zh-Hans`, etc.). */
export function isZhLang(lang?: string): boolean {
  const normalized = (lang ?? "").trim().toLowerCase();
  return normalized === "zh" || normalized.startsWith("zh-");
}

function contextFromMeta(
  code: string,
  meta: FolioLocaleMeta | undefined,
  isMultilingual: boolean,
  fallbackLang: string
): FolioLocaleContext {
  const prefix = code === "root" ? "" : code;
  const lang = meta?.lang || (code !== "root" ? code : fallbackLang);
  return {
    code,
    prefix,
    lang,
    dir: meta?.dir ?? "ltr",
    label: meta?.label || lang,
    isMultilingual,
  };
}

/** Resolves the default/root locale context from Starlight runtime metadata. */
export function getDefaultLocaleContext(site: FolioSiteRuntime): FolioLocaleContext {
  const locales = site.locales ?? {};
  const entries = Object.keys(locales);
  const isMultilingual = entries.length > 1;
  const def = site.defaultLocale || "root";

  if (Object.hasOwn(locales, "root")) {
    const fallbackLang = def !== "root" ? def : "en";
    return contextFromMeta("root", locales.root, isMultilingual, fallbackLang);
  }
  if (def && Object.hasOwn(locales, def)) {
    return contextFromMeta(def, locales[def], isMultilingual, def);
  }
  if (entries.length > 0) {
    const first = entries[0];
    return contextFromMeta(first, locales[first], isMultilingual, first);
  }
  const monoLang = def !== "root" ? def : "en";
  return {
    code: "root",
    prefix: "",
    lang: monoLang,
    dir: "ltr",
    label: monoLang,
    isMultilingual: false,
  };
}

/** Looks up a locale context by Starlight locale code (`"root"`, `"zh"`, etc.). */
export function getLocaleContextByCode(
  code: string | undefined,
  site: FolioSiteRuntime
): FolioLocaleContext {
  const locales = site.locales ?? {};
  const isMultilingual = Object.keys(locales).length > 1;
  if (code && code !== "root" && Object.hasOwn(locales, code)) {
    return contextFromMeta(code, locales[code], isMultilingual, code);
  }
  return getDefaultLocaleContext(site);
}

/**
 * Resolves the active locale from a URL pathname (handling `BASE_URL`, `.html`
 * entrypoints such as `/zh.html`, and standalone `/print/<slug>` URLs).
 */
export function resolveLocaleFromPath(
  pathname: string,
  site: FolioSiteRuntime,
  baseUrl?: string
): FolioLocaleContext {
  const locales = site.locales ?? {};
  const stripped = stripBasePath(pathname, baseUrl);
  const segments = stripped.split("/").filter(Boolean);
  const firstRaw = segments[0] ?? "";
  const firstSeg = firstRaw.endsWith(".html") ? firstRaw.slice(0, -5) : firstRaw;

  // Standalone print routes live under `/print/<doc-slug>`, where the doc slug
  // itself carries the locale segment (e.g. `/print/zh/examples/answers`).
  const candidate = firstSeg === "print" ? (segments[1] ?? "") : firstSeg;

  if (candidate && candidate !== "root" && Object.hasOwn(locales, candidate)) {
    return getLocaleContextByCode(candidate, site);
  }
  return getDefaultLocaleContext(site);
}

/**
 * Splits a content collection document `id` (e.g. `"zh/docs/user/installation"`
 * or `"docs/user/installation"`) into its resolved `FolioLocaleContext` and the
 * locale-stripped path (`"docs/user/installation"`).
 *
 * Only strips a leading segment when it matches an actual non-root locale key
 * in `site.locales`, preventing false positives on 2-letter directories like
 * `cs/`, `os/`, `ai/`, or `go/`.
 */
export function resolveLocaleFromDocId(
  docId: string,
  site: FolioSiteRuntime
): { locale: FolioLocaleContext; strippedId: string } {
  const normalized = docId.replace(/^\/+|\/+$/g, "").replace(/\.(mdx?|markdown)$/i, "");
  const segments = normalized.split("/").filter(Boolean);
  const first = segments[0] ?? "";
  const locales = site.locales ?? {};

  if (first && first !== "root" && Object.hasOwn(locales, first)) {
    return {
      locale: getLocaleContextByCode(first, site),
      strippedId: segments.slice(1).join("/"),
    };
  }

  return {
    locale: getDefaultLocaleContext(site),
    strippedId: normalized,
  };
}

/**
 * Resolves the active locale inside an Astro component or injected route.
 *
 * Uses `starlightRoute.locale` when populated by Starlight middleware, and falls
 * back to `resolveLocaleFromPath(url.pathname, ...)` for injected routes where
 * frontmatter executes before `<StarlightPage>` attaches `starlightRoute`.
 */
export function resolveLocaleFromAstro(
  locals: AstroLocalsLike | undefined,
  url: URL | { pathname: string },
  site: FolioSiteRuntime,
  baseUrl?: string
): FolioLocaleContext {
  let routeLocale: string | undefined;
  let routeLang: string | undefined;
  let routeDir: "ltr" | "rtl" | undefined;
  try {
    routeLocale = locals?.starlightRoute?.locale || undefined;
    routeLang = locals?.starlightRoute?.lang || undefined;
    routeDir = locals?.starlightRoute?.dir || undefined;
  } catch {
    routeLocale = undefined;
    routeLang = undefined;
    routeDir = undefined;
  }

  if (routeLocale && routeLocale !== "root" && Object.hasOwn(site.locales ?? {}, routeLocale)) {
    return getLocaleContextByCode(routeLocale, site);
  }

  const byPath = resolveLocaleFromPath(url.pathname, site, baseUrl);
  if (byPath.prefix) return byPath;

  // On root paths, honour an explicit Starlight route lang if root meta omitted one.
  if (routeLang && !site.locales?.root?.lang) {
    return {
      ...byPath,
      lang: routeLang,
      dir: routeDir ?? byPath.dir,
    };
  }
  return byPath;
}

/** Detects whether a pathname or Starlight route id represents a 404 page. */
export function isNotFoundPath(pathname: string, routeId?: string, baseUrl?: string): boolean {
  if (routeId === "404") return true;
  const clean = stripBasePath(pathname, baseUrl).replace(/\/+$/, "");
  return clean === "/404" || clean === "/404.html" || /\/404(?:\.html)?$/.test(clean);
}

/**
 * Prefixes an internal path (`"/search"`, `"/categories/docs"`, `"/"`) with
 * `baseUrl` and the active locale prefix while leaving external URLs untouched.
 */
export function localizePath(
  href: string,
  locale: FolioLocaleContext | string | undefined,
  site: FolioSiteRuntime,
  baseUrl?: string,
  external?: boolean
): string {
  if (external || !href) return href;
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(href)) return href;

  const base = normalizeBaseUrl(baseUrl);
  const ctx =
    typeof locale === "string"
      ? getLocaleContextByCode(locale, site)
      : (locale ?? getDefaultLocaleContext(site));

  // Separate query/hash so prefixing and trailing-slash handling only touch pathname.
  const match = href.match(/^([^?#]*)(.*)$/);
  const rawPath = match ? match[1] : href;
  const suffix = match ? match[2] : "";

  let cleanPath = stripBasePath(rawPath, base);
  if (ctx.prefix) {
    const seg = cleanPath.split("/").filter(Boolean)[0] ?? "";
    if (seg !== ctx.prefix) {
      cleanPath = cleanPath === "/" ? `/${ctx.prefix}/` : `/${ctx.prefix}${cleanPath}`;
    }
  }

  let result = base ? `${base}${cleanPath}` : cleanPath;
  if (site.trailingSlash === "never" && result.length > 1) {
    result = result.replace(/\/+$/, "");
  } else if (
    site.trailingSlash === "always" &&
    !result.endsWith("/") &&
    !/\.[a-z0-9]+$/i.test(result)
  ) {
    result = `${result}/`;
  }
  return `${result || "/"}${suffix}`;
}

/**
 * Computes the destination href when switching to `targetCode` in LanguageSelect.
 * On 404 pages, safely routes to the target locale's homepage instead of a
 * nonexistent `/<locale>/404/` URL.
 */
export function buildLocaleSwitchHref(
  currentPathname: string,
  targetCode: string,
  site: FolioSiteRuntime,
  baseUrl?: string,
  options?: { is404?: boolean }
): string {
  const base = normalizeBaseUrl(baseUrl);
  const targetPrefix = targetCode === "root" ? "" : targetCode;
  const locales = site.locales ?? {};

  if (options?.is404 || isNotFoundPath(currentPathname, undefined, base)) {
    return localizePath("/", targetCode, site, base);
  }

  let pathname = stripBasePath(currentPathname, base);
  const [, firstSeg = ""] = pathname.split("/");
  const isRootHtml = firstSeg.endsWith(".html");
  const baseSlug = isRootHtml ? firstSeg.slice(0, -5) : firstSeg;

  if (baseSlug && baseSlug !== "root" && Object.hasOwn(locales, baseSlug)) {
    if (targetPrefix) {
      pathname = isRootHtml
        ? `/${targetPrefix}.html`
        : pathname.replace(`/${baseSlug}`, `/${targetPrefix}`);
    } else if (isRootHtml) {
      pathname = "/index.html";
    } else {
      pathname = pathname.slice(baseSlug.length + 1) || "/";
    }
  } else if (targetPrefix) {
    if (firstSeg === "index.html") {
      pathname = `/${targetPrefix}.html`;
    } else {
      pathname = pathname === "/" ? `/${targetPrefix}/` : `/${targetPrefix}${pathname}`;
    }
  }

  let result = base ? `${base}${pathname}` : pathname;
  if (site.trailingSlash === "never" && result.length > 1) {
    result = result.replace(/\/+$/, "");
  }
  return result || "/";
}

/**
 * Resolves a localized label from an optional `translations` map using both the
 * BCP-47 `lang` tag (e.g. `"zh-CN"`) and the short locale `code` (`"zh"`).
 */
export function pickLocalizedText(
  fallback: string,
  translations: Record<string, string> | undefined,
  locale: FolioLocaleContext
): string {
  if (!translations) return fallback;
  return (
    translations[locale.lang] ??
    translations[locale.lang.toLowerCase()] ??
    translations[locale.code] ??
    (locale.prefix ? translations[locale.prefix] : undefined) ??
    fallback
  );
}
