/**
 * Client & SSR helper for static `/404.html` pages served under any localized URL
 * (e.g. `/zh/missing-path/`).
 *
 * Because static hosts serve a single `/404.html` built at root locale, this module:
 * 1. Builds a compact per-locale manifest from `ResolvedFolioOptions` at SSR time.
 * 2. On client boot, resolves the active locale from `window.location.pathname`
 *    via `resolveLocaleFromPath()` and updates `<html lang>`, `<title>`, `<meta description>`,
 *    404 page body, Header chrome (nav, search, theme/lang/prefs labels), and Footer chrome
 *    (links, sitemap, analytics labels) without mutating `localStorage["folio-lang"]`.
 */

import { getFolioLabels } from "../i18n/index.js";
import type { FolioSiteRuntime, ResolvedFolioOptions } from "../options.js";
import {
  getLocaleContextByCode,
  localizePath,
  normalizeBaseUrl,
  pickLocalizedText,
  resolveLocaleFromPath,
} from "./locale.js";

export interface NotFoundLocaleBundle {
  code: string;
  lang: string;
  dir: "ltr" | "rtl";
  siteTitle: string;
  homeHref: string;
  searchHref: string;
  notFoundTitle: string;
  notFoundDesc: string;
  homeLabel: string;
  searchLabel: string;
  navLabel: string;
  themeLabel: string;
  themeOptions: Record<string, string>;
  langLabel: string;
  prefsLabel: string;
  drawerLabel: string;
  navItems: Array<{ href: string; label: string }>;
  footerLinks: Array<{ href: string; label: string }>;
  rssLabel: string;
  sitemapLabel: string;
  viewsLabel: string;
  onlineLabel: string;
}

export interface NotFoundLocaleManifest {
  ssrCode: string;
  baseUrl: string;
  site: FolioSiteRuntime;
  bundles: Record<string, NotFoundLocaleBundle>;
}

export function buildNotFoundLocaleManifest(
  config: ResolvedFolioOptions,
  baseUrlRaw: string | undefined,
  ssrCode: string
): NotFoundLocaleManifest {
  const baseUrl = normalizeBaseUrl(baseUrlRaw);
  const codes = new Set<string>(["root", ...Object.keys(config.site.locales ?? {})]);
  const bundles: Record<string, NotFoundLocaleBundle> = {};

  for (const code of codes) {
    const ctx = getLocaleContextByCode(code, config.site);
    const labels = getFolioLabels(ctx.lang);
    const siteTitle =
      config.site.titleByLocale[ctx.lang] ??
      config.site.titleByLocale[ctx.code] ??
      config.site.title;

    bundles[ctx.code] = {
      code: ctx.code,
      lang: ctx.lang,
      dir: ctx.dir,
      siteTitle,
      homeHref: localizePath("/", ctx, config.site, baseUrl),
      searchHref: localizePath("/search", ctx, config.site, baseUrl),
      notFoundTitle: labels["folio.notFound.title"],
      notFoundDesc: labels["folio.notFound.description"],
      homeLabel: labels["folio.notFound.home"],
      searchLabel: labels["folio.notFound.search"],
      navLabel: labels["folio.nav.label"],
      themeLabel: labels["folio.theme.label"],
      themeOptions: {
        system: labels["folio.theme.system"],
        gray: labels["folio.theme.gray"],
        green: labels["folio.theme.green"],
        cream: labels["folio.theme.cream"],
        dark: labels["folio.theme.dark"],
      },
      langLabel: labels["folio.lang.label"],
      prefsLabel: labels["folio.prefs.title"],
      drawerLabel: labels["folio.sidebar.openDrawer"],
      navItems: config.nav.map(item => ({
        href: localizePath(item.href, ctx, config.site, baseUrl),
        label: pickLocalizedText(item.label, item.translations, ctx),
      })),
      footerLinks: config.footer.links.map(link => ({
        href: localizePath(link.href, ctx, config.site, baseUrl, link.external),
        label: pickLocalizedText(link.label, link.translations, ctx),
      })),
      rssLabel: labels["folio.footer.rss"],
      sitemapLabel: labels["folio.footer.sitemap"],
      viewsLabel: labels["folio.footer.views"],
      onlineLabel: labels["folio.footer.online"],
    };
  }

  return {
    ssrCode,
    baseUrl,
    site: config.site,
    bundles,
  };
}

