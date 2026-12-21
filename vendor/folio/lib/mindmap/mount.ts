import { type FolioIconName, iconHref } from "../../assets/icons/index.js";
import {
  clearPopoverPlaced,
  markPopoverPlaced,
  notifyPopoverOpen,
  registerPopover,
} from "../popover-manager.js";
import { getSelectValue, initFolioSelects, setSelectValue } from "../select-dropdown.js";
import { appendSvgWatermark, type ResolvedFolioWatermark } from "../watermark.js";
import {
  detectMindMapLocale,
  getLocalizedStructureOptions,
  getLocalizedThemeOptions,
  mmText,
} from "./i18n.js";
import { collectResolvedImages, resolveIdbImage } from "./idb-images.js";
import { computeLayout } from "./layout/index.js";
import {
  cloneDoc,
  collapseAllNodes,
  expandAllNodes,
  expandToLevel,
  findNode,
  getDocMaxDepth,
  normalizeDocument,
  setNodeExpanded,
} from "./operations.js";
import { MindMapOutliner } from "./outliner.js";
import { buildFolioSelectDom, MindMapContextMenu } from "./panels.js";
import { createMindMapPanZoom } from "./pan-zoom.js";
import { buildStandaloneSvg, type MindMapIconUrls, MindMapSvgRenderer } from "./renderer.js";
import { sanitizeHref } from "./sanitize.js";
import { MindMapSearchPanel } from "./search.js";
import { bindMindMapShortcuts } from "./shortcuts.js";
import { createEditorHandoff, loadViewerPrefs, saveViewerPrefs } from "./storage.js";
import { observeSiteThemeChange, resolveThemeTokens } from "./themes.js";
import type {
  LayoutResult,
  MindMapDocument,
  MindMapNode,
  MindMapPermissions,
  MindMapStructure,
  MindMapThemeId,
  MindMapThemeTokens,
} from "./types.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export function getMindMapIconUrls(): MindMapIconUrls {
  return {
    copy: iconHref("copy"),
    external: iconHref("mm-external"),
    note: iconHref("mm-note"),
  };
}

/** Reads resolved site watermark config from `<html data-folio-watermark="...">`. */
export function readSiteWatermark(): ResolvedFolioWatermark | null {
  if (typeof document === "undefined") return null;
  const root = document.documentElement;
  if (root.dataset.folioPageWatermark === "0") return null;
  const raw = root.dataset.folioWatermark;
  if (!raw || raw === "false") return null;
  try {
    const parsed = JSON.parse(raw) as ResolvedFolioWatermark;
    if (parsed && typeof parsed === "object" && (parsed.title || parsed.description)) {
      return parsed;
    }
  } catch {
    // ignore malformed config
  }
  return null;
}

/**
 * Mounts a live SVG watermark overlay inside a MindMap stage element using the
 * unified `lib/watermark.ts` kernel, kept synced with viewport resize & theme mode.
 */
export function createLiveWatermarkOverlay(
  stage: HTMLElement,
  getMode: () => "light" | "dark",
  watermark: ResolvedFolioWatermark | null
): { update: () => void; dispose: () => void } {
  if (!watermark || !watermark.targets?.mindmapPreview) {
    return { update: () => {}, dispose: () => {} };
  }

  const wmSvg = document.createElementNS(SVG_NS, "svg");
  wmSvg.setAttribute("class", "folio-mm-watermark");
  wmSvg.setAttribute("aria-hidden", "true");
  stage.appendChild(wmSvg);

  const update = () => {
    const rect = stage.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width));
    const h = Math.max(180, Math.round(rect.height));
    if (w < 10 || h < 10) return;
    wmSvg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    appendSvgWatermark(wmSvg, { minX: 0, minY: 0, width: w, height: h }, watermark, getMode());
  };

  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver === "function") {
    ro = new ResizeObserver(() => update());
    ro.observe(stage);
  }
  update();

  return {
    update,
    dispose: () => {
      ro?.disconnect();
      wmSvg.remove();
    },
  };
}

export interface DirectionToggleMeta {
  next: MindMapStructure;
  icon: "swap-vertical" | "swap-horizontal";
  zhTitle: string;
  enTitle: string;
}

const DIRECTION_PAIR_MAP: Partial<Record<MindMapStructure, DirectionToggleMeta>> = {
  "timeline-h": {
    next: "timeline-v",
    icon: "swap-vertical",
    zhTitle: "切换为纵向时间轴",
    enTitle: "Switch to vertical timeline",
  },
  "timeline-v": {
    next: "timeline-h",
    icon: "swap-horizontal",
    zhTitle: "切换为横向时间轴",
    enTitle: "Switch to horizontal timeline",
  },
  "logic-right": {
    next: "logic-left",
    icon: "swap-horizontal",
    zhTitle: "切换为向左逻辑图",
    enTitle: "Switch to left logic chart",
  },
  "logic-left": {
    next: "logic-right",
    icon: "swap-horizontal",
    zhTitle: "切换为向右逻辑图",
    enTitle: "Switch to right logic chart",
  },
  "org-down": {
    next: "org-up",
    icon: "swap-vertical",
    zhTitle: "切换为向上组织结构图",
    enTitle: "Switch to upward org chart",
  },
  "org-up": {
    next: "org-down",
    icon: "swap-vertical",
    zhTitle: "切换为向下组织结构图",
    enTitle: "Switch to downward org chart",
  },
  "tree-right": {
    next: "tree-left",
    icon: "swap-horizontal",
    zhTitle: "切换为向左树形图",
    enTitle: "Switch to left tree",
  },
  "tree-left": {
    next: "tree-right",
    icon: "swap-horizontal",
    zhTitle: "切换为向右树形图",
    enTitle: "Switch to right tree",
  },
  "fishbone-left": {
    next: "fishbone-right",
    icon: "swap-horizontal",
    zhTitle: "切换为鱼头向右鱼骨图",
    enTitle: "Switch to right-headed fishbone",
  },
  "fishbone-right": {
    next: "fishbone-left",
    icon: "swap-horizontal",
    zhTitle: "切换为鱼头向左鱼骨图",
    enTitle: "Switch to left-headed fishbone",
  },
  "brace-right": {
    next: "brace-left",
    icon: "swap-horizontal",
    zhTitle: "切换为向左括号图",
    enTitle: "Switch to left brace map",
  },
  "brace-left": {
    next: "brace-right",
    icon: "swap-horizontal",
    zhTitle: "切换为向右括号图",
    enTitle: "Switch to right brace map",
  },
};

export function syncDirectionToggleButton(
  btn: HTMLButtonElement | null,
  structure: MindMapStructure
): void {
  if (!btn) return;
  const locale = detectMindMapLocale();
  const meta = DIRECTION_PAIR_MAP[structure];
  if (!meta) {
    btn.disabled = true;
    btn.title = mmText(
      "当前结构暂不支持方向切换",
      "Direction flip unavailable for this structure",
      locale
    );
    btn.setAttribute("aria-label", btn.title);
    btn.replaceChildren(createToolbarSvgIcon("swap-horizontal", 15));
    return;
  }
  btn.disabled = false;
  const title = locale === "zh" ? meta.zhTitle : meta.enTitle;
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.replaceChildren(createToolbarSvgIcon(meta.icon, 15));
}

export function getNextDirectionStructure(structure: MindMapStructure): MindMapStructure | null {
  return DIRECTION_PAIR_MAP[structure]?.next ?? null;
}

