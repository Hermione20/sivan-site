/**
 * starlight-theme-folio — Starlight plugin entry point.
 *
 * Registers Folio's stylesheets, component overrides, bilingual dictionaries,
 * virtual config & fonts modules, optional routes (/search, /print, /categories),
 * Markdown remark/rehype extensions, Expressive Code defaults, and build helpers.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AstroIntegration } from "astro";
import type { StarlightPlugin } from "@astrojs/starlight/types";
import { pluginCollapsibleSections } from "@expressive-code/plugin-collapsible-sections";
import { pluginLineNumbers } from "@expressive-code/plugin-line-numbers";
import {
  collectOgItemsFromDist,
  createDataStoreExternalizerPlugin,
  createStarlightProsePerfPatchPlugin,
  generateLlmsFiles,
  generateMcpIndexFiles,
  generateOgImages,
  optimizeDistSvg,
} from "./build/index.js";
import { folioTranslations } from "./i18n/index.js";
import { resolveCategoryFromId } from "./lib/categories.js";
import { buildFolioExpressiveCodeDefaults } from "./lib/expressive-code-folio.js";
import { buildFontsCss } from "./lib/fonts.js";
import { resolveLocaleFromDocId } from "./lib/locale.js";
import { createFolioMarkdownPlugins } from "./markdown/index.js";
import {
  configureMindMapPaths,
  getEmittedMindMapAssets,
  writeEmittedMindMapAssets,
} from "./markdown/remark-mindmap.js";
import {
  resolveFolioOptions,
  type FolioUserOptions,
  type ResolvedFolioOptions,
} from "./options.js";
import { assertNoRouteConflict } from "./print/index.js";
import { folioSchema } from "./schema.js";

export { folioSchema, resolveFolioOptions, createFolioMarkdownPlugins };
export {
  buildLocaleSwitchHref,
  getDefaultLocaleContext,
  getLocaleContextByCode,
  getNonRootLocaleCodes,
  isNotFoundPath,
  isZhLang,
  localizePath,
  normalizeBaseUrl,
  pickLocalizedText,
  resolveLocaleFromAstro,
  resolveLocaleFromDocId,
  resolveLocaleFromPath,
  stripBasePath,
  type FolioLocaleContext,
} from "./lib/locale.js";
export {
  buildNotFoundLocaleManifest,
  syncNotFoundLocale,
  type NotFoundLocaleBundle,
  type NotFoundLocaleManifest,
} from "./lib/not-found-locale.js";
export {
  animatePopoverBounds,
  clearPopoverPlaced,
  closeAllPopovers,
  flushPopoverAnimations,
  markPopoverPlaced,
  markPopoverScrolling,
  notifyPopoverOpen,
  registerPopover,
  type ManagedPopover,
} from "./lib/popover-manager.js";
export {
  extractUmamiMetric,
  formatCompactCount,
  initFolioFooterAnalytics,
  isAnalyticsDisabled,
  mountFolioFooterAnalytics,
  scheduleFolioAnalytics,
  trackFolioPageview,
} from "./lib/umami-stats.js";
export {
  closeAllFolioSelects,
  closeFolioSelect,
  getSelectValue,
  initFolioSelects,
  isSelectDisabled,
  openFolioSelect,
  setSelectDisabled,
  setSelectOptionHidden,
  setSelectOptions,
  setSelectValue,
  type FolioSelectOption,
} from "./lib/select-dropdown.js";
export { getFolioLabels, folioT } from "./i18n/index.js";
export {
  appendSvgWatermark,
  buildPrintWatermarkStyleVars,
  buildWatermarkSvgMarkup,
  computeWatermarkCenters,
  computeWatermarkMetrics,
  drawCanvasWatermark,
  resolveWatermarkColors,
  resolveWatermarkConfig,
  type FolioWatermarkLayout,
  type FolioWatermarkOptions,
  type FolioWatermarkTargets,
  type ResolvedFolioWatermark,
} from "./lib/watermark.js";
export {
  buildAskAiPrompt,
  buildAskAiPromptTemplate,
  buildMcpCopyPayload,
  buildMcpPromptLine1,
  isAiPromptGuarded,
  isBodyRestricted,
  resolveMcpGuideUrl,
  type AiProtectionFlags,
  type BuildAskAiPromptOptions,
  type BuildAskAiPromptTemplateOptions,
  type BuildMcpCopyPayloadOptions,
  type BuildMcpPromptLine1Options,
  type ResolveMcpGuideUrlOptions,
} from "./lib/ai-prompts.js";
export {
  DEFAULT_RELATED_LIMIT,
  DEFAULT_RELATED_WEIGHTS,
  buildDfMap,
  categoryTierScore,
  commonPrefixDepth,
  hashString,
  idfWeight,
  indexRelatedDocs,
  mulberry32,
  pairRowsWithFixedFirst,
  pairSimilarHeightRows,
  pickFallbackDocsByCategory,
  rankRelatedDocs,
  recencyBonus,
  tokenizeUrlSegments,
  weightedJaccard,
  type IndexRelatedOptions,
  type IndexedRelatedDoc,
  type RankRelatedOptions,
  type RelatedCandidateInput,
  type RelatedContext,
  type RelatedRecommendation,
} from "./lib/related.js";
export {
  buildCategoryPrefixes,
  diceBigramSimilarity,
  normalize404Path,
  predict404Categories,
  predict404Posts,
  select404Recommendations,
  stripBaseAndLocalePath,
  type Normalize404Options,
  type Normalized404Path,
  type NotFoundCategoryChild,
  type NotFoundCategoryGrid,
  type NotFoundCategoryNode,
  type Predict404Options,
  type Prediction404Result,
  type Scored404Item,
} from "./lib/url-prediction.js";
export {
  CODE_COPY_MODE_KEY,
  CODE_THEME_KEY,
  DEFAULT_CODE_COPY_MODE,
  DEFAULT_CODE_THEME,
  FOLIO_CODE_THEMES,
  FOLIO_CODE_THEME_IDS,
  FOLIO_CODE_THEME_MAP,
  FOLIO_SEMANTIC_TOKEN_COLORS,
  getCodeThemeMeta,
  isFolioCodeTheme,
  type FolioCodeCopyMode,
  type FolioCodeThemeId,
  type FolioCodeThemeMeta,
  type SemanticCodePalette,
} from "./lib/code-themes.js";
export {
  getCodeLangLabel,
  highlightCodeHastLines,
  highlightCodeLinesHtml,
  normalizeCodeLang,
  tokenizeCodeForMindMap,
} from "./lib/code-highlight.js";
export {
  collectDuplicateTransitionNames,
  normalizeTransitionKey,
  resolveDeepestCategoryName,
  toTransitionName,
} from "./lib/categories.js";
export {
  collectTagBuckets,
  filterDocsForFeed,
  getDocPubTime,
  mapDocToPostRow,
  sortDocsByDateDesc,
  toTagRouteParam,
  type ArchiveTagDoc,
  type TagBucket,
} from "./lib/tags.js";
export type {
  FolioAccent,
  FolioArchivesOptions,
  FolioBuildOptions,
  FolioCategoriesOptions,
  FolioCategoryNode,
  FolioFooterAnalyticsOptions,
  FolioFooterLink,
  FolioFooterOptions,
  FolioRelatedPostsOptions,
  ResolvedFolioFooterAnalytics,
  FolioGeoAuthor,
  FolioGeoContentSource,
  FolioGeoOptions,
  FolioJsonLdOptions,
  FolioLlmsOptions,
  FolioLocaleMeta,
  FolioMarkdownOptions,
  FolioMcpOptions,
  FolioMindmapOptions,
  FolioNavItem,
  FolioOgFontSpec,
  FolioOgOptions,
  FolioPerfOptions,
  FolioRobotsOptions,
  FolioRssOptions,
  FolioSeoOptions,
  FolioSeoVerification,
  FolioSiteRuntime,
  FolioTagsOptions,
  FolioUserOptions,
  ResolvedFolioGeoOptions,
  ResolvedFolioOptions,
  ResolvedFolioSeoOptions,
} from "./options.js";
export type {
  FontChoice,
  FontRuntimeEntry,
  FontRuntimeManifest,
  FontsUserConfig,
  ResolvedFontsConfig,
} from "./lib/fonts.js";
export { buildFontRuntimeManifest, LATIN_UNICODE_RANGE } from "./lib/fonts.js";
export type { FolioTranslationKey } from "./i18n/index.js";

const CONFIG_VIRTUAL_ID = "virtual:starlight-theme-folio/config";
const RESOLVED_CONFIG_VIRTUAL_ID = `\0${CONFIG_VIRTUAL_ID}`;
const FONTS_CSS_VIRTUAL_ID = "virtual:starlight-theme-folio/fonts.css";
const RESOLVED_FONTS_CSS_VIRTUAL_ID = `\0${FONTS_CSS_VIRTUAL_ID}`;

const DEFAULT_PAGEFIND_EXCLUDES = [
  "[data-pagefind-ignore]",
  ".folio-related",
  ".folio-tip",
  ".folio-footer",
  ".folio-toc",
  ".folio-htoc",
  ".folio-prefs",
  ".folio-theme-select",
  ".folio-lang-select",
  ".answers-split",
  ".katex-mathml",
  "math annotation",
];

interface UnifiedProcessorLike {
  name?: string;
  options?: {
    remarkPlugins?: unknown[];
    rehypePlugins?: unknown[];
  };
}

function createVirtualModulesPlugin(options: ResolvedFolioOptions) {
  const serializedConfig = `export default ${JSON.stringify(options)};`;
  const generatedFontsCss = buildFontsCss(options.fonts);

  return {
    name: "starlight-theme-folio-virtual-modules",
    resolveId(id: string) {
      if (id === CONFIG_VIRTUAL_ID) return RESOLVED_CONFIG_VIRTUAL_ID;
      if (id === FONTS_CSS_VIRTUAL_ID) return RESOLVED_FONTS_CSS_VIRTUAL_ID;
      return null;
    },
    load(id: string) {
      if (id === RESOLVED_CONFIG_VIRTUAL_ID) return serializedConfig;
      if (id === RESOLVED_FONTS_CSS_VIRTUAL_ID) return generatedFontsCss;
      return null;
    },
  };
}

function createMindMapDevAssetsPlugin(baseUrl?: string) {
  const basePrefix = (baseUrl ?? "").trim().replace(/\/+$/, "");
  const mountPrefix = `${basePrefix === "/" ? "" : basePrefix}/mindmap-data/`;

  return {
    name: "starlight-theme-folio-mindmap-assets",
    configureServer(server: {
      middlewares: {
        use: (
          fn: (
            req: { url?: string },
            res: {
              statusCode: number;
              setHeader: (k: string, v: string) => void;
              end: (body: string) => void;
            },
            next: () => void
          ) => void
        ) => void;
      };
    }) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url?.split("?")[0] ?? "";
        if (!rawUrl.startsWith(mountPrefix)) {
          next();
          return;
        }
        const fileName = decodeURIComponent(rawUrl.slice(mountPrefix.length));
        const payload = getEmittedMindMapAssets().get(fileName);
        if (!payload) {
          next();
          return;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.end(payload);
      });
    },
  };
}

function routeEntrypoint(relativePath: string): string {
  return fileURLToPath(new URL(relativePath, import.meta.url));
}

function hasStaticOrPageFile(rootDir: string, srcDir: string, filename: string): boolean {
  const pubPath = path.join(rootDir, "public", filename);
  if (fs.existsSync(pubPath)) return true;
  const pagesDir = path.join(srcDir, "pages");
  const candidates = [filename, `${filename}.ts`, `${filename}.js`, `${filename}.mjs`];
  return candidates.some(name => fs.existsSync(path.join(pagesDir, name)));
}

function createFolioAstroIntegration(
  options: ResolvedFolioOptions,
  locales: Record<string, unknown> | undefined
): AstroIntegration {
  let cacheStoreDir = "";
  let dotAstroStoreDir = "";
  let distDir = "";
  let projectRootDir = "";
  let siteOrigin = "https://example.com";

  return {
    name: "starlight-theme-folio-integration",
    hooks: {
      "astro:config:setup": ({ config, command, injectRoute, updateConfig, logger }) => {
        const rootDir = fileURLToPath(config.root);
        configureMindMapPaths(rootDir, config.base);

        const vitePlugins: unknown[] = [
          createVirtualModulesPlugin(options),
          createMindMapDevAssetsPlugin(config.base),
        ];

        const prosePlugin = createStarlightProsePerfPatchPlugin(options.perf.prosePatch);
        if (prosePlugin) vitePlugins.push(prosePlugin);

        if (command === "build") {
          const dsPlugin = createDataStoreExternalizerPlugin(options.build.dataStore, {
            getCacheStoreDir: () => cacheStoreDir,
            getDotAstroStoreDir: () => dotAstroStoreDir,
          });
          if (dsPlugin) vitePlugins.push(dsPlugin);
        }

        // Attach remark/rehype plugins when the site uses `@astrojs/markdown-remark`'s `unified()` processor
        const processor = (config.markdown as { processor?: UnifiedProcessorLike } | undefined)
          ?.processor;
        if (processor?.name === "unified" && processor.options) {
          const { remarkPlugins, rehypePlugins } = createFolioMarkdownPlugins(
            options,
            rootDir,
            config.base
          );
          processor.options.remarkPlugins ??= [];
          processor.options.rehypePlugins ??= [];
          processor.options.remarkPlugins.push(...remarkPlugins);
          processor.options.rehypePlugins.push(...rehypePlugins);
        } else {
          const wantsUnified =
            options.markdown.includes ||
            options.markdown.marker ||
            options.markdown.abbreviations ||
            options.markdown.imageZoom ||
            options.markdown.figureMath ||
            options.markdown.mermaid ||
            options.markdown.mindmap ||
            options.markdown.tableLayout;
          if (wantsUnified) {
            logger.info(
              'Folio Markdown plugins (includes, marker, abbreviations, KaTeX, Mermaid, MindMap, image zoom) require `markdown: { processor: unified({}) }` from "@astrojs/markdown-remark" in astro.config.mjs.'
            );
          }
        }

        const nonRootLocales = Object.keys(locales ?? {}).filter(key => key !== "root");

        // Dedicated search page route
        if (options.search === "page") {
          assertNoRouteConflict(config.srcDir, "search");
          injectRoute({
            pattern: "/search",
            entrypoint: routeEntrypoint("./routes/search.astro"),
          });
          for (const locale of nonRootLocales) {
            injectRoute({
              pattern: `/${locale}/search`,
              entrypoint: routeEntrypoint("./routes/search.astro"),
            });
          }
        }

        // Standalone print route
        if (options.print) {
          assertNoRouteConflict(config.srcDir, "print");
          injectRoute({
            pattern: "/print/[...slug]",
            entrypoint: routeEntrypoint("./routes/print.astro"),
          });
        }

        // Multi-level category index & branch routes
        if (options.categories) {
          const basePath = options.categories.basePath || "/categories";
          assertNoRouteConflict(config.srcDir, basePath);
          injectRoute({
            pattern: basePath,
            entrypoint: routeEntrypoint("./routes/categories-index.astro"),
          });
          injectRoute({
            pattern: `${basePath}/[...cata]`,
            entrypoint: routeEntrypoint("./routes/categories-branch.astro"),
          });
          for (const locale of nonRootLocales) {
            injectRoute({
              pattern: `/${locale}${basePath}`,
              entrypoint: routeEntrypoint("./routes/categories-index.astro"),
            });
            injectRoute({
              pattern: `/${locale}${basePath}/[...cata]`,
              entrypoint: routeEntrypoint("./routes/categories-branch.astro"),
            });
          }
        }

        // Chronological archive route (/archives + localized)
        if (options.archives) {
          const basePath = options.archives.basePath || "/archives";
          assertNoRouteConflict(config.srcDir, basePath);
          injectRoute({
            pattern: basePath,
            entrypoint: routeEntrypoint("./routes/archives.astro"),
          });
          for (const locale of nonRootLocales) {
            injectRoute({
              pattern: `/${locale}${basePath}`,
              entrypoint: routeEntrypoint("./routes/archives.astro"),
            });
          }
        }

        // Tag index & detail routes (/tags, /tags/[tag] + localized)
        if (options.tags) {
          const basePath = options.tags.basePath || "/tags";
          assertNoRouteConflict(config.srcDir, basePath);
          injectRoute({
            pattern: basePath,
            entrypoint: routeEntrypoint("./routes/tags-index.astro"),
          });
          injectRoute({
            pattern: `${basePath}/[tag]`,
            entrypoint: routeEntrypoint("./routes/tags-detail.astro"),
          });
          for (const locale of nonRootLocales) {
            injectRoute({
              pattern: `/${locale}${basePath}`,
              entrypoint: routeEntrypoint("./routes/tags-index.astro"),
            });
          }
          if (nonRootLocales.length > 0) {
            injectRoute({
              pattern: `/[locale]${basePath}/[tag]`,
              entrypoint: routeEntrypoint("./routes/tags-detail-localized.astro"),
            });
          }
        }

        // Standalone fullscreen MindMap workbench route (/mindmap + localized)
        if (options.mindmap) {
          const basePath = options.mindmap.basePath || "/mindmap";
          assertNoRouteConflict(config.srcDir, basePath);
          injectRoute({
            pattern: basePath,
            entrypoint: routeEntrypoint("./routes/mindmap.astro"),
          });
          for (const locale of nonRootLocales) {
            injectRoute({
              pattern: `/${locale}${basePath}`,
              entrypoint: routeEntrypoint("./routes/mindmap.astro"),
            });
          }
        }

        const rootDirPath = fileURLToPath(config.root);
        const srcDirPath = fileURLToPath(config.srcDir);

        // Static /robots.txt route (skipped gracefully if the site already defines one)
        if (options.seo.robots && !hasStaticOrPageFile(rootDirPath, srcDirPath, "robots.txt")) {
          injectRoute({
            pattern: "/robots.txt",
            entrypoint: routeEntrypoint("./routes/robots.txt.ts"),
          });
        }

        // Static /rss.xml feed (skipped gracefully if the site already defines one)
        if (options.seo.rss && !hasStaticOrPageFile(rootDirPath, srcDirPath, "rss.xml")) {
          injectRoute({
            pattern: "/rss.xml",
            entrypoint: routeEntrypoint("./routes/rss.xml.ts"),
          });
        }

        // Opt-in raw Markdown route (/raw/[...id].md)
        if (options.geo.rawMarkdown) {
          assertNoRouteConflict(config.srcDir, "raw");
          injectRoute({
            pattern: "/raw/[...id].md",
            entrypoint: routeEntrypoint("./routes/raw-md.ts"),
          });
        }

        const existingInlineLimit = config.vite?.build?.assetsInlineLimit;
        updateConfig({
          vite: {
            plugins: vitePlugins as NonNullable<typeof config.vite.plugins>,
            build: {
              assetsInlineLimit(filePath: string, content: Buffer) {
                const normalized = filePath.replaceAll("\\", "/");
                if (normalized.includes("/assets/icons/") && normalized.endsWith(".svg")) {
                  return false;
                }
                if (typeof existingInlineLimit === "function") {
                  return existingInlineLimit(filePath, content);
                }
                if (typeof existingInlineLimit === "number") {
                  return content.byteLength < existingInlineLimit;
                }
                return undefined;
              },
            },
          },
        });
      },

      "astro:config:done": ({ config }) => {
        projectRootDir = fileURLToPath(config.root);
        cacheStoreDir = fileURLToPath(new URL("data-store/", config.cacheDir));
        dotAstroStoreDir = fileURLToPath(new URL(".astro/data-store/", config.root));
        distDir = fileURLToPath(config.outDir);
        siteOrigin = (config.site ?? "https://example.com").replace(/\/+$/, "");
      },

      "astro:build:done": async ({ dir, pages, logger }) => {
        const finalDist = fileURLToPath(dir) || distDir;

        writeEmittedMindMapAssets(finalDist, logger);

        if (options.categories && options.categories.onUncategorized !== "off") {
          const catBase = (options.categories.basePath || "/categories").replace(/^\/+|\/+$/g, "");
          const archivesBase = options.archives
            ? (options.archives.basePath || "/archives").replace(/^\/+|\/+$/g, "")
            : "";
          const tagsBase = options.tags
            ? (options.tags.basePath || "/tags").replace(/^\/+|\/+$/g, "")
            : "";
          const mindmapBase = options.mindmap
            ? (options.mindmap.basePath || "/mindmap").replace(/^\/+|\/+$/g, "")
            : "";
          const skip = new Set(options.categories.skipTopLevel);
          const uncategorized: string[] = [];

          for (const page of pages) {
            const cleanPath = page.pathname.replace(/^\/+|\/+$/g, "");
            if (!cleanPath || cleanPath === "404") continue;

            const { strippedId } = resolveLocaleFromDocId(cleanPath, options.site);
            if (!strippedId) continue;

            const firstSeg = strippedId.split("/")[0] ?? "";
            if (
              firstSeg === "404" ||
              firstSeg === "search" ||
              firstSeg === "print" ||
              firstSeg === "raw" ||
              firstSeg === "og" ||
              firstSeg === catBase ||
              (archivesBase && firstSeg === archivesBase) ||
              (tagsBase && firstSeg === tagsBase) ||
              (mindmapBase && firstSeg === mindmapBase) ||
              skip.has(firstSeg)
            ) {
              continue;
            }
            if (
              options.categories.contentPrefix &&
              !strippedId.startsWith(`${options.categories.contentPrefix}/`) &&
              strippedId !== options.categories.contentPrefix
            ) {
              continue;
            }

            const resolved = resolveCategoryFromId(
              options.categories.tree,
              cleanPath,
              options.categories.contentPrefix,
              undefined,
              options.site
            );
            if (!resolved.matched) {
              uncategorized.push(`/${cleanPath}/`);
            }
          }

          if (uncategorized.length > 0) {
            const msg = `[starlight-theme-folio] ${uncategorized.length} route(s) do not match any node in \`categories.tree\`: ${uncategorized.join(", ")}`;
            if (options.categories.onUncategorized === "error") {
              throw new Error(msg);
            }
            logger.warn(msg);
          }
        }

        if (options.build.optimizeSvg) {
          await optimizeDistSvg(finalDist, logger);
        }

        if (options.build.og) {
          const items = await collectOgItemsFromDist(finalDist);
          await generateOgImages(items, options.build.og, logger);
        }

        if (options.geo.llms) {
          generateLlmsFiles(projectRootDir, finalDist, siteOrigin, options, logger);
        }

        if (options.geo.mcp && options.geo.mcp.outDir) {
          generateMcpIndexFiles(projectRootDir, finalDist, siteOrigin, options, logger);
        }
      },
    },
  };
}

/**
 * Creates the Starlight Folio theme plugin.
 */