export function syncNotFoundLocale(manifest: NotFoundLocaleManifest): void {
  const resolved = resolveLocaleFromPath(window.location.pathname, manifest.site, manifest.baseUrl);
  const bundle = manifest.bundles[resolved.code] ?? manifest.bundles[manifest.ssrCode];
  if (!bundle) return;

  document.documentElement.lang = bundle.lang;
  document.documentElement.dir = bundle.dir;
  document.title = `${bundle.notFoundTitle} | ${bundle.siteTitle}`;

  const metaDesc = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (metaDesc) metaDesc.content = bundle.notFoundDesc;

  // 404 body nodes
  const heading = document.querySelector<HTMLElement>("[data-folio-404-title]");
  if (heading) heading.textContent = bundle.notFoundTitle;

  const desc = document.querySelector<HTMLElement>("[data-folio-404-desc]");
  if (desc) desc.textContent = bundle.notFoundDesc;

  const homeBtn = document.querySelector<HTMLAnchorElement>("[data-folio-404-home]");
  if (homeBtn) {
    homeBtn.href = bundle.homeHref;
    homeBtn.textContent = bundle.homeLabel;
  }

  const searchBtn = document.querySelector<HTMLAnchorElement>("[data-folio-404-search]");
  if (searchBtn) {
    searchBtn.href = bundle.searchHref;
    searchBtn.textContent = bundle.searchLabel;
  }

  // Header brand link & nav items
  const siteTitleLink = document.querySelector<HTMLAnchorElement>("header a.site-title");
  if (siteTitleLink) siteTitleLink.href = bundle.homeHref;

  const headerNav = document.querySelector<HTMLElement>("header nav.folio-site-nav");
  if (headerNav) {
    headerNav.setAttribute("aria-label", bundle.navLabel);
    const navLinks = Array.from(headerNav.querySelectorAll<HTMLAnchorElement>("a"));
    navLinks.forEach((a, idx) => {
      const spec = bundle.navItems[idx];
      if (!spec) return;
      a.href = spec.href;
      a.textContent = spec.label;
    });
  }

  // Header search trigger
  const searchLink = document.querySelector<HTMLAnchorElement>("site-search a.folio-search-link");
  if (searchLink) {
    searchLink.href = bundle.searchHref;
    searchLink.dataset.folioSearchBase = bundle.searchHref;
    searchLink.setAttribute("aria-label", bundle.searchLabel);
    const txt = searchLink.querySelector<HTMLElement>(".folio-search-txt");
    if (txt) txt.textContent = bundle.searchLabel;
  }

  // Header chrome trigger labels
  const themeTrigger = document.querySelector<HTMLElement>(".folio-theme-trigger");
  if (themeTrigger) {
    themeTrigger.setAttribute("aria-label", bundle.themeLabel);
    themeTrigger.setAttribute("title", bundle.themeLabel);
  }
  for (const item of document.querySelectorAll<HTMLElement>("[data-folio-theme-option]")) {
    const key = item.dataset.folioThemeOption;
    const labelEl = item.querySelector<HTMLElement>(".folio-theme-item-label");
    if (key && labelEl && bundle.themeOptions[key]) {
      labelEl.textContent = bundle.themeOptions[key];
    }
  }

  const langTrigger = document.querySelector<HTMLElement>(".folio-lang-trigger");
  if (langTrigger) {
    langTrigger.setAttribute("aria-label", bundle.langLabel);
    langTrigger.setAttribute("title", bundle.langLabel);
  }

  const prefsTrigger = document.querySelector<HTMLElement>(".folio-prefs-trigger");
  if (prefsTrigger) {
    prefsTrigger.setAttribute("aria-label", bundle.prefsLabel);
    prefsTrigger.setAttribute("title", bundle.prefsLabel);
  }

  const drawerToggle = document.querySelector<HTMLElement>(".folio-drawer-toggle");
  if (drawerToggle) {
    drawerToggle.setAttribute("aria-label", bundle.drawerLabel);
    drawerToggle.setAttribute("title", bundle.drawerLabel);
  }

  // Footer navigation links & stat labels
  const footerNav = document.querySelector<HTMLElement>(".folio-footer-links");
  if (footerNav) {
    footerNav.setAttribute("aria-label", bundle.navLabel);
    const links = Array.from(footerNav.querySelectorAll<HTMLAnchorElement>("a.folio-footer-link"));
    links.forEach((a, idx) => {
      const span = a.querySelector<HTMLElement>("span");
      const spec = bundle.footerLinks[idx];
      if (spec) {
        a.href = spec.href;
        if (span) span.textContent = spec.label;
      } else if (a.href.endsWith("/rss.xml") && span) {
        span.textContent = bundle.rssLabel;
      } else if (a.href.endsWith("/sitemap-index.xml") && span) {
        span.textContent = bundle.sitemapLabel;
      }
    });
  }

  const viewsEl = document.querySelector<HTMLElement>("[data-umami-pageviews]");
  const viewsLabelEl = viewsEl?.previousElementSibling;
  if (viewsLabelEl instanceof HTMLElement) viewsLabelEl.textContent = bundle.viewsLabel;

  const onlineEl = document.querySelector<HTMLElement>("[data-umami-online]");
  const onlineLabelEl = onlineEl?.previousElementSibling;
  if (onlineLabelEl instanceof HTMLElement) onlineLabelEl.textContent = bundle.onlineLabel;
}