export interface ViewHierarchyMenuOptions {
  getCurrentLevel: () => string;
  getMaxDepth: () => number;
  isOutlinerOpen: () => boolean;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onSelectLevel: (level: string, persist?: boolean) => void;
  onToggleOutliner: () => void;
}

function positionFixedMenu(
  triggerBtn: HTMLElement,
  menuEl: HTMLElement,
  align: "start" | "end" = "start"
): void {
  const tRect = triggerBtn.getBoundingClientRect();
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;
  menuEl.style.left = "0px";
  menuEl.style.top = "0px";
  const mRect = menuEl.getBoundingClientRect();
  const preferredLeft = align === "end" ? tRect.right - mRect.width : tRect.left;
  const left = Math.max(8, Math.min(vw - mRect.width - 8, preferredLeft));
  const spaceBelow = vh - tRect.bottom - 10;
  const top =
    mRect.height > spaceBelow && tRect.top > spaceBelow
      ? Math.max(8, tRect.top - mRect.height - 6)
      : tRect.bottom + 6;
  menuEl.style.left = `${Math.round(left)}px`;
  menuEl.style.top = `${Math.round(top)}px`;
}

export function attachViewHierarchyMenu(
  triggerBtn: HTMLButtonElement,
  menuEl: HTMLElement,
  options: ViewHierarchyMenuOptions
): () => void {
  menuEl.dataset.folioPopover = "";

  const close = () => {
    clearPopoverPlaced(menuEl);
    menuEl.hidden = true;
    triggerBtn.setAttribute("aria-expanded", "false");
  };

  const unregister = registerPopover({
    root: triggerBtn,
    menu: menuEl,
    close,
  });

  const renderMenu = () => {
    const locale = detectMindMapLocale();
    const items: HTMLElement[] = [];
    const currentLevel = options.getCurrentLevel();
    const outlinerOpen = options.isOutlinerOpen();

    const addSection = (text: string) => {
      const sec = document.createElement("div");
      sec.className = "folio-mm-menu__section";
      sec.textContent = text;
      items.push(sec);
    };

    const addAction = (
      label: string,
      icon: FolioIconName,
      active: boolean,
      handler: () => void
    ) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = active ? "folio-mm-menu__item is-active" : "folio-mm-menu__item";
      btn.setAttribute("role", "menuitem");
      btn.appendChild(createToolbarSvgIcon(icon, 14));
      const sp = document.createElement("span");
      sp.textContent = label;
      btn.appendChild(sp);
      btn.addEventListener("click", () => {
        close();
        handler();
      });
      items.push(btn);
    };

    addSection(mmText("节点展开", "Expand & Collapse", locale));
    addAction(mmText("全部展开", "Expand all", locale), "answer-plus", currentLevel === "all", () =>
      options.onExpandAll()
    );
    addAction(
      mmText("全部收起", "Collapse all", locale),
      "answer-minus",
      currentLevel === "1",
      () => options.onCollapseAll()
    );

    addSection(mmText("展开到指定层级", "Expand to level", locale));
    const maxDepth = Math.max(1, options.getMaxDepth());
    const numericCur =
      currentLevel === "all"
        ? maxDepth
        : Math.max(1, Math.min(maxDepth, Number.parseInt(currentLevel, 10) || maxDepth));

    const sliderBox = document.createElement("div");
    sliderBox.className = "folio-mm-level-slider";

    const sliderHead = document.createElement("div");
    sliderHead.className = "folio-mm-level-slider__head";
    const sliderLabel = document.createElement("span");
    sliderLabel.textContent = mmText("层级滑块", "Depth", locale);
    const sliderVal = document.createElement("span");
    sliderVal.className = "folio-mm-level-slider__val";
    const formatLevelText = (val: number): string =>
      val >= maxDepth
        ? mmText(`全部 (${maxDepth} 级)`, `All (${maxDepth})`, locale)
        : mmText(`第 ${val} / ${maxDepth} 级`, `L${val} / ${maxDepth}`, locale);
    sliderVal.textContent = formatLevelText(numericCur);
    sliderHead.append(sliderLabel, sliderVal);

    const range = document.createElement("input");
    range.type = "range";
    range.className = "folio-mm-range";
    range.min = "1";
    range.max = String(maxDepth);
    range.step = "1";
    range.value = String(numericCur);
    range.setAttribute("aria-label", mmText("展开到指定层级", "Expand to level", locale));
    range.disabled = maxDepth <= 1;

    const applyRange = (persist: boolean) => {
      const val = Math.max(1, Math.min(maxDepth, Number.parseInt(range.value, 10) || 1));
      sliderVal.textContent = formatLevelText(val);
      options.onSelectLevel(val >= maxDepth ? "all" : String(val), persist);
    };
    range.addEventListener("input", () => applyRange(false));
    range.addEventListener("change", () => applyRange(true));

    sliderBox.append(sliderHead, range);
    items.push(sliderBox);

    const div = document.createElement("div");
    div.className = "folio-mm-menu__divider";
    items.push(div);

    addSection(mmText("视图面板", "Panels", locale));
    addAction(
      outlinerOpen
        ? mmText("收起大纲视图", "Hide outline", locale)
        : mmText("展开大纲视图", "Show outline", locale),
      "list",
      outlinerOpen,
      () => options.onToggleOutliner()
    );

    menuEl.replaceChildren(...items);
  };

  const onTriggerClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (!menuEl.hidden) {
      close();
      return;
    }
    notifyPopoverOpen(triggerBtn);
    clearPopoverPlaced(menuEl);
    renderMenu();
    menuEl.hidden = false;
    triggerBtn.setAttribute("aria-expanded", "true");
    positionFixedMenu(triggerBtn, menuEl, "start");
    markPopoverPlaced(menuEl);
  };

  const onGlobalPointer = (e: PointerEvent) => {
    if (menuEl.hidden) return;
    const t = e.target as Node | null;
    if (t && !menuEl.contains(t) && !triggerBtn.contains(t)) {
      close();
    }
  };

  const onGlobalKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !menuEl.hidden) close();
  };

  triggerBtn.addEventListener("click", onTriggerClick);
  document.addEventListener("pointerdown", onGlobalPointer);
  document.addEventListener("keydown", onGlobalKey);

  return () => {
    unregister();
    triggerBtn.removeEventListener("click", onTriggerClick);
    document.removeEventListener("pointerdown", onGlobalPointer);
    document.removeEventListener("keydown", onGlobalKey);
  };
}

let globalListenersAttached = false;
const activeEmbedDisposers = new Set<() => void>();

export function createToolbarSvgIcon(name: FolioIconName, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", iconHref(name));
  svg.appendChild(use);
  return svg;
}

export function readMindMapPermissions(): MindMapPermissions {
  if (typeof document === "undefined") {
    return {
      allowStructuredExport: true,
      allowImageExport: true,
      allowOpenEditor: true,
    };
  }
  const copyable = document.documentElement.dataset.copyable !== "0";
  const policyMeta =
    document.querySelector('meta[name="ai-content-policy"]')?.getAttribute("content") ?? "";
  const isRestricted = policyMeta.toLowerCase().includes("restricted");

  if (isRestricted) {
    return {
      allowStructuredExport: false,
      allowImageExport: false,
      allowOpenEditor: false,
    };
  }
  if (!copyable) {
    return {
      allowStructuredExport: false,
      allowImageExport: true,
      allowOpenEditor: false,
    };
  }
  return {
    allowStructuredExport: true,
    allowImageExport: true,
    allowOpenEditor: true,
  };
}

