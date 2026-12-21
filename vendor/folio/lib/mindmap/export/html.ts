/**
 * Self-contained offline interactive HTML MindMap exporter.
 *
 * - Zero network / CDN dependencies: embeds the compiled IIFE viewer runtime,
 *   data-URL images, on-demand MathML CSS & Base64 fonts (`extraCss`),
 *   and the unified `ResolvedFolioWatermark` configuration.
 * - Both the offline viewer stage overlay AND its in-viewer "Export SVG" button
 *   render the exact same unified watermark and styles as live preview & SVG export.
 */

import type { ResolvedFolioWatermark } from "../../watermark.js";
import { escapeXml } from "../import/xml-adapter.js";
import type { MindMapDocument, MindMapThemeTokens } from "../types.js";

export interface ExportHtmlOptions {
  watermark?: ResolvedFolioWatermark | null;
  extraCss?: string;
  lang?: "en" | "zh";
}

function serializeSafeJsonScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeInlineScript(script: string): string {
  return script.replace(/<\/script/gi, "<\\/script");
}

function buildHtmlStyles(extraCss?: string): string {
  return `
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
}
#folio-mm-html-root {
  --mm-bg: #ffffff;
  --mm-panel: #ffffff;
  --mm-panel-fg: #0f172a;
  --mm-panel-border: #cbd5e1;
  --mm-accent: #2563eb;
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background: var(--mm-bg);
  color: var(--mm-panel-fg);
  user-select: none;
}
.folio-mm-stage {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: grab;
  touch-action: none;
}
.folio-mm-stage:active { cursor: grabbing; }
.folio-mm-svg { width: 100%; height: 100%; display: block; }
.folio-mm-svg g[data-mm-collapse][data-expanded="1"] {
  opacity: 0;
  transition: opacity 120ms ease;
}
.folio-mm-svg g[data-mm-collapse][data-expanded="1"]:hover,
.folio-mm-svg g[data-mm-collapse][data-expanded="1"][data-mm-hover="1"] {
  opacity: 1;
}
.folio-mm-wm {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  pointer-events: none;
  z-index: 25;
}
.folio-mm-wm[hidden] { display: none !important; }
.folio-mm-topbar {
  position: fixed;
  top: 12px;
  left: 12px;
  right: 12px;
  z-index: 40;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  pointer-events: none;
}
.folio-mm-group {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 8px;
  border-radius: 12px;
  background: var(--mm-panel);
  border: 1px solid var(--mm-panel-border);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
}
.folio-mm-title {
  font-size: 13.5px;
  font-weight: 700;
  max-width: 240px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0 4px;
}
.folio-mm-badge {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(100, 116, 139, 0.14);
  color: var(--mm-panel-fg);
  opacity: 0.85;
}
.folio-mm-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 30px;
  height: 30px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--mm-panel-fg);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.folio-mm-btn:hover { background: rgba(148, 163, 184, 0.16); }
.folio-mm-btn[aria-expanded="true"] {
  border-color: var(--mm-accent);
  color: var(--mm-accent);
}
.folio-mm-zoom-label { min-width: 44px; font-variant-numeric: tabular-nums; }
.folio-mm-search-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 6px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid var(--mm-panel-border);
  background: var(--mm-bg);
}
.folio-mm-search-input {
  width: 130px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--mm-panel-fg);
  font-size: 12.5px;
}
.folio-mm-search-count {
  font-size: 11px;
  opacity: 0.72;
  font-variant-numeric: tabular-nums;
}
.folio-mm-anchor { position: relative; display: inline-flex; }
.folio-mm-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  min-width: 172px;
  max-height: 68vh;
  overflow-y: auto;
  padding: 6px;
  border-radius: 12px;
  background: var(--mm-panel);
  border: 1px solid var(--mm-panel-border);
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.18);
  z-index: 60;
  opacity: 1;
  transform: translateY(0) scale(1);
  transition: opacity 170ms cubic-bezier(0.22, 1, 0.36, 1), transform 170ms cubic-bezier(0.22, 1, 0.36, 1), display 170ms allow-discrete;
}
@starting-style {
  .folio-mm-menu:not([hidden]) {
    opacity: 0;
    transform: translateY(-6px) scale(0.97);
  }
}
.folio-mm-menu[hidden] {
  display: none !important;
  opacity: 0;
  transform: translateY(-6px) scale(0.97);
}
.folio-mm-menu-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--mm-panel-fg);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.folio-mm-menu-item:hover { background: rgba(148, 163, 184, 0.16); }
.folio-mm-menu-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--mm-panel-border);
}
.folio-mm-level-slider {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 10px 8px;
}
.folio-mm-level-slider__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.folio-mm-level-slider__val {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--mm-accent);
  font-variant-numeric: tabular-nums;
}
.folio-mm-range {
  width: 100%;
  margin: 0;
  accent-color: var(--mm-accent);
  cursor: pointer;
}
.folio-mm-outline {
  position: fixed;
  top: 64px;
  left: 12px;
  bottom: 48px;
  width: 270px;
  z-index: 35;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  background: var(--mm-panel);
  border: 1px solid var(--mm-panel-border);
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.16);
}
.folio-mm-outline[hidden] { display: none !important; }
.folio-mm-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--mm-panel-border);
  font-size: 13px;
  font-weight: 700;
}
.folio-mm-outline-list {
  flex: 1;
  overflow-y: auto;
  padding: 6px 4px;
}
.folio-mm-ol-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 7px;
}
.folio-mm-ol-row:hover { background: rgba(148, 163, 184, 0.14); }
.folio-mm-ol-row[data-active="1"] {
  background: rgba(37, 99, 235, 0.14);
  font-weight: 600;
}
.folio-mm-ol-toggle {
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--mm-panel-fg);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.folio-mm-ol-toggle:disabled { cursor: default; opacity: 0; }
.folio-mm-ol-label {
  flex: 1;
  border: none;
  background: transparent;
  color: var(--mm-panel-fg);
  text-align: left;
  font-size: 12.5px;
  padding: 2px 4px;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.folio-mm-ol-badge { display: inline-flex; opacity: 0.72; }
.folio-mm-note-card {
  position: fixed;
  right: 16px;
  bottom: 48px;
  width: min(340px, calc(100vw - 32px));
  max-height: 45vh;
  display: flex;
  flex-direction: column;
  z-index: 45;
  border-radius: 12px;
  background: var(--mm-panel);
  border: 1px solid var(--mm-panel-border);
  box-shadow: 0 14px 32px rgba(15, 23, 42, 0.2);
}
.folio-mm-note-card[hidden] { display: none !important; }
.folio-mm-note-body {
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-y: auto;
  user-select: text;
}
.folio-mm-note-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0 12px 10px;
  font-size: 12.5px;
  color: var(--mm-accent);
  text-decoration: none;
}
.folio-mm-note-link[hidden] { display: none !important; }
.folio-mm-note-link:hover { text-decoration: underline; }
.folio-mm-lightbox {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(15, 23, 42, 0.75);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.folio-mm-lightbox[hidden] { display: none !important; }
.folio-mm-lightbox img {
  max-width: 92vw;
  max-height: 88vh;
  border-radius: 10px;
  background: #ffffff;
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.35);
}
.folio-mm-lightbox-close {
  position: fixed;
  top: 16px;
  right: 16px;
  width: 36px;
  height: 36px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.3);
  background: rgba(15, 23, 42, 0.75);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.folio-mm-hint {
  position: fixed;
  left: 50%;
  bottom: 12px;
  transform: translateX(-50%);
  z-index: 30;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--mm-panel);
  border: 1px solid var(--mm-panel-border);
  font-size: 11.5px;
  opacity: 0.84;
  white-space: nowrap;
  pointer-events: none;
}
.folio-mm-toast {
  position: fixed;
  top: 62px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 70;
  padding: 6px 14px;
  border-radius: 999px;
  background: #0f172a;
  color: #ffffff;
  font-size: 12px;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.25);
}
.folio-mm-toast[hidden] { display: none !important; }
@media (max-width: 720px) {
  .folio-mm-title { max-width: 120px; }
  .folio-mm-badge, .folio-mm-hint { display: none; }
  .folio-mm-search-input { width: 88px; }
}
${extraCss ?? ""}
`;
}

