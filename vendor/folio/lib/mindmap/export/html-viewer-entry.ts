/**
 * Starlight Folio interactive offline HTML MindMap viewer runtime entry.
 *
 * Bundled into a self-contained IIFE (`html-viewer-runtime.ts`) via
 * `scripts/build-mindmap-html-runtime.mjs` for zero-network offline viewing.
 *
 * Uses the unified `lib/watermark.ts` renderer for BOTH the viewport overlay
 * and the in-viewer "Export SVG" action so exported offline HTML matches live
 * preview, SVG, PNG, JPG, and PDF watermarks and styles identically.
 */

import { appendSvgWatermark, type ResolvedFolioWatermark } from "../../watermark.js";
import { computeLayout } from "../layout/index.js";
import {
  cloneDoc,
  collapseAllNodes,
  expandAllNodes,
  expandToLevel,
  findNode,
  findNodeParent,
  getDocMaxDepth,
} from "../operations.js";
import { createMindMapPanZoom } from "../pan-zoom.js";
import { buildStandaloneSvg, MindMapSvgRenderer } from "../renderer.js";
import { sanitizeHref, sanitizeImageSrc } from "../sanitize.js";
import { THEMES } from "../themes.js";
import {
  STRUCTURE_OPTIONS,
  THEME_OPTIONS,
  type LayoutResult,
  type MindMapDocument,
  type MindMapNode,
  type MindMapStructure,
  type MindMapThemeId,
  type MindMapThemeTokens,
} from "../types.js";

interface ExportPayload {
  doc: MindMapDocument;
  theme: MindMapThemeTokens;
  resolvedImages?: Record<string, string>;
  watermark?: ResolvedFolioWatermark | null;
  extraCss?: string;
  lang?: "en" | "zh";
}

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS: Record<string, string> = {
  sitemap:
    '<rect x="9" y="3" width="6" height="4" rx="1"/><rect x="2" y="17" width="6" height="4" rx="1"/><rect x="9" y="17" width="6" height="4" rx="1"/><rect x="16" y="17" width="6" height="4" rx="1"/><path d="M12 7v5M5 17v-3a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3"/>',
  columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  palette:
    '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>',
  zoomIn: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35M8 11h6"/>',
  fit: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  download:
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  link: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>',
};

function makeSvgIcon(name: keyof typeof ICON_PATHS, size = 15): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = ICON_PATHS[name] ?? "";
  return svg;
}

function countAllNodes(doc: MindMapDocument): number {
  let count = 0;
  const walk = (n: MindMapNode): void => {
    count += 1;
    for (const c of n.children ?? []) walk(c);
  };
  walk(doc.root);
  for (const fn of doc.floatingNodes ?? []) walk(fn);
  return count;
}

function expandAncestors(doc: MindMapDocument, targetId: string): boolean {
  let changed = false;
  let info = findNodeParent(doc, targetId);
  while (info?.parent) {
    if (info.parent.expanded === false) {
      info.parent.expanded = true;
      changed = true;
    }
    info = findNodeParent(doc, info.parent.id);
  }
  return changed;
}