function findAncestorIds(root: MindMapNode, targetId: string, trail: string[]): boolean {
  if (root.id === targetId) return true;
  if (!root.children) return false;
  trail.push(root.id);
  for (const child of root.children) {
    if (findAncestorIds(child, targetId, trail)) return true;
  }
  trail.pop();
  return false;
}

export function revealNodeAndAncestors(
  doc: MindMapDocument,
  nodeId: string
): { doc: MindMapDocument; changed: boolean } {
  const next = cloneDoc(doc);
  let changed = false;

  const trail: string[] = [];
  let found = findAncestorIds(next.root, nodeId, trail);
  if (!found && next.floatingNodes) {
    for (const fn of next.floatingNodes) {
      trail.length = 0;
      if (findAncestorIds(fn, nodeId, trail)) {
        found = true;
        break;
      }
    }
  }
  if (!found) return { doc, changed: false };

  for (const ancId of trail) {
    const anc = findNode(next, ancId);
    if (anc && anc.expanded === false) {
      anc.expanded = true;
      changed = true;
    }
  }
  return { doc: changed ? next : doc, changed };
}

function dataUrlMapToXMindImages(
  dataUrlMap: Map<string, string>
): Map<string, { data: Uint8Array; ext: string }> {
  const out = new Map<string, { data: Uint8Array; ext: string }>();
  for (const [src, dataUrl] of dataUrlMap.entries()) {
    const match = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl);
    if (!match) continue;
    const ext = match[1].toLowerCase().replace("jpeg", "jpg").replace("svg+xml", "svg");
    const bin = atob(match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    out.set(src, { data: bytes, ext });
  }
  return out;
}

function toBlobPayload(raw: Blob | string | Uint8Array | ArrayBuffer, mimeType: string): Blob {
  if (raw instanceof Blob) return raw;
  if (raw instanceof Uint8Array) {
    return new Blob([raw.slice()], { type: mimeType });
  }
  if (raw instanceof ArrayBuffer) {
    return new Blob([raw], { type: mimeType });
  }
  return new Blob([raw], { type: mimeType });
}

function safeFilename(doc: MindMapDocument): string {
  const base = (doc.title || doc.root.topic || "mindmap")
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "mindmap";
}

export interface ExportDropdownOptions {
  permissions: MindMapPermissions;
  getDoc: () => MindMapDocument;
  getTheme: () => MindMapThemeTokens;
  getLayout: () => LayoutResult | null;
  getWatermark?: () => ResolvedFolioWatermark | null;
  onNotify?: (message: string) => void;
}

export function attachExportDropdown(
  triggerBtn: HTMLButtonElement,
  menuEl: HTMLElement,
  options: ExportDropdownOptions
): () => void {
  const { permissions } = options;
  if (!permissions.allowImageExport && !permissions.allowStructuredExport) {
    triggerBtn.hidden = true;
    menuEl.hidden = true;
    return () => {};
  }

  menuEl.dataset.folioPopover = "";

  const close = () => {
    clearPopoverPlaced(menuEl);
    menuEl.hidden = true;
    triggerBtn.setAttribute("aria-expanded", "false");
  };

  const unregister = registerPopover({
    root: triggerBtn,
    menu: menuEl,
    close,
  });

  const runExport = async (format: string) => {
    const locale = detectMindMapLocale();
    const doc = options.getDoc();
    const theme = options.getTheme();
    const baseName = safeFilename(doc);
    const wm = options.getWatermark?.() ?? readSiteWatermark();
    const exportWm = wm && wm.targets?.mindmapExport !== false ? wm : null;
    const htmlWm = wm && wm.targets?.mindmapHtml !== false ? wm : null;
    const labelFmt = format.toUpperCase();
    options.onNotify?.(mmText(`正在导出 ${labelFmt}…`, `Exporting ${labelFmt}…`, locale));

    try {
      const resolvedImages = await collectResolvedImages(doc, true);
      const layout = options.getLayout() ?? undefined;

      if (
        format === "svg" ||
        format === "png" ||
        format === "png-transparent" ||
        format === "jpg" ||
        format === "pdf" ||
        format === "pdf-vector" ||
        format === "html"
      ) {
        const imgMod = await import("./export/image.js");
        if (format === "svg") {
          const blob = await imgMod.exportMindMapSvg(doc, theme, layout, resolvedImages, {
            watermark: exportWm,
          });
          imgMod.triggerDownload(blob, `${baseName}.svg`);
        } else if (format === "png") {
          const blob = await imgMod.exportMindMapPng(doc, theme, layout, resolvedImages, {
            watermark: exportWm,
          });
          imgMod.triggerDownload(blob, `${baseName}.png`);
        } else if (format === "png-transparent") {
          const blob = await imgMod.exportMindMapPng(doc, theme, layout, resolvedImages, {
            watermark: exportWm,
            transparent: true,
          });
          imgMod.triggerDownload(blob, `${baseName}-transparent.png`);
        } else if (format === "jpg") {
          const blob = await imgMod.exportMindMapJpg(doc, theme, layout, resolvedImages, {
            watermark: exportWm,
          });
          imgMod.triggerDownload(blob, `${baseName}.jpg`);
        } else if (format === "pdf") {
          const blob = await imgMod.exportMindMapPdf(doc, theme, layout, resolvedImages, {
            watermark: exportWm,
          });
          imgMod.triggerDownload(blob, `${baseName}.pdf`);
        } else if (format === "pdf-vector") {
          await imgMod.printMindMapVectorPdf(doc, theme, layout, resolvedImages, {
            watermark: exportWm,
          });
        } else if (format === "html") {
          const blob = await imgMod.exportMindMapHtml(doc, theme, resolvedImages, {
            watermark: htmlWm,
          });
          imgMod.triggerDownload(blob, `${baseName}.html`);
        }
      } else {
        const [fmtMod, imgMod] = await Promise.all([
          import("./export/formats.js"),
          import("./export/image.js"),
        ]);
        if (format === "json") {
          imgMod.triggerDownload(
            toBlobPayload(fmtMod.exportToJson(doc), "application/json;charset=utf-8"),
            `${baseName}.json`
          );
        } else if (format === "md") {
          imgMod.triggerDownload(
            toBlobPayload(fmtMod.exportToMarkdown(doc), "text/markdown;charset=utf-8"),
            `${baseName}.md`
          );
        } else if (format === "xmind") {
          const xmindImages = dataUrlMapToXMindImages(resolvedImages);
          imgMod.triggerDownload(
            toBlobPayload(fmtMod.exportToXMind(doc, xmindImages), "application/vnd.xmind.workbook"),
            `${baseName}.xmind`
          );
        } else if (format === "freemind") {
          imgMod.triggerDownload(
            toBlobPayload(fmtMod.exportToFreeMind(doc), "application/xml;charset=utf-8"),
            `${baseName}.mm`
          );
        } else if (format === "freeplane") {
          imgMod.triggerDownload(
            toBlobPayload(fmtMod.exportToFreeplane(doc), "application/xml;charset=utf-8"),
            `${baseName}.mm`
          );
        } else if (format === "mmap") {
          imgMod.triggerDownload(
            toBlobPayload(fmtMod.exportToMindManager(doc), "application/octet-stream"),
            `${baseName}.mmap`
          );
        } else if (format === "opml") {
          imgMod.triggerDownload(
            toBlobPayload(fmtMod.exportToOpml(doc), "text/x-opml;charset=utf-8"),
            `${baseName}.opml`
          );
        } else if (format === "drawio") {
          const drawioLayout = layout ?? computeLayout(doc, theme, { forceExpandAll: false });
          imgMod.triggerDownload(
            toBlobPayload(
              fmtMod.exportToDrawio(doc, drawioLayout, theme),
              "application/xml;charset=utf-8"
            ),
            `${baseName}.drawio`
          );
        }
      }
      options.onNotify?.(mmText(`已导出 ${labelFmt}`, `Exported ${labelFmt}`, locale));
    } catch {
      options.onNotify?.(mmText(`导出 ${labelFmt} 失败`, `Failed to export ${labelFmt}`, locale));
    }
  };

  const buildItems = () => {
    const locale = detectMindMapLocale();
    const wm = options.getWatermark?.() ?? readSiteWatermark();
    const hasExportWm = Boolean(wm && wm.targets?.mindmapExport !== false);
    const items: HTMLElement[] = [];
    const addSection = (title: string) => {
      const el = document.createElement("div");
      el.className = "folio-mm-menu__section";
      el.textContent = title;
      items.push(el);
    };
    const addBtn = (format: string, label: string, icon: FolioIconName) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "folio-mm-menu__item";
      btn.setAttribute("role", "menuitem");
      btn.dataset.mmExport = format;
      btn.appendChild(createToolbarSvgIcon(icon, 14));
      const sp = document.createElement("span");
      sp.textContent = label;
      btn.appendChild(sp);
      btn.addEventListener("click", () => {
        close();
        void runExport(format);
      });
      items.push(btn);
    };

    if (permissions.allowImageExport) {
      addSection(
        hasExportWm
          ? mmText("图像 / 文档（含水印）", "Image / Document (Watermarked)", locale)
          : mmText("图像 / 文档", "Image / Document", locale)
      );
      addBtn("svg", mmText("导出 SVG 矢量图", "Export SVG", locale), "download");
      addBtn("png", mmText("导出 PNG 高清图", "Export PNG (2×)", locale), "mm-image");
      addBtn(
        "png-transparent",
        mmText("导出透明背景 PNG", "Export Transparent PNG", locale),
        "mm-image"
      );
      addBtn("jpg", mmText("导出 JPG 图片", "Export JPG", locale), "mm-image");
      addBtn("pdf", mmText("导出 PDF 文档", "Export PDF", locale), "paperclip");
      addBtn("pdf-vector", mmText("矢量打印为 PDF", "Print Vector PDF", locale), "printer");
      addBtn(
        "html",
        mmText("导出交互式 HTML (.html)", "Export Offline HTML (.html)", locale),
        "mm-external"
      );
    }

    if (permissions.allowImageExport && permissions.allowStructuredExport) {
      const div = document.createElement("div");
      div.className = "folio-mm-menu__divider";
      items.push(div);
    }

    if (permissions.allowStructuredExport) {
      addSection(mmText("结构化格式", "Structured Formats", locale));
      addBtn("json", mmText("导出 JSON (.json)", "Export JSON (.json)", locale), "download");
      addBtn("md", mmText("导出 Markdown (.md)", "Export Markdown (.md)", locale), "list");
      addBtn("xmind", mmText("导出 XMind (.xmind)", "Export XMind (.xmind)", locale), "sitemap");
      addBtn("freemind", mmText("导出 FreeMind (.mm)", "Export FreeMind (.mm)", locale), "sitemap");
      addBtn(
        "freeplane",
        mmText("导出 Freeplane (.mm)", "Export Freeplane (.mm)", locale),
        "sitemap"
      );
      addBtn(
        "mmap",
        mmText("导出 MindManager (.mmap)", "Export MindManager (.mmap)", locale),
        "sitemap"
      );
      addBtn("opml", mmText("导出 OPML (.opml)", "Export OPML (.opml)", locale), "list");
      addBtn(
        "drawio",
        mmText("导出 draw.io (.drawio)", "Export draw.io (.drawio)", locale),
        "columns"
      );
    }

    menuEl.replaceChildren(...items);
  };

  buildItems();

  const onTriggerClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (!menuEl.hidden) {
      close();
      return;
    }
    notifyPopoverOpen(triggerBtn);
    clearPopoverPlaced(menuEl);
    menuEl.hidden = false;
    triggerBtn.setAttribute("aria-expanded", "true");
    positionFixedMenu(triggerBtn, menuEl, "end");
    markPopoverPlaced(menuEl);
  };

  const onGlobalPointer = (e: PointerEvent) => {
    if (menuEl.hidden) return;
    const t = e.target as Node | null;
    if (t && !menuEl.contains(t) && !triggerBtn.contains(t)) {
      close();
    }
  };

  const onGlobalKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !menuEl.hidden) close();
  };

  triggerBtn.addEventListener("click", onTriggerClick);
  document.addEventListener("pointerdown", onGlobalPointer);
  document.addEventListener("keydown", onGlobalKey);

  return () => {
    unregister();
    triggerBtn.removeEventListener("click", onTriggerClick);
    document.removeEventListener("pointerdown", onGlobalPointer);
    document.removeEventListener("keydown", onGlobalKey);
  };
}