export function starlightThemeFolio(userOptions?: FolioUserOptions): StarlightPlugin {
  const options = resolveFolioOptions(userOptions);

  return {
    name: "starlight-theme-folio",
    hooks: {
      "i18n:setup"({ injectTranslations }) {
        injectTranslations(folioTranslations);
      },

      "config:setup"({ config, updateConfig, addIntegration, astroConfig, logger }) {
        if (astroConfig.scopedStyleStrategy !== "where") {
          logger.warn(
            'Set `scopedStyleStrategy: "where"` in astro.config.mjs so Folio\'s zero-specificity theme rules work cleanly alongside component styles.'
          );
        }

        const folioCss = [
          "starlight-theme-folio/styles/palette.css",
          "starlight-theme-folio/styles/code-themes.css",
          "starlight-theme-folio/styles/fonts.css",
          "starlight-theme-folio/styles/base.css",
          "starlight-theme-folio/styles/layout.css",
          "starlight-theme-folio/styles/chrome.css",
          "starlight-theme-folio/styles/doc-prose.css",
          "starlight-theme-folio/styles/kit-base.css",
          "starlight-theme-folio/styles/kit.css",
          ...(options.answers ? ["starlight-theme-folio/styles/answers.css"] : []),
        ];

        const existingComponents = config.components ?? {};
        const componentDefaults: Record<string, string> = {
          Head: "starlight-theme-folio/components/Head.astro",
          Header: "starlight-theme-folio/components/Header.astro",
          PageFrame: "starlight-theme-folio/components/PageFrame.astro",
          MobileMenuToggle: "starlight-theme-folio/components/MobileMenuToggle.astro",
          ThemeProvider: "starlight-theme-folio/components/ThemeProvider.astro",
          ThemeSelect: "starlight-theme-folio/components/ThemeSelect.astro",
          LanguageSelect: "starlight-theme-folio/components/LanguageSelect.astro",
          Sidebar: "starlight-theme-folio/components/Sidebar.astro",
          TableOfContents: "starlight-theme-folio/components/BlockToc.astro",
          MobileTableOfContents: "starlight-theme-folio/components/MobileTableOfContents.astro",
          MobileMenuFooter: "starlight-theme-folio/components/MobileMenuFooter.astro",
          PageTitle: "starlight-theme-folio/components/PageTitle.astro",
          MarkdownContent: "starlight-theme-folio/components/MarkdownContent.astro",
          Footer: "starlight-theme-folio/components/Footer.astro",
          ...(options.search === "page"
            ? { Search: "starlight-theme-folio/components/Search.astro" }
            : {}),
        };

        const mergedComponents: Record<string, string> = { ...existingComponents };
        for (const [slot, target] of Object.entries(componentDefaults)) {
          if (!mergedComponents[slot]) {
            mergedComponents[slot] = target;
          }
        }

        // Expressive Code defaults: Folio semantic CSS-variable single theme (0-JS 12-theme switcher)
        let expressiveCodeUpdate: Record<string, unknown> | undefined;
        if (config.expressiveCode !== false) {
          const userEc =
            typeof config.expressiveCode === "object" && config.expressiveCode !== null
              ? (config.expressiveCode as Record<string, unknown>)
              : {};
          const userPlugins = Array.isArray(userEc.plugins) ? userEc.plugins : [];
          const hasLineNumbers = userPlugins.some(
            p => (p as { name?: string })?.name === "Line Numbers"
          );
          const hasCollapsible = userPlugins.some(
            p => (p as { name?: string })?.name === "Collapsible Sections"
          );
          const extraPlugins = [
            ...(hasLineNumbers ? [] : [pluginLineNumbers()]),
            ...(hasCollapsible ? [] : [pluginCollapsibleSections()]),
          ];
          expressiveCodeUpdate = {
            expressiveCode: buildFolioExpressiveCodeDefaults(userEc, extraPlugins),
          };
        }

        // Pagefind default excludeSelectors (preserve user exclusions)
        let pagefindUpdate: Record<string, unknown> | undefined;
        if (config.pagefind !== false) {
          const userPf =
            typeof config.pagefind === "object" && config.pagefind !== null ? config.pagefind : {};
          const userExcludes = userPf.index?.excludeSelectors ?? [];
          const mergedExcludes = Array.from(
            new Set([...DEFAULT_PAGEFIND_EXCLUDES, ...userExcludes])
          );
          pagefindUpdate = {
            pagefind: {
              ...userPf,
              index: {
                ...userPf.index,
                excludeSelectors: mergedExcludes,
              },
            },
          };
        }

        // Capture Starlight site metadata & locales cleanly for runtime components (zero internal Starlight virtual imports)
        const rawTitle = config.title;
        const titleByLocale: Record<string, string> = {};
        let resolvedTitle = "Starlight Folio";
        if (typeof rawTitle === "string") {
          resolvedTitle = rawTitle;
        } else if (rawTitle && typeof rawTitle === "object") {
          for (const [k, v] of Object.entries(rawTitle as Record<string, string>)) {
            if (typeof v === "string") titleByLocale[k] = v;
          }
          resolvedTitle =
            titleByLocale.en ??
            titleByLocale[config.defaultLocale ?? "root"] ??
            Object.values(titleByLocale)[0] ??
            "Starlight Folio";
        }
        const resolvedLocales: Record<
          string,
          { code: string; label: string; lang?: string; dir?: "ltr" | "rtl" }
        > = {};
        if (config.locales && typeof config.locales === "object") {
          for (const [code, loc] of Object.entries(config.locales)) {
            if (!loc || typeof loc !== "object") continue;
            const entry = loc as { label?: string; lang?: string; dir?: "ltr" | "rtl" };
            resolvedLocales[code] = {
              code,
              label: entry.label ?? code,
              lang: entry.lang,
              dir: entry.dir,
            };
          }
        }
        options.site = {
          title: resolvedTitle,
          titleByLocale,
          description: typeof config.description === "string" ? config.description : "",
          defaultLocale: config.defaultLocale ?? "root",
          locales: resolvedLocales,
          trailingSlash: astroConfig.trailingSlash ?? "ignore",
        };

        updateConfig({
          customCss: [...folioCss, ...(config.customCss ?? [])],
          components: mergedComponents,
          tableOfContents:
            config.tableOfContents === undefined
              ? { minHeadingLevel: 2, maxHeadingLevel: 4 }
              : config.tableOfContents,
          markdown: {
            ...config.markdown,
            headingLinks: config.markdown?.headingLinks ?? options.perf.headingLinks,
          },
          ...expressiveCodeUpdate,
          ...pagefindUpdate,
        });

        addIntegration(createFolioAstroIntegration(options, config.locales));
      },
    },
  };
}

export const folio = starlightThemeFolio;
export default starlightThemeFolio;