function collectVisibleNodeMatches(doc: MindMapDocument, rawQuery: string): MindMapNode[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const results: MindMapNode[] = [];
  const walk = (n: MindMapNode): void => {
    const topicMatch = n.topic.toLowerCase().includes(q);
    const noteMatch = (n.note ?? "").toLowerCase().includes(q);
    if (topicMatch || noteMatch) results.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(doc.root);
  for (const fn of doc.floatingNodes ?? []) walk(fn);
  return results;
}

function buildThemeMap(initialTheme: MindMapThemeTokens): Map<MindMapThemeId, MindMapThemeTokens> {
  const map = new Map<MindMapThemeId, MindMapThemeTokens>();
  for (const [id, tokens] of Object.entries(THEMES)) {
    map.set(id as MindMapThemeId, tokens);
  }
  if (initialTheme.id === "auto" || !map.has(initialTheme.id)) {
    map.set(initialTheme.id, initialTheme);
  }
  return map;
}

function initExportedMindMapViewer(): void {
  const dataEl = document.getElementById("folio-mm-export-payload");
  const rootEl = document.getElementById("folio-mm-html-root");
  if (!dataEl || !rootEl) return;

  const payload = JSON.parse(dataEl.textContent || "{}") as ExportPayload;
  const isZh = payload.lang === "zh";
  const tr = (zh: string, en: string): string => (isZh ? zh : en);

  let doc = cloneDoc(payload.doc);
  const initialTheme = payload.theme;
  const themeMap = buildThemeMap(initialTheme);
  let activeTheme: MindMapThemeTokens = themeMap.get(initialTheme.id) ?? initialTheme;
  const resolvedImages = new Map<string, string>(Object.entries(payload.resolvedImages ?? {}));
  const activeWatermark: ResolvedFolioWatermark | null =
    payload.watermark && payload.watermark.targets?.mindmapHtml !== false
      ? payload.watermark
      : null;

  const stage = rootEl.querySelector<HTMLElement>("[data-el='stage']");
  const svg = rootEl.querySelector<SVGSVGElement>("[data-el='svg']");
  const watermarkSvg = rootEl.querySelector<SVGSVGElement>("[data-el='watermark']");
  const outlineDrawer = rootEl.querySelector<HTMLElement>("[data-el='outline']");
  const outlineList = rootEl.querySelector<HTMLElement>("[data-el='outlineList']");
  const noteCard = rootEl.querySelector<HTMLElement>("[data-el='noteCard']");
  const noteTitle = rootEl.querySelector<HTMLElement>("[data-el='noteTitle']");
  const noteBody = rootEl.querySelector<HTMLElement>("[data-el='noteBody']");
  const noteLink = rootEl.querySelector<HTMLAnchorElement>("[data-el='noteLink']");
  const lightbox = rootEl.querySelector<HTMLElement>("[data-el='lightbox']");
  const lightboxImg = rootEl.querySelector<HTMLImageElement>("[data-el='lightboxImg']");
  const zoomText = rootEl.querySelector<HTMLElement>("[data-el='zoomText']");
  const nodeCountEl = rootEl.querySelector<HTMLElement>("[data-el='nodeCount']");
  const searchInput = rootEl.querySelector<HTMLInputElement>("[data-el='searchInput']");
  const searchCountEl = rootEl.querySelector<HTMLElement>("[data-el='searchCount']");
  const toastEl = rootEl.querySelector<HTMLElement>("[data-el='toast']");

  const viewMenuBtn = rootEl.querySelector<HTMLButtonElement>("[data-el='viewMenuBtn']");
  const viewMenu = rootEl.querySelector<HTMLElement>("[data-el='viewMenu']");
  const levelRange = rootEl.querySelector<HTMLInputElement>("[data-el='levelRange']");
  const levelValEl = rootEl.querySelector<HTMLElement>("[data-el='levelVal']");
  const structMenuBtn = rootEl.querySelector<HTMLButtonElement>("[data-el='structMenuBtn']");
  const structMenu = rootEl.querySelector<HTMLElement>("[data-el='structMenu']");
  const themeMenuBtn = rootEl.querySelector<HTMLButtonElement>("[data-el='themeMenuBtn']");
  const themeMenu = rootEl.querySelector<HTMLElement>("[data-el='themeMenu']");

  if (!stage || !svg) return;

  rootEl.querySelectorAll<HTMLElement>("[data-icon]").forEach(el => {
    const iconName = el.dataset.icon as keyof typeof ICON_PATHS;
    const size = Number.parseInt(el.dataset.iconSize ?? "15", 10) || 15;
    if (ICON_PATHS[iconName]) {
      el.replaceChildren(makeSvgIcon(iconName, size));
    }
  });

  if (nodeCountEl) {
    const n = countAllNodes(doc);
    nodeCountEl.textContent = isZh ? `${n} 节点` : `${n} nodes`;
  }

  let selectedId: string | null = doc.root.id;
  let currentLayout: LayoutResult | null = null;
  let searchMatches: MindMapNode[] = [];
  let searchIndex = -1;
  let toastTimer: number | null = null;
  const nestedZooms = new Map<string, number>();

  const renderStageWatermark = (): void => {
    if (!watermarkSvg) return;
    if (!activeWatermark) {
      watermarkSvg.replaceChildren();
      watermarkSvg.setAttribute("hidden", "");
      return;
    }
    watermarkSvg.removeAttribute("hidden");
    const rect = rootEl.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || window.innerWidth || 1280));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight || 720));
    watermarkSvg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    appendSvgWatermark(
      watermarkSvg,
      { minX: 0, minY: 0, width: w, height: h },
      activeWatermark,
      activeTheme.mode
    );
  };

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => renderStageWatermark());
    ro.observe(rootEl);
  } else {
    window.addEventListener("resize", renderStageWatermark);
  }

  const syncLevelSlider = (curLevel?: number): void => {
    if (!levelRange || !levelValEl) return;
    const maxD = getDocMaxDepth(doc);
    levelRange.min = "1";
    levelRange.max = String(maxD);
    levelRange.disabled = maxD <= 1;
    const v = curLevel !== undefined ? Math.max(1, Math.min(maxD, curLevel)) : maxD;
    levelRange.value = String(v);
    levelValEl.textContent =
      v >= maxD
        ? tr(`全部 (${maxD} 级)`, `All (${maxD})`)
        : tr(`第 ${v} / ${maxD} 级`, `L${v} / ${maxD}`);
  };
  syncLevelSlider();

  const notify = (msg: string): void => {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 1800);
  };

  const applyRootThemeVars = (theme: MindMapThemeTokens): void => {
    rootEl.dataset.mode = theme.mode;
    rootEl.style.setProperty("--mm-bg", theme.background);
    rootEl.style.setProperty("--mm-panel", theme.panelBackground);
    rootEl.style.setProperty("--mm-panel-fg", theme.panelColor);
    rootEl.style.setProperty("--mm-panel-border", theme.panelBorder);
    rootEl.style.setProperty("--mm-accent", theme.accentColor);
    renderStageWatermark();
  };

  const renderer = new MindMapSvgRenderer(svg, {
    showGrid: true,
    inlineIcons: true,
    resolvedImages,
  });

  const panZoom = createMindMapPanZoom(stage, svg, {
    wheelMode: "zoom",
    minZoom: 0.15,
    maxZoom: 3,
    onTransformChange: t => {
      if (zoomText) zoomText.textContent = `${Math.round(t.scale * 100)}%`;
    },
  });

  const showNoteForNode = (node: MindMapNode | null): void => {
    if (!noteCard || !noteTitle || !noteBody || !noteLink) return;
    if (!node || (!node.note && !node.hyperlink)) {
      noteCard.hidden = true;
      return;
    }
    noteTitle.textContent = node.topic;
    noteBody.textContent = node.note ?? tr("（无文本备注）", "(No text note)");
    const safeLink = sanitizeHref(node.hyperlink);
    if (safeLink) {
      noteLink.href = safeLink;
      noteLink.hidden = false;
    } else {
      noteLink.hidden = true;
    }
    noteCard.hidden = false;
  };

  const renderOutline = (): void => {
    if (!outlineList || !outlineDrawer || outlineDrawer.hidden) return;
    const frag = document.createDocumentFragment();
    const walk = (node: MindMapNode, depth: number, isFloating: boolean): void => {
      const row = document.createElement("div");
      row.className = "folio-mm-ol-row";
      if (node.id === selectedId) row.dataset.active = "1";
      row.style.paddingLeft = `${10 + depth * 14}px`;

      const hasKids = (node.children?.length ?? 0) > 0;
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "folio-mm-ol-toggle";
      toggleBtn.disabled = !hasKids;
      if (hasKids) {
        toggleBtn.appendChild(
          makeSvgIcon(node.expanded === false ? "chevronRight" : "chevronDown", 12)
        );
        toggleBtn.addEventListener("click", e => {
          e.stopPropagation();
          node.expanded = node.expanded === false;
          relayout(true);
        });
      }
      row.appendChild(toggleBtn);

      const labelBtn = document.createElement("button");
      labelBtn.type = "button";
      labelBtn.className = "folio-mm-ol-label";
      labelBtn.textContent = isFloating ? `${tr("[自由]", "[Float]")} ${node.topic}` : node.topic;
      labelBtn.addEventListener("click", () => {
        focusAndSelectNode(node.id);
      });
      row.appendChild(labelBtn);

      if (node.note) {
        const badge = document.createElement("span");
        badge.className = "folio-mm-ol-badge";
        badge.title = tr("含备注", "Has note");
        badge.appendChild(makeSvgIcon("note", 12));
        row.appendChild(badge);
      }

      frag.appendChild(row);
      if (hasKids && node.expanded !== false) {
        for (const c of node.children ?? []) {
          walk(c, depth + 1, isFloating);
        }
      }
    };

    walk(doc.root, 0, false);
    for (const fn of doc.floatingNodes ?? []) {
      walk(fn, 0, true);
    }
    outlineList.replaceChildren(frag);
  };

  const relayout = (keepRootStable = false): LayoutResult => {
    const prevRoot = currentLayout?.nodeMap.get(doc.root.id);
    const nextLayout = computeLayout(doc, activeTheme, {
      forceExpandAll: false,
    });
    currentLayout = nextLayout;

    if (keepRootStable && prevRoot) {
      const nextRoot = nextLayout.nodeMap.get(doc.root.id);
      if (nextRoot) {
        const dx = nextRoot.x + nextRoot.width / 2 - (prevRoot.x + prevRoot.width / 2);
        const dy = nextRoot.y + nextRoot.height / 2 - (prevRoot.y + prevRoot.height / 2);
        if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1) {
          const t = panZoom.getTransform();
          panZoom.setTransform({
            x: t.x - dx * t.scale,
            y: t.y - dy * t.scale,
          });
        }
      }
    }

    const highlightIds = new Set<string>();
    if (selectedId) highlightIds.add(selectedId);
    for (const m of searchMatches) highlightIds.add(m.id);

    renderer.render(nextLayout, activeTheme, {
      selectedIds: highlightIds,
      nestedZooms,
    });
    renderOutline();
    return nextLayout;
  };

  const focusAndSelectNode = (nodeId: string): void => {
    const didExpand = expandAncestors(doc, nodeId);
    selectedId = nodeId;
    relayout(didExpand);
    const box = currentLayout?.nodeMap.get(nodeId);
    if (box) {
      panZoom.centerOn(box.x + box.width / 2, box.y + box.height / 2);
    }
    showNoteForNode(findNode(doc, nodeId));
  };

  const closeMenus = (except?: HTMLElement | null): void => {
    for (const m of [viewMenu, structMenu, themeMenu]) {
      if (m && m !== except) m.hidden = true;
    }
    if (viewMenuBtn && except !== viewMenu) viewMenuBtn.setAttribute("aria-expanded", "false");
    if (structMenuBtn && except !== structMenu)
      structMenuBtn.setAttribute("aria-expanded", "false");
    if (themeMenuBtn && except !== themeMenu) themeMenuBtn.setAttribute("aria-expanded", "false");
  };

  const setupDropdown = (btn: HTMLButtonElement | null, menu: HTMLElement | null): void => {
    if (!btn || !menu) return;
    btn.addEventListener("click", e => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      closeMenus(willOpen ? menu : null);
      menu.hidden = !willOpen;
      btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });
  };

  setupDropdown(viewMenuBtn, viewMenu);
  setupDropdown(structMenuBtn, structMenu);
  setupDropdown(themeMenuBtn, themeMenu);

  document.addEventListener("click", e => {
    const target = e.target as Node | null;
    if (
      target &&
      (viewMenu?.contains(target) || structMenu?.contains(target) || themeMenu?.contains(target))
    ) {
      return;
    }
    closeMenus(null);
  });

  if (structMenu) {
    structMenu.replaceChildren(
      ...STRUCTURE_OPTIONS.map(opt => {
        const label = isZh ? opt.label : opt.enLabel;
        const b = document.createElement("button");
        b.type = "button";
        b.className = "folio-mm-menu-item";
        b.dataset.value = opt.value;
        b.textContent = label;
        b.addEventListener("click", () => {
          doc.structure = opt.value as MindMapStructure;
          closeMenus(null);
          relayout(false);
          if (currentLayout) panZoom.fit(currentLayout.bounds, 56);
          notify(tr(`结构已切换为 ${label}`, `Structure: ${label}`));
        });
        return b;
      })
    );
  }

  if (themeMenu) {
    const presetOpts = THEME_OPTIONS.filter(t => t.value !== "auto").map(t => ({
      value: t.value,
      label: isZh ? t.label : t.enLabel,
    }));
    const themeChoices =
      initialTheme.id === "auto"
        ? [
            {
              value: "auto" as const,
              label: tr(initialTheme.label, "Auto"),
            },
            ...presetOpts,
          ]
        : presetOpts;

    themeMenu.replaceChildren(
      ...themeChoices.map(opt => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "folio-mm-menu-item";
        b.dataset.value = opt.value;
        b.textContent = opt.label;
        b.addEventListener("click", () => {
          const picked = themeMap.get(opt.value) ?? initialTheme;
          activeTheme = picked;
          doc.theme = opt.value;
          applyRootThemeVars(activeTheme);
          closeMenus(null);
          relayout(false);
          notify(tr(`主题已切换为 ${opt.label}`, `Theme: ${opt.label}`));
        });
        return b;
      })
    );
  }

  viewMenu?.addEventListener("click", e => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    closeMenus(null);
    if (act === "toggle-outline" && outlineDrawer) {
      outlineDrawer.hidden = !outlineDrawer.hidden;
      renderOutline();
    } else if (act === "expand-all") {
      doc = expandAllNodes(doc);
      syncLevelSlider();
      relayout(true);
    } else if (act === "collapse-all") {
      doc = collapseAllNodes(doc);
      syncLevelSlider(1);
      relayout(true);
    }
  });

  levelRange?.addEventListener("input", () => {
    const maxD = getDocMaxDepth(doc);
    const lvl = Math.max(1, Math.min(maxD, Number.parseInt(levelRange.value, 10) || 1));
    if (levelValEl) {
      levelValEl.textContent =
        lvl >= maxD
          ? tr(`全部 (${maxD} 级)`, `All (${maxD})`)
          : tr(`第 ${lvl} / ${maxD} 级`, `L${lvl} / ${maxD}`);
    }
    doc = lvl >= maxD ? expandAllNodes(doc) : expandToLevel(doc, lvl);
    relayout(true);
  });

  rootEl.addEventListener("click", e => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-tool]");
    if (!btn) return;
    const tool = btn.dataset.tool;
    if (tool === "zoom-in") panZoom.zoomIn();
    else if (tool === "zoom-out") panZoom.zoomOut();
    else if (tool === "fit" && currentLayout) panZoom.fit(currentLayout.bounds, 56);
    else if (tool === "reset-zoom") {
      const box = currentLayout?.nodeMap.get(doc.root.id);
      if (box) panZoom.centerOn(box.x + box.width / 2, box.y + box.height / 2, 1);
    } else if (tool === "close-outline" && outlineDrawer) {
      outlineDrawer.hidden = true;
    } else if (tool === "close-note" && noteCard) {
      noteCard.hidden = true;
    } else if (tool === "close-lightbox" && lightbox) {
      lightbox.hidden = true;
    } else if (tool === "export-svg" && currentLayout) {
      const svgText = buildStandaloneSvg(currentLayout, activeTheme, {
        padding: 40,
        background: true,
        showGrid: false,
        title: doc.title ?? doc.root.topic,
        resolvedImages,
        inlineIcons: true,
        collapseAnchorMode: "collapsed-only",
        extraCss: payload.extraCss,
        watermark: activeWatermark,
      });
      const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${svgText}`], {
        type: "image/svg+xml;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(doc.title ?? doc.root.topic).replace(/[\\/:*?"<>|]/g, "_") || "mindmap"}.svg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(tr("已导出 SVG 矢量图", "Exported SVG"));
    }
  });

  svg.addEventListener("click", e => {
    const target = e.target as Element | null;
    if (!target) return;

    const collapseEl = target.closest<Element>("[data-mm-collapse]");
    if (collapseEl) {
      e.stopPropagation();
      const nid = collapseEl.getAttribute("data-mm-collapse");
      const node = nid ? findNode(doc, nid) : null;
      if (node) {
        node.expanded = node.expanded === false;
        selectedId = node.id;
        relayout(true);
      }
      return;
    }

    const copyCodeEl = target.closest<Element>("[data-mm-copy-code]");
    if (copyCodeEl) {
      e.stopPropagation();
      const nid = copyCodeEl.getAttribute("data-mm-copy-code");
      const node = nid ? findNode(doc, nid) : null;
      if (node?.code?.code && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(node.code.code).then(
          () => notify(tr("已复制代码块", "Code copied")),
          () => notify(tr("复制失败", "Copy failed"))
        );
      }
      return;
    }

    const nestedZoomEl = target.closest<Element>("[data-mm-nested-zoom]");
    if (nestedZoomEl) {
      e.stopPropagation();
      const nid = nestedZoomEl.getAttribute("data-mm-nested-zoom");
      const act = nestedZoomEl.getAttribute("data-zoom-act");
      if (nid && act) {
        const cur = nestedZooms.get(nid) ?? 1;
        nestedZooms.set(nid, Math.max(0.4, Math.min(3, act === "in" ? cur * 1.25 : cur / 1.25)));
        relayout(false);
      }
      return;
    }

    const nestedToggleEl = target.closest<Element>("[data-mm-nested-toggle]");
    if (nestedToggleEl) {
      e.stopPropagation();
      const nid = nestedToggleEl.getAttribute("data-mm-nested-toggle");
      const node = nid ? findNode(doc, nid) : null;
      if (node?.nestedMap) {
        node.nestedMap.expanded = !(node.nestedMap.expanded !== false);
        relayout(false);
      }
      return;
    }

    const linkEl = target.closest<Element>("[data-mm-link]");
    if (linkEl) {
      e.stopPropagation();
      const safe = sanitizeHref(linkEl.getAttribute("data-href"));
      if (safe) {
        window.open(safe, "_blank", "noopener,noreferrer");
      }
      return;
    }

    const noteEl = target.closest<Element>("[data-mm-note]");
    if (noteEl) {
      e.stopPropagation();
      const nid = noteEl.getAttribute("data-mm-note");
      if (nid) {
        selectedId = nid;
        relayout(false);
        showNoteForNode(findNode(doc, nid));
      }
      return;
    }

    const imgEl = target.closest<SVGImageElement>("image[data-mm-image-src]");
    if (imgEl && lightbox && lightboxImg) {
      e.stopPropagation();
      const href = sanitizeImageSrc(
        imgEl.getAttribute("href") ?? imgEl.getAttribute("data-mm-image-src")
      );
      if (href) {
        lightboxImg.src = href;
        lightbox.hidden = false;
      }
      return;
    }

    const nodeEl = target.closest<Element>("[data-mm-node-id]");
    if (nodeEl) {
      const nid = nodeEl.getAttribute("data-mm-node-id");
      if (nid) {
        selectedId = nid;
        relayout(false);
        const node = findNode(doc, nid);
        showNoteForNode(node?.note || node?.hyperlink ? node : null);
      }
    }
  });

  svg.addEventListener("dblclick", e => {
    const nodeEl = (e.target as Element | null)?.closest<Element>("[data-mm-node-id]");
    if (!nodeEl) return;
    const nid = nodeEl.getAttribute("data-mm-node-id");
    const node = nid ? findNode(doc, nid) : null;
    if (!node) return;
    if (node.children && node.children.length > 0 && node.id !== doc.root.id) {
      node.expanded = node.expanded === false;
      selectedId = node.id;
      relayout(true);
    } else if (node.note || node.hyperlink) {
      showNoteForNode(node);
    } else {
      const box = currentLayout?.nodeMap.get(node.id);
      if (box) panZoom.centerOn(box.x + box.width / 2, box.y + box.height / 2);
    }
  });

  const updateSearch = (jumpToFirst: boolean): void => {
    const query = searchInput?.value ?? "";
    searchMatches = collectVisibleNodeMatches(doc, query);
    searchIndex = searchMatches.length > 0 ? 0 : -1;
    if (searchCountEl) {
      searchCountEl.textContent = query.trim()
        ? searchMatches.length > 0
          ? `${searchIndex + 1}/${searchMatches.length}`
          : "0/0"
        : "";
    }
    if (jumpToFirst && searchMatches.length > 0) {
      focusAndSelectNode(searchMatches[0].id);
    } else {
      relayout(false);
    }
  };

  const stepSearch = (delta: 1 | -1): void => {
    if (searchMatches.length === 0) return;
    searchIndex = (searchIndex + delta + searchMatches.length) % searchMatches.length;
    if (searchCountEl) {
      searchCountEl.textContent = `${searchIndex + 1}/${searchMatches.length}`;
    }
    focusAndSelectNode(searchMatches[searchIndex].id);
  };

  searchInput?.addEventListener("input", () => updateSearch(false));
  searchInput?.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (searchIndex === -1) updateSearch(true);
      else stepSearch(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      if (searchInput) searchInput.value = "";
      updateSearch(false);
      searchInput?.blur();
    }
  });

  rootEl.querySelector("[data-act='search-prev']")?.addEventListener("click", () => {
    stepSearch(-1);
  });
  rootEl.querySelector("[data-act='search-next']")?.addEventListener("click", () => {
    stepSearch(1);
  });

  document.addEventListener("keydown", e => {
    const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
    const isTyping = activeTag === "INPUT" || activeTag === "TEXTAREA";

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      searchInput?.focus();
      searchInput?.select();
      return;
    }

    if (e.key === "Escape") {
      closeMenus(null);
      if (lightbox && !lightbox.hidden) {
        lightbox.hidden = true;
        return;
      }
      if (noteCard && !noteCard.hidden) {
        noteCard.hidden = true;
        return;
      }
      if (outlineDrawer && !outlineDrawer.hidden) {
        outlineDrawer.hidden = true;
        return;
      }
    }

    if (isTyping) return;

    if (e.key === "/") {
      e.preventDefault();
      searchInput?.focus();
      return;
    }
    if (e.key === "=" || e.key === "+") {
      panZoom.zoomIn();
      return;
    }
    if (e.key === "-") {
      panZoom.zoomOut();
      return;
    }
    if (e.key === "0" && currentLayout) {
      panZoom.fit(currentLayout.bounds, 56);
      return;
    }
    if (e.key.toLowerCase() === "o" && outlineDrawer) {
      outlineDrawer.hidden = !outlineDrawer.hidden;
      renderOutline();
      return;
    }

    if (!selectedId) return;
    const curNode = findNode(doc, selectedId);
    if (!curNode) return;

    if (e.key === " ") {
      if (curNode.children && curNode.children.length > 0 && curNode.id !== doc.root.id) {
        e.preventDefault();
        curNode.expanded = curNode.expanded === false;
        relayout(true);
      }
    } else if (e.key === "Enter") {
      const box = currentLayout?.nodeMap.get(curNode.id);
      if (box) panZoom.centerOn(box.x + box.width / 2, box.y + box.height / 2);
    } else if (e.key === "ArrowRight") {
      if (curNode.children && curNode.children.length > 0) {
        e.preventDefault();
        if (curNode.expanded === false) curNode.expanded = true;
        focusAndSelectNode(curNode.children[0].id);
      }
    } else if (e.key === "ArrowLeft") {
      const info = findNodeParent(doc, curNode.id);
      if (info?.parent) {
        e.preventDefault();
        focusAndSelectNode(info.parent.id);
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const info = findNodeParent(doc, curNode.id);
      const siblings = info?.parent?.children ?? [];
      const idx = siblings.findIndex(s => s.id === curNode.id);
      if (idx !== -1 && siblings.length > 1) {
        e.preventDefault();
        const nextIdx =
          e.key === "ArrowDown"
            ? (idx + 1) % siblings.length
            : (idx - 1 + siblings.length) % siblings.length;
        focusAndSelectNode(siblings[nextIdx].id);
      }
    }
  });

  applyRootThemeVars(activeTheme);
  const initialLayout = relayout(false);
  panZoom.fit(initialLayout.bounds, 56);
}

initExportedMindMapViewer();