export class NotePopoverController {
  private readonly el: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly unregister: () => void;

  constructor() {
    const locale = detectMindMapLocale();
    this.el = document.createElement("div");
    this.el.className = "folio-mm-note-popover";
    this.el.dataset.folioPopover = "";
    this.el.hidden = true;

    const head = document.createElement("div");
    head.className = "folio-mm-note-popover__head";
    this.titleEl = document.createElement("span");
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "folio-mm-btn folio-mm-btn--sm folio-mm-btn--icon";
    closeBtn.setAttribute("aria-label", mmText("关闭备注", "Close note", locale));
    closeBtn.appendChild(createToolbarSvgIcon("close", 13));
    closeBtn.addEventListener("click", () => this.hide());
    head.append(this.titleEl, closeBtn);

    this.bodyEl = document.createElement("div");
    this.el.append(head, this.bodyEl);
    document.body.appendChild(this.el);

    this.unregister = registerPopover({
      root: this.el,
      menu: this.el,
      close: () => this.hide(),
    });
    document.addEventListener("pointerdown", this.onOutside);
  }

  private onOutside = (e: PointerEvent) => {
    if (this.el.hidden) return;
    if (e.target instanceof Node && !this.el.contains(e.target)) {
      this.hide();
    }
  };

  public show(topic: string, note: string, clientX: number, clientY: number): void {
    const locale = detectMindMapLocale();
    notifyPopoverOpen(this.el);
    clearPopoverPlaced(this.el);
    this.titleEl.textContent = topic || mmText("节点备注", "Note", locale);
    this.bodyEl.textContent = note;
    this.el.hidden = false;

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const rect = this.el.getBoundingClientRect();
    const left = Math.max(8, Math.min(vw - rect.width - 8, clientX + 8));
    const top = Math.max(8, Math.min(vh - rect.height - 8, clientY + 8));
    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
    markPopoverPlaced(this.el);
  }

  public hide(): void {
    clearPopoverPlaced(this.el);
    this.el.hidden = true;
  }

  public dispose(): void {
    this.unregister();
    document.removeEventListener("pointerdown", this.onOutside);
    this.el.remove();
  }
}

interface FullscreenHost extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}
interface FullscreenDoc extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

function makeToolbarButton(
  icon: FolioIconName,
  label: string,
  title: string,
  iconOnly = false
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = iconOnly ? "folio-mm-btn folio-mm-btn--icon" : "folio-mm-btn";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.appendChild(createToolbarSvgIcon(icon, 15));
  if (!iconOnly && label) {
    const sp = document.createElement("span");
    sp.className = "folio-mm-btn-text--mobile-hide";
    sp.textContent = label;
    btn.appendChild(sp);
  }
  return btn;
}