/**
 * Exports a MindMap as an offline single-file interactive HTML document.
 * Lazy-loads the bundled viewer runtime (`html-viewer-runtime.ts`) on demand.
 */
export async function exportToHtmlAsync(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  resolvedImages?: Map<string, string>,
  options: ExportHtmlOptions = {}
): Promise<string> {
  const { HTML_VIEWER_RUNTIME } = await import("./html-viewer-runtime.js");
  const lang = options.lang ?? "en";
  const isZh = lang === "zh";
  const tr = (zh: string, en: string): string => (isZh ? zh : en);

  const title = doc.title ?? doc.root.topic ?? tr("思维导图", "Mind Map");
  const imageRecord: Record<string, string> = {};
  if (resolvedImages) {
    for (const [k, v] of resolvedImages.entries()) {
      imageRecord[k] = v;
    }
  }

  const activeWatermark =
    options.watermark && options.watermark.targets.mindmapHtml !== false ? options.watermark : null;

  const payloadJson = serializeSafeJsonScript({
    doc,
    theme,
    resolvedImages: imageRecord,
    watermark: activeWatermark,
    extraCss: options.extraCss ?? "",
    lang,
  });

  return [
    "<!DOCTYPE html>",
    `<html lang="${isZh ? "zh-CN" : "en"}">`,
    "<head>",
    '  <meta charset="UTF-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    `  <title>${escapeXml(title)} - ${tr("思维导图", "Mind Map")}</title>`,
    `  <style>${buildHtmlStyles(options.extraCss)}</style>`,
    "</head>",
    "<body>",
    `  <div id="folio-mm-html-root" data-mode="${theme.mode}">`,
    '    <div class="folio-mm-stage" data-el="stage">',
    `      <svg class="folio-mm-svg" data-el="svg" aria-label="${tr("思维导图画布", "Mind Map canvas")}"></svg>`,
    "    </div>",
    '    <svg class="folio-mm-wm" data-el="watermark" aria-hidden="true" hidden></svg>',
    `    <header class="folio-mm-topbar" role="toolbar" aria-label="${tr("思维导图交互工具栏", "Mind Map toolbar")}">`,
    '      <div class="folio-mm-group">',
    `        <span class="folio-mm-title">${escapeXml(title)}</span>`,
    '        <span class="folio-mm-badge" data-el="nodeCount"></span>',
    "      </div>",
    '      <div class="folio-mm-group">',
    '        <div class="folio-mm-search-wrap">',
    '          <span data-icon="search" data-icon-size="14"></span>',
    `          <input class="folio-mm-search-input" data-el="searchInput" type="search" placeholder="${tr("搜索节点 (/)", "Search (/)")}" aria-label="${tr("搜索节点", "Search nodes")}" />`,
    '          <span class="folio-mm-search-count" data-el="searchCount"></span>',
    `          <button type="button" class="folio-mm-btn" data-act="search-prev" title="${tr("上一个", "Previous")}"><span data-icon="chevronUp" data-icon-size="13"></span></button>`,
    `          <button type="button" class="folio-mm-btn" data-act="search-next" title="${tr("下一个", "Next")}"><span data-icon="chevronDown" data-icon-size="13"></span></button>`,
    "        </div>",
    '        <div class="folio-mm-anchor">',
    `          <button type="button" class="folio-mm-btn" data-el="viewMenuBtn" aria-expanded="false" title="${tr("大纲与展开层级", "Outline & expand levels")}"><span data-icon="sitemap"></span></button>`,
    '          <div class="folio-mm-menu" data-el="viewMenu" role="menu" hidden>',
    `            <button type="button" class="folio-mm-menu-item" data-act="toggle-outline">${tr("切换大纲视图 (O)", "Toggle outline (O)")}</button>`,
    '            <div class="folio-mm-menu-divider"></div>',
    `            <button type="button" class="folio-mm-menu-item" data-act="expand-all">${tr("全部展开", "Expand all")}</button>`,
    `            <button type="button" class="folio-mm-menu-item" data-act="collapse-all">${tr("全部收起", "Collapse all")}</button>`,
    '            <div class="folio-mm-menu-divider"></div>',
    '            <div class="folio-mm-level-slider">',
    '              <div class="folio-mm-level-slider__head">',
    `                <span>${tr("展开层级", "Expand level")}</span>`,
    `                <span class="folio-mm-level-slider__val" data-el="levelVal">${tr("全部", "All")}</span>`,
    "              </div>",
    `              <input class="folio-mm-range" data-el="levelRange" type="range" min="1" max="1" step="1" value="1" aria-label="${tr("展开到指定层级", "Expand to level")}" />`,
    "            </div>",
    "          </div>",
    "        </div>",
    '        <div class="folio-mm-anchor">',
    `          <button type="button" class="folio-mm-btn" data-el="structMenuBtn" aria-expanded="false" title="${tr("切换导图结构", "Switch structure")}"><span data-icon="columns"></span></button>`,
    '          <div class="folio-mm-menu" data-el="structMenu" role="menu" hidden></div>',
    "        </div>",
    '        <div class="folio-mm-anchor">',
    `          <button type="button" class="folio-mm-btn" data-el="themeMenuBtn" aria-expanded="false" title="${tr("切换主题", "Switch theme")}"><span data-icon="palette"></span></button>`,
    '          <div class="folio-mm-menu" data-el="themeMenu" role="menu" hidden></div>',
    "        </div>",
    `        <button type="button" class="folio-mm-btn" data-tool="zoom-out" title="${tr("缩小 (-)", "Zoom out (-)")}"><span data-icon="zoomOut"></span></button>`,
    `        <button type="button" class="folio-mm-btn folio-mm-zoom-label" data-tool="reset-zoom" data-el="zoomText" title="${tr("重置为 100%", "Reset zoom (100%)")}">100%</button>`,
    `        <button type="button" class="folio-mm-btn" data-tool="zoom-in" title="${tr("放大 (+)", "Zoom in (+)")}"><span data-icon="zoomIn"></span></button>`,
    `        <button type="button" class="folio-mm-btn" data-tool="fit" title="${tr("适应画布 (0)", "Fit view (0)")}"><span data-icon="fit"></span></button>`,
    `        <button type="button" class="folio-mm-btn" data-tool="export-svg" title="${tr("另存当前视图为 SVG", "Export current view as SVG")}"><span data-icon="download"></span></button>`,
    "      </div>",
    "    </header>",
    `    <aside class="folio-mm-outline" data-el="outline" hidden aria-label="${tr("导图大纲", "Outline")}">`,
    '      <div class="folio-mm-panel-head">',
    `        <span>${tr("大纲视图", "Outline")}</span>`,
    `        <button type="button" class="folio-mm-btn" data-tool="close-outline" title="${tr("关闭大纲", "Close outline")}"><span data-icon="close" data-icon-size="14"></span></button>`,
    "      </div>",
    '      <div class="folio-mm-outline-list" data-el="outlineList"></div>',
    "    </aside>",
    `    <section class="folio-mm-note-card" data-el="noteCard" hidden aria-label="${tr("节点详情", "Node details")}">`,
    '      <div class="folio-mm-panel-head">',
    `        <span data-el="noteTitle">${tr("节点备注", "Note")}</span>`,
    `        <button type="button" class="folio-mm-btn" data-tool="close-note" title="${tr("关闭详情", "Close")}"><span data-icon="close" data-icon-size="14"></span></button>`,
    "      </div>",
    '      <div class="folio-mm-note-body" data-el="noteBody"></div>',
    '      <a class="folio-mm-note-link" data-el="noteLink" href="#" target="_blank" rel="noopener noreferrer" hidden>',
    '        <span data-icon="link" data-icon-size="13"></span>',
    `        <span>${tr("打开关联链接", "Open link")}</span>`,
    "      </a>",
    "    </section>",
    `    <div class="folio-mm-lightbox" data-el="lightbox" hidden role="dialog" aria-modal="true" aria-label="${tr("图片放大预览", "Image preview")}">`,
    `      <button type="button" class="folio-mm-lightbox-close" data-tool="close-lightbox" title="${tr("关闭图片", "Close image")}"><span data-icon="close" data-icon-size="18"></span></button>`,
    `      <img data-el="lightboxImg" alt="${tr("节点图片预览", "Node image preview")}" />`,
    "    </div>",
    `    <div class="folio-mm-hint">${tr("拖拽空白平移 / 滚轮缩放 / 方向键与 Space 展开 / Ctrl+F 搜索 / O 大纲 / 0 居中", "Drag to pan · Wheel to zoom · Arrows/Space browse · Ctrl+F search · O outline · 0 fit")}</div>`,
    '    <div class="folio-mm-toast" data-el="toast" hidden></div>',
    "  </div>",
    `  <script id="folio-mm-export-payload" type="application/json">${payloadJson}</script>`,
    `  <script>${escapeInlineScript(HTML_VIEWER_RUNTIME)}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