const fetchedDocCache = new Map<string, Promise<MindMapDocument>>();

async function loadMindMapFromUrl(url: string): Promise<MindMapDocument> {
  let pending = fetchedDocCache.get(url);
  if (!pending) {
    // `credentials: "omit"` matches `<link rel="preload" as="fetch" crossorigin="anonymous">`.
    pending = fetch(url, { credentials: "omit" })
      .then(async res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const parsed = await res.json();
        return normalizeDocument(parsed);
      })
      .catch(err => {
        fetchedDocCache.delete(url);
        throw err;
      });
    fetchedDocCache.set(url, pending);
  }
  return pending;
}

async function loadContainerDoc(container: HTMLElement): Promise<MindMapDocument | null> {
  const url = container.dataset.mmUrl?.trim();
  if (url) {
    return loadMindMapFromUrl(url);
  }
  return parseEmbeddedDoc(container);
}

function renderLoadError(container: HTMLElement, message: string): void {
  const locale = detectMindMapLocale();
  const box = document.createElement("div");
  box.className = "folio-mm-error not-content";
  box.setAttribute("role", "alert");
  const title = document.createElement("p");
  title.className = "folio-mm-error-title";
  title.textContent = mmText("思维导图加载失败", "Failed to load Mind Map", locale);
  const msg = document.createElement("p");
  msg.className = "folio-mm-error-msg";
  msg.textContent = message;
  box.append(title, msg);
  container.replaceChildren(box);
}

function parseEmbeddedDoc(container: HTMLElement): MindMapDocument | null {
  const scriptEl = container.querySelector<HTMLScriptElement>(
    "script[data-folio-mindmap-src], script[data-bu-mindmap-src]"
  );
  if (!scriptEl?.textContent) return null;
  try {
    const parsed = JSON.parse(scriptEl.textContent);
    return normalizeDocument(parsed);
  } catch {
    return null;
  }
}

function computeMapId(doc: MindMapDocument, index: number): string {
  if (doc.id) return doc.id;
  const path = typeof window !== "undefined" ? window.location.pathname : "mindmap";
  return `${path}#${index}`;
}

function resolveWorkbenchHref(): string {
  const root = document.documentElement;
  const explicit = root.dataset.folioMindmapPath?.trim();
  if (explicit) return explicit;
  const base = (root.dataset.folioBase || "/").replace(/\/?$/, "/");
  const isZh = detectMindMapLocale() === "zh";
  const pathHasZh =
    typeof window !== "undefined" &&
    new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}zh(/|$)`).test(
      window.location.pathname
    );
  return isZh && pathHasZh ? `${base}zh/mindmap/` : `${base}mindmap/`;
}

async function mountPrintEmbed(container: HTMLElement, doc: MindMapDocument): Promise<void> {
  const expanded = expandAllNodes(doc);
  // Always render on light paper for print preview & PDF output
  const theme = resolveThemeTokens(expanded.theme, container, {
    forceLight: true,
  });
  const resolvedImages = await collectResolvedImages(expanded, true);
  const layout = computeLayout(expanded, theme, { forceExpandAll: true });
  const { MATHML_BASE_CSS } = await import("./export/fonts-embed.js");
  const svgMarkup = buildStandaloneSvg(layout, theme, {
    padding: 20,
    background: true,
    showGrid: false,
    title: expanded.title || expanded.root.topic,
    resolvedImages,
    inlineIcons: true,
    extraCss: MATHML_BASE_CSS,
  });

  container.classList.add("folio-mm-embed--print");
  container.replaceChildren();

  const main = document.createElement("div");
  main.className = "folio-mm-main";
  const stage = document.createElement("div");
  stage.className = "folio-mm-stage";
  const canvas = document.createElement("div");
  canvas.className = "folio-mm-canvas";
  canvas.innerHTML = svgMarkup;

  const svg = canvas.querySelector<SVGSVGElement>("svg");
  if (svg) {
    const w = Number.parseFloat(svg.getAttribute("width") ?? "0");
    const h = Number.parseFloat(svg.getAttribute("height") ?? "0");
    svg.removeAttribute("width");
    svg.removeAttribute("height");
    svg.style.width = "100%";
    svg.style.height = "auto";
    svg.style.maxWidth = "100%";
    if (w > 0 && h > 0) {
      svg.style.aspectRatio = `${Math.round(w)} / ${Math.round(h)}`;
    }
  }

  stage.appendChild(canvas);
  main.appendChild(stage);
  container.appendChild(main);
}

async function mountInteractiveEmbed(
  container: HTMLElement,
  initialDoc: MindMapDocument,
  index: number
): Promise<void> {
  const locale = detectMindMapLocale();
  const mapId = computeMapId(initialDoc, index);
  const permissions = readMindMapPermissions();
  const isReadonlyAttr = container.dataset.mmReadonly === "true";
  const heightAttr = container.dataset.mmHeight?.trim() ?? "";
  const expandAttrRaw = container.dataset.mmExpand;
  const expandAttr = expandAttrRaw !== undefined ? Number.parseInt(expandAttrRaw, 10) : NaN;
  const watermark = readSiteWatermark();

  let currentDoc = cloneDoc(initialDoc);
  if (Number.isFinite(expandAttr) && expandAttr >= 0) {
    currentDoc = expandToLevel(currentDoc, expandAttr);
  }

  const prefs = loadViewerPrefs(mapId);
  if (prefs.structure) currentDoc.structure = prefs.structure;
  if (prefs.theme) currentDoc.theme = prefs.theme;
  if (typeof prefs.expandLevel === "number") {
    currentDoc =
      prefs.expandLevel < 0
        ? expandAllNodes(currentDoc)
        : expandToLevel(currentDoc, prefs.expandLevel);
  }

  let selectedIds: string[] = [currentDoc.root.id];
  let currentLayout: LayoutResult | null = null;
  let currentTheme: MindMapThemeTokens = resolveThemeTokens(currentDoc.theme, container);

  const localDisposers: Array<() => void> = [];

  container.replaceChildren();
  container.tabIndex = -1;

  const toolbar = document.createElement("div");
  toolbar.className = "folio-mm-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", mmText("思维导图工具栏", "Mind Map toolbar", locale));

  let currentExpandLevel =
    typeof prefs.expandLevel === "number"
      ? prefs.expandLevel < 0
        ? "all"
        : String(prefs.expandLevel)
      : Number.isFinite(expandAttr) && expandAttr >= 0
        ? String(expandAttr)
        : "all";

  const viewMenuBtn = makeToolbarButton(
    "sitemap",
    "",
    mmText("展开层级与大纲视图", "Expand levels & outline", locale),
    true
  );
  viewMenuBtn.setAttribute("aria-haspopup", "menu");
  viewMenuBtn.setAttribute("aria-expanded", "false");
  const viewMenu = document.createElement("div");
  viewMenu.className = "folio-mm-menu";
  viewMenu.setAttribute("role", "menu");
  viewMenu.hidden = true;

  const structureOpts = getLocalizedStructureOptions(locale);
  const themeOpts = getLocalizedThemeOptions(locale);

  const structureWrap = document.createElement("div");
  structureWrap.className =
    "folio-mm-select-wrap folio-mm-select-wrap--structure folio-mm-select-wrap--icon";
  const structureSelect = buildFolioSelectDom(
    structureOpts,
    currentDoc.structure,
    mmText("导图结构", "Structure", locale),
    "",
    "mm-structure"
  );
  structureWrap.appendChild(structureSelect);

  const dirToggleBtn = makeToolbarButton(
    "swap-horizontal",
    "",
    mmText("切换方向", "Flip direction", locale),
    true
  );
  syncDirectionToggleButton(dirToggleBtn, currentDoc.structure);

  const searchBtn = makeToolbarButton(
    "search",
    "",
    mmText("查找定位 (Ctrl+F)", "Find (Ctrl+F)", locale),
    true
  );
  searchBtn.setAttribute("aria-pressed", "false");

  const zoomOutBtn = makeToolbarButton("mm-zoom-out", "", mmText("缩小", "Zoom out", locale), true);
  const zoomLabel = document.createElement("span");
  zoomLabel.className = "folio-mm-zoom-label";
  zoomLabel.textContent = "100%";
  const zoomInBtn = makeToolbarButton("mm-zoom-in", "", mmText("放大", "Zoom in", locale), true);
  const fitBtn = makeToolbarButton("mm-fit", "", mmText("适应画布", "Fit view", locale), true);

  const themeWrap = document.createElement("div");
  themeWrap.className =
    "folio-mm-select-wrap folio-mm-select-wrap--theme folio-mm-select-wrap--icon";
  const themeSelect = buildFolioSelectDom(
    themeOpts,
    currentDoc.theme,
    mmText("导图主题", "Theme", locale),
    "",
    "palette"
  );
  themeWrap.appendChild(themeSelect);

  const fullscreenBtn = makeToolbarButton(
    "expand",
    "",
    mmText("全屏查看", "Fullscreen", locale),
    true
  );
  fullscreenBtn.setAttribute("aria-pressed", "false");

  const exportBtn = makeToolbarButton("download", "", mmText("导出导图", "Export", locale), true);
  exportBtn.setAttribute("aria-haspopup", "menu");
  exportBtn.setAttribute("aria-expanded", "false");
  const exportMenu = document.createElement("div");
  exportMenu.className = "folio-mm-menu";
  exportMenu.setAttribute("role", "menu");
  exportMenu.hidden = true;

  const openEditorBtn = makeToolbarButton(
    "mm-edit",
    "",
    mmText("在独立全屏编辑器中打开", "Open in workbench editor", locale),
    true
  );
  if (
    !permissions.allowOpenEditor ||
    isReadonlyAttr ||
    document.documentElement.dataset.folioMindmapWorkbench === "0"
  ) {
    openEditorBtn.hidden = true;
  }

  const spacer = document.createElement("div");
  spacer.className = "folio-mm-tb-spacer";

  toolbar.append(
    viewMenuBtn,
    structureWrap,
    dirToggleBtn,
    searchBtn,
    zoomOutBtn,
    zoomLabel,
    zoomInBtn,
    fitBtn,
    spacer,
    themeWrap,
    fullscreenBtn,
    exportBtn,
    openEditorBtn
  );

  const main = document.createElement("div");
  main.className = "folio-mm-main";
  if (heightAttr) {
    main.style.height = heightAttr;
  }

  const outlinerEl = document.createElement("aside");
  outlinerEl.className = "folio-mm-outliner";
  outlinerEl.hidden = true;

  const stage = document.createElement("div");
  stage.className = "folio-mm-stage";
  stage.tabIndex = 0;

  const canvas = document.createElement("div");
  canvas.className = "folio-mm-canvas";
  const svg = document.createElementNS(SVG_NS, "svg");
  canvas.appendChild(svg);
  stage.appendChild(canvas);

  const toastEl = document.createElement("div");
  toastEl.className = "folio-mm-toast";
  toastEl.hidden = true;
  let toastTimer = 0;
  const showToast = (msg: string) => {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 2200);
  };

  main.append(outlinerEl, stage, toastEl);
  container.append(toolbar, main, viewMenu, exportMenu);

  initFolioSelects(toolbar);
  setSelectValue(structureSelect, currentDoc.structure, false);
  setSelectValue(themeSelect, currentDoc.theme, false);

  const renderer = new MindMapSvgRenderer(svg, {
    showGrid: true,
    iconUrls: getMindMapIconUrls(),
    resolveImageUrl: src => resolveIdbImage(src),
  });

  // Embedded viewers start with `ctrl-zoom` so regular wheel scrolls the article smoothly
  const panZoom = createMindMapPanZoom(stage, svg, {
    wheelMode: "ctrl-zoom",
    onTransformChange: t => {
      zoomLabel.textContent = `${Math.round(t.scale * 100)}%`;
    },
  });
  localDisposers.push(() => panZoom.dispose());

  const liveWm = createLiveWatermarkOverlay(stage, () => currentTheme.mode, watermark);
  localDisposers.push(() => liveWm.dispose());

  let outliner: MindMapOutliner | null = null;
  const notePopover = new NotePopoverController();
  localDisposers.push(() => notePopover.dispose());
  const nestedZooms = new Map<string, number>();

  const renderAll = (fitAfter = false) => {
    currentTheme = resolveThemeTokens(currentDoc.theme, container);
    currentLayout = computeLayout(currentDoc, currentTheme, {
      forceExpandAll: false,
    });
    renderer.render(currentLayout, currentTheme, {
      selectedIds,
      nestedZooms,
    });
    liveWm.update();
    outliner?.render();
    if (fitAfter && currentLayout) {
      panZoom.fit(currentLayout.bounds, 32);
    }
  };

  const revealAndFocusNode = (nodeId: string) => {
    const res = revealNodeAndAncestors(currentDoc, nodeId);
    if (res.changed) {
      currentDoc = res.doc;
      selectedIds = [nodeId];
      renderAll(false);
    } else {
      selectedIds = [nodeId];
      renderer.updateSelection(selectedIds);
      outliner?.render();
    }
    const box = currentLayout?.nodeMap.get(nodeId);
    if (box) {
      panZoom.centerOn(box.x + box.width / 2, box.y + box.height / 2);
    }
    outliner?.focusNode(nodeId);
  };

  outliner = new MindMapOutliner({
    container: outlinerEl,
    editable: false,
    getDoc: () => currentDoc,
    getSelectedIds: () => selectedIds,
    onSelectNode: (id, reveal) => {
      if (reveal) revealAndFocusNode(id);
      else {
        selectedIds = [id];
        renderer.updateSelection(selectedIds);
      }
    },
    onCommitDoc: (nextDoc, nextSel) => {
      currentDoc = nextDoc;
      if (nextSel) selectedIds = nextSel;
      renderAll(false);
    },
  });
  localDisposers.push(() => outliner?.dispose());

  const searchPanel = new MindMapSearchPanel({
    host: stage,
    editable: false,
    getDoc: () => currentDoc,
    onRevealNode: revealAndFocusNode,
  });
  localDisposers.push(() => searchPanel.dispose());

  const contextMenu = new MindMapContextMenu({
    editable: false,
    copyable: permissions.allowStructuredExport,
    getDoc: () => currentDoc,
    onCommitDoc: (nextDoc, nextSel) => {
      currentDoc = nextDoc;
      if (nextSel) selectedIds = nextSel;
      renderAll(false);
    },
    onEditNode: () => {},
    onOpenInspector: () => {},
    onStartRelationFrom: () => {},
    onAddSummaryFor: () => {},
    onAddBoundaryFor: () => {},
    onViewNote: (nodeId, cx, cy) => {
      const n = findNode(currentDoc, nodeId);
      if (n?.note) notePopover.show(n.topic, n.note, cx, cy);
    },
    onNotify: showToast,
  });
  localDisposers.push(() => contextMenu.dispose());

  stage.addEventListener("click", e => {
    const target = e.target as Element | null;
    if (!target) return;

    const collapseEl = target.closest<Element>("[data-mm-collapse]");
    if (collapseEl) {
      const nodeId = collapseEl.getAttribute("data-mm-collapse");
      if (nodeId) {
        const node = findNode(currentDoc, nodeId);
        if (node) {
          currentDoc = setNodeExpanded(currentDoc, nodeId, node.expanded === false);
          renderAll(false);
        }
      }
      return;
    }

    const copyCodeEl = target.closest<Element>("[data-mm-copy-code]");
    if (copyCodeEl) {
      const nodeId = copyCodeEl.getAttribute("data-mm-copy-code");
      const node = nodeId ? findNode(currentDoc, nodeId) : null;
      if (node?.code?.code) {
        if (!permissions.allowStructuredExport) {
          showToast(mmText("当前文档已限制复制内容", "Copying is disabled on this page", locale));
          return;
        }
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(node.code.code).then(
            () => showToast(mmText("已复制代码块", "Code copied", locale)),
            () => showToast(mmText("复制失败", "Copy failed", locale))
          );
        }
      }
      return;
    }

    const nestedZoomEl = target.closest<Element>("[data-mm-nested-zoom]");
    if (nestedZoomEl) {
      const nodeId = nestedZoomEl.getAttribute("data-mm-nested-zoom");
      const act = nestedZoomEl.getAttribute("data-zoom-act");
      if (nodeId && act) {
        const cur = nestedZooms.get(nodeId) ?? 1;
        const nextZoom = Math.max(0.4, Math.min(3, act === "in" ? cur * 1.25 : cur / 1.25));
        nestedZooms.set(nodeId, nextZoom);
        renderAll(false);
      }
      return;
    }

    const nestedToggleEl = target.closest<Element>("[data-mm-nested-toggle]");
    if (nestedToggleEl) {
      const nodeId = nestedToggleEl.getAttribute("data-mm-nested-toggle");
      const node = nodeId ? findNode(currentDoc, nodeId) : null;
      if (node?.nestedMap) {
        node.nestedMap.expanded = !(node.nestedMap.expanded !== false);
        renderAll(false);
      }
      return;
    }

    const noteEl = target.closest<Element>("[data-mm-note]");
    if (noteEl) {
      const nodeId = noteEl.getAttribute("data-mm-note");
      const node = nodeId ? findNode(currentDoc, nodeId) : null;
      if (node?.note) {
        notePopover.show(node.topic, node.note, e.clientX, e.clientY);
      }
      return;
    }

    const linkEl = target.closest<Element>("[data-mm-link]");
    if (linkEl) {
      const safe = sanitizeHref(linkEl.getAttribute("data-href"));
      if (safe) {
        window.open(safe, "_blank", "noopener,noreferrer");
      }
      return;
    }

    const nodeEl = target.closest<Element>("[data-mm-node-id]");
    if (nodeEl) {
      const nodeId = nodeEl.getAttribute("data-mm-node-id");
      if (nodeId) {
        selectedIds = [nodeId];
        renderer.updateSelection(selectedIds);
        outliner?.render();
      }
    }
  });

  stage.addEventListener("contextmenu", e => {
    const target = e.target as Element | null;
    const nodeEl = target?.closest<Element>("[data-mm-node-id]");
    if (!nodeEl) return;
    const nodeId = nodeEl.getAttribute("data-mm-node-id");
    if (!nodeId) return;
    e.preventDefault();
    selectedIds = [nodeId];
    renderer.updateSelection(selectedIds);
    contextMenu.open(nodeId, e.clientX, e.clientY);
  });

  let touchTimer: number | null = null;
  let touchStart: { id: string; x: number; y: number } | null = null;
  stage.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse") return;
    const target = e.target as Element | null;
    const nodeEl = target?.closest<Element>("[data-mm-node-id]");
    const nodeId = nodeEl?.getAttribute("data-mm-node-id");
    if (!nodeId) return;
    touchStart = { id: nodeId, x: e.clientX, y: e.clientY };
    touchTimer = window.setTimeout(() => {
      if (!touchStart) return;
      contextMenu.open(touchStart.id, touchStart.x, touchStart.y);
      touchStart = null;
    }, 450);
  });
  stage.addEventListener("pointermove", e => {
    if (!touchStart || touchTimer === null) return;
    if (Math.hypot(e.clientX - touchStart.x, e.clientY - touchStart.y) > 8) {
      window.clearTimeout(touchTimer);
      touchTimer = null;
      touchStart = null;
    }
  });
  const cancelTouch = () => {
    if (touchTimer !== null) {
      window.clearTimeout(touchTimer);
      touchTimer = null;
    }
    touchStart = null;
  };
  stage.addEventListener("pointerup", cancelTouch);
  stage.addEventListener("pointercancel", cancelTouch);
  localDisposers.push(cancelTouch);

  localDisposers.push(
    attachViewHierarchyMenu(viewMenuBtn, viewMenu, {
      getCurrentLevel: () => currentExpandLevel,
      getMaxDepth: () => getDocMaxDepth(currentDoc),
      isOutlinerOpen: () => !outlinerEl.hidden,
      onExpandAll: () => {
        currentDoc = expandAllNodes(currentDoc);
        currentExpandLevel = "all";
        saveViewerPrefs(mapId, { expandLevel: -1 });
        renderAll(true);
      },
      onCollapseAll: () => {
        currentDoc = collapseAllNodes(currentDoc);
        currentExpandLevel = "1";
        saveViewerPrefs(mapId, { expandLevel: 1 });
        renderAll(true);
      },
      onSelectLevel: (val, persist = true) => {
        currentExpandLevel = val;
        if (val === "all") {
          currentDoc = expandAllNodes(currentDoc);
          if (persist) saveViewerPrefs(mapId, { expandLevel: -1 });
        } else {
          const lvl = Number.parseInt(val, 10);
          if (Number.isFinite(lvl)) {
            currentDoc = expandToLevel(currentDoc, lvl);
            if (persist) saveViewerPrefs(mapId, { expandLevel: lvl });
          }
        }
        renderAll(true);
      },
      onToggleOutliner: () => {
        const nextHidden = !outlinerEl.hidden;
        outlinerEl.hidden = nextHidden;
        viewMenuBtn.classList.toggle("is-active", !nextHidden);
      },
    })
  );

  structureSelect.addEventListener("change", () => {
    const next = getSelectValue(structureSelect) as MindMapStructure;
    currentDoc.structure = next;
    saveViewerPrefs(mapId, { structure: next });
    syncDirectionToggleButton(dirToggleBtn, next);
    renderAll(true);
  });

  dirToggleBtn.addEventListener("click", () => {
    const next = getNextDirectionStructure(currentDoc.structure);
    if (!next) return;
    currentDoc.structure = next;
    setSelectValue(structureSelect, next, false);
    saveViewerPrefs(mapId, { structure: next });
    syncDirectionToggleButton(dirToggleBtn, next);
    renderAll(true);
  });

  themeSelect.addEventListener("change", () => {
    const next = getSelectValue(themeSelect) as MindMapThemeId;
    currentDoc.theme = next;
    saveViewerPrefs(mapId, { theme: next });
    renderAll(false);
  });

  searchBtn.addEventListener("click", () => {
    searchPanel.toggle();
    searchBtn.setAttribute("aria-pressed", String(searchPanel.isOpen()));
  });

  zoomInBtn.addEventListener("click", () => panZoom.zoomIn());
  zoomOutBtn.addEventListener("click", () => panZoom.zoomOut());
  fitBtn.addEventListener("click", () => {
    if (currentLayout) panZoom.fit(currentLayout.bounds, 32);
  });

  const getFullscreenEl = () => {
    const doc = document as FullscreenDoc;
    return document.fullscreenElement || doc.webkitFullscreenElement || null;
  };
  const isFullscreenActive = () =>
    getFullscreenEl() === container || container.classList.contains("is-fullscreen-fallback");
  const syncFullscreen = () => {
    const active = isFullscreenActive();
    container.classList.toggle("is-fullscreen", active);
    fullscreenBtn.setAttribute("aria-pressed", String(active));
    // Switch wheel behavior to pan-zoom while fullscreen, ctrl-zoom while embedded
    panZoom.setWheelMode(active ? "pan-zoom" : "ctrl-zoom");
    if (currentLayout) {
      window.requestAnimationFrame(() => panZoom.fit(currentLayout!.bounds, 36));
    }
  };
  fullscreenBtn.addEventListener("click", async () => {
    if (isFullscreenActive()) {
      const doc = document as FullscreenDoc;
      if (getFullscreenEl() === container) {
        try {
          if (typeof document.exitFullscreen === "function") {
            await document.exitFullscreen();
          } else if (typeof doc.webkitExitFullscreen === "function") {
            await doc.webkitExitFullscreen();
          }
        } catch {
          // ignore
        }
      }
      container.classList.remove("is-fullscreen-fallback");
      syncFullscreen();
      return;
    }

    const host = container as FullscreenHost;
    if (typeof host.requestFullscreen === "function") {
      try {
        await host.requestFullscreen();
        syncFullscreen();
        return;
      } catch {
        // fallback below
      }
    } else if (typeof host.webkitRequestFullscreen === "function") {
      try {
        await host.webkitRequestFullscreen();
        syncFullscreen();
        return;
      } catch {
        // fallback below
      }
    }
    container.classList.add("is-fullscreen-fallback");
    syncFullscreen();
  });
  document.addEventListener("fullscreenchange", syncFullscreen);
  document.addEventListener("webkitfullscreenchange", syncFullscreen);
  localDisposers.push(() => {
    document.removeEventListener("fullscreenchange", syncFullscreen);
    document.removeEventListener("webkitfullscreenchange", syncFullscreen);
  });

  localDisposers.push(
    attachExportDropdown(exportBtn, exportMenu, {
      permissions,
      getDoc: () => currentDoc,
      getTheme: () => currentTheme,
      getLayout: () => currentLayout,
      getWatermark: () => watermark,
      onNotify: showToast,
    })
  );

  openEditorBtn.addEventListener("click", () => {
    const key = createEditorHandoff(currentDoc, window.location.href);
    const wbUrl = resolveWorkbenchHref();
    window.location.href = `${wbUrl}?session=${encodeURIComponent(key)}`;
  });

  const shortcutHandle = bindMindMapShortcuts(
    container,
    {
      editable: false,
      getLayout: () => currentLayout,
      getSelectedIds: () => selectedIds,
      onSelectNode: id => {
        selectedIds = [id];
        renderer.updateSelection(selectedIds);
        outliner?.render();
      },
      onToggleSearch: () => {
        searchPanel.toggle();
        searchBtn.setAttribute("aria-pressed", String(searchPanel.isOpen()));
      },
      onToggleExpandOrFit: () => {
        const id = selectedIds[0];
        const node = id ? findNode(currentDoc, id) : null;
        if (node && node.children && node.children.length > 0) {
          currentDoc = setNodeExpanded(currentDoc, node.id, node.expanded === false);
          renderAll(false);
        } else if (currentLayout) {
          panZoom.fit(currentLayout.bounds, 32);
        }
      },
      onEscape: () => {
        if (container.classList.contains("is-fullscreen-fallback")) {
          container.classList.remove("is-fullscreen-fallback");
          syncFullscreen();
        }
        notePopover.hide();
      },
    },
    container
  );
  localDisposers.push(() => shortcutHandle.destroy());

  localDisposers.push(
    observeSiteThemeChange(() => {
      if (currentDoc.theme === "auto" && container.isConnected) {
        renderAll(false);
      }
    })
  );

  if (typeof ResizeObserver === "function") {
    let wasZero = stage.clientWidth === 0 || stage.clientHeight === 0;
    const ro = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const nowZero = rect.width < 10 || rect.height < 10;
      if (wasZero && !nowZero && currentLayout) {
        panZoom.fit(currentLayout.bounds, 32);
      }
      wasZero = nowZero;
    });
    ro.observe(stage);
    localDisposers.push(() => ro.disconnect());
  }

  const disposeEmbed = () => {
    if (toastTimer) window.clearTimeout(toastTimer);
    for (const fn of localDisposers) {
      try {
        fn();
      } catch {
        // ignore cleanup error
      }
    }
    localDisposers.length = 0;
    activeEmbedDisposers.delete(disposeEmbed);
  };
  activeEmbedDisposers.add(disposeEmbed);

  renderAll(true);
}

export function disposeAllMindMaps(): void {
  for (const fn of Array.from(activeEmbedDisposers)) {
    fn();
  }
  activeEmbedDisposers.clear();
}

export async function initMindMaps(
  options: { root?: ParentNode; printMode?: boolean } = {}
): Promise<void> {
  if (typeof document === "undefined") return;

  if (!globalListenersAttached && !options.printMode) {
    globalListenersAttached = true;
    document.addEventListener("astro:before-swap", () => {
      disposeAllMindMaps();
    });
    const retryUnlock = (evt: Event) => {
      const detail = (evt as CustomEvent<{ scope?: ParentNode }>).detail;
      void initMindMaps({ root: detail?.scope ?? document });
    };
    document.addEventListener("folio:content-unlocked", retryUnlock);
    document.addEventListener("cpd:content-unlocked", retryUnlock);

    const retryHidden = () => {
      if (
        document.querySelector(
          "[data-folio-mindmap]:not([data-mm-mounted]), [data-bu-mindmap]:not([data-mm-mounted])"
        )
      ) {
        void initMindMaps({ root: document });
      }
    };
    document.addEventListener("folio:container-reveal", retryHidden);
    document.addEventListener("bu:container-reveal", retryHidden);
    document.addEventListener("toggle", retryHidden, {
      capture: true,
      passive: true,
    });
  }

  const scope = options.root ?? document;
  const containers = Array.from(
    scope.querySelectorAll<HTMLElement>("[data-folio-mindmap], [data-bu-mindmap]")
  );
  if (containers.length === 0) return;

  const targets: Array<{ container: HTMLElement; index: number }> = [];
  for (let i = 0; i < containers.length; i++) {
    const container = containers[i];
    if (container.dataset.mmMounted === "1") continue;
    if (!options.printMode && container.getClientRects().length === 0) continue;
    container.dataset.mmMounted = "1";
    targets.push({ container, index: i });
  }
  if (targets.length === 0) return;

  await Promise.all(
    targets.map(async ({ container, index }) => {
      try {
        const doc = await loadContainerDoc(container);
        if (!doc) {
          delete container.dataset.mmMounted;
          return;
        }
        if (options.printMode) {
          await mountPrintEmbed(container, doc);
        } else {
          await mountInteractiveEmbed(container, doc, index);
        }
      } catch (err) {
        delete container.dataset.mmMounted;
        renderLoadError(container, err instanceof Error ? err.message : String(err));
      }
    })
  );
}
