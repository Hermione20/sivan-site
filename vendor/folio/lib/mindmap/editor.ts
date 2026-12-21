import { getSelectValue, initFolioSelects, setSelectValue } from "../select-dropdown.js";
import { trackFolioPageview } from "../umami-stats.js";
import { MindMapInteractionController } from "./drag.js";
import { HistoryStack } from "./history.js";
import { detectMindMapLocale, getStructureLabel, getThemeLabel, mmText } from "./i18n.js";
import { resolveIdbImage } from "./idb-images.js";
import { computeLayout } from "./layout/index.js";
import {
  attachExportDropdown,
  attachViewHierarchyMenu,
  createLiveWatermarkOverlay,
  getMindMapIconUrls,
  getNextDirectionStructure,
  NotePopoverController,
  readSiteWatermark,
  revealNodeAndAncestors,
  syncDirectionToggleButton,
} from "./mount.js";
import {
  addBoundary,
  addChildNode,
  addRelation,
  addSiblingNode,
  addSummary,
  cloneDoc,
  collapseAllNodes,
  createUid,
  deleteNodes,
  expandAllNodes,
  expandToLevel,
  findNode,
  findNodeParent,
  getDocMaxDepth,
  normalizeDocument,
  setNodeExpanded,
  updateNode,
} from "./operations.js";
import { MindMapOutliner } from "./outliner.js";
import { FloatingNodeEditor, MindMapContextMenu, MindMapInspector } from "./panels.js";
import { createMindMapPanZoom } from "./pan-zoom.js";
import { MindMapSvgRenderer } from "./renderer.js";
import { sanitizeBackUrl, sanitizeHref } from "./sanitize.js";
import { MindMapSearchPanel } from "./search.js";
import { bindMindMapShortcuts } from "./shortcuts.js";
import {
  clearEditorDraft,
  consumeEditorHandoff,
  loadEditorDraft,
  saveEditorDraft,
} from "./storage.js";
import { observeSiteThemeChange, resolveThemeTokens } from "./themes.js";
import type {
  LayoutResult,
  MindMapDocument,
  MindMapStructure,
  MindMapThemeId,
  MindMapThemeTokens,
} from "./types.js";

function createDefaultWorkbenchDoc(): MindMapDocument {
  const locale = detectMindMapLocale();
  if (locale === "zh") {
    return {
      format: "folio-mindmap-v1",
      id: "workbench-default",
      title: "新思维导图",
      structure: "mindmap",
      theme: "auto",
      root: {
        id: "root",
        topic: "中心主题",
        expanded: true,
        icons: ["emoji:💡"],
        note: "双击节点可编辑文本，按 Tab 添加子节点，Enter 添加同级节点。",
        children: [
          {
            id: "b1",
            topic: "核心分支一",
            direction: "right",
            expanded: true,
            icons: ["priority:1"],
            children: [
              { id: "b1-1", topic: "支持 14 种布局结构" },
              { id: "b1-2", topic: "拖拽节点重组层级" },
            ],
          },
          {
            id: "b2",
            topic: "核心分支二",
            direction: "right",
            expanded: true,
            icons: ["progress:50"],
            children: [
              { id: "b2-1", topic: "大纲与导图双向联动" },
              { id: "b2-2", topic: "查找替换与多选框选" },
            ],
          },
          {
            id: "b3",
            topic: "导出与互通",
            direction: "left",
            expanded: true,
            icons: ["emoji:⚡"],
            children: [
              { id: "b3-1", topic: "SVG / PNG / JPG / PDF / 离线 HTML" },
              { id: "b3-2", topic: "JSON / MD / XMind / FreeMind / draw.io" },
            ],
          },
        ],
      },
    };
  }

  return {
    format: "folio-mindmap-v1",
    id: "workbench-default",
    title: "New Mind Map",
    structure: "mindmap",
    theme: "auto",
    root: {
      id: "root",
      topic: "Central Topic",
      expanded: true,
      icons: ["emoji:💡"],
      note: "Double-click any node to edit. Press Tab to add a child, Enter to add a sibling.",
      children: [
        {
          id: "b1",
          topic: "Layouts & Structure",
          direction: "right",
          expanded: true,
          icons: ["priority:1"],
          children: [
            { id: "b1-1", topic: "14 layout structures" },
            { id: "b1-2", topic: "Drag to reorganize hierarchy" },
          ],
        },
        {
          id: "b2",
          topic: "Interactive Editing",
          direction: "right",
          expanded: true,
          icons: ["progress:50"],
          children: [
            { id: "b2-1", topic: "Live bi-directional outliner" },
            { id: "b2-2", topic: "Find, replace & marquee select" },
          ],
        },
        {
          id: "b3",
          topic: "Export & Interop",
          direction: "left",
          expanded: true,
          icons: ["emoji:⚡"],
          children: [
            { id: "b3-1", topic: "SVG / PNG / JPG / PDF / Offline HTML" },
            { id: "b3-2", topic: "JSON / MD / XMind / FreeMind / draw.io" },
          ],
        },
      ],
    },
  };
}

let activeWorkbenchDispose: (() => void) | null = null;

export async function initMindMapWorkbench(): Promise<void> {
  if (typeof document === "undefined") return;
  const rootEl = document.querySelector<HTMLElement>("[data-mm-workbench]");
  if (!rootEl || rootEl.dataset.mmWbMounted === "1") return;
  rootEl.dataset.mmWbMounted = "1";

  activeWorkbenchDispose?.();
  activeWorkbenchDispose = null;

  const locale = detectMindMapLocale();
  const disposers: Array<() => void> = [];

  const $ = <T extends HTMLElement>(role: string): T | null =>
    rootEl.querySelector<T>(`[data-mm-wb="${role}"]`);

  const backBtn = $<HTMLButtonElement>("back");
  const titleEl = $<HTMLElement>("title");
  const importBtn = $<HTMLButtonElement>("import");
  const importInput = $<HTMLInputElement>("importInput");
  const resetBtn = $<HTMLButtonElement>("reset");
  const undoBtn = $<HTMLButtonElement>("undo");
  const redoBtn = $<HTMLButtonElement>("redo");
  const addChildBtn = $<HTMLButtonElement>("addChild");
  const addSiblingBtn = $<HTMLButtonElement>("addSibling");
  const addFloatingBtn = $<HTMLButtonElement>("addFloating");
  const addRelationBtn = $<HTMLButtonElement>("addRelation");
  const addSummaryBtn = $<HTMLButtonElement>("addSummary");
  const addBoundaryBtn = $<HTMLButtonElement>("addBoundary");
  const deleteBtn = $<HTMLButtonElement>("delete");
  const multiSelectBtn = $<HTMLButtonElement>("multiSelect");
  const viewMenuBtn = $<HTMLButtonElement>("viewMenuBtn");
  const viewMenu = $<HTMLElement>("viewMenu");
  const structureSelect = $<HTMLElement>("structure");
  const dirToggleBtn = $<HTMLButtonElement>("dirToggle");
  const themeSelect = $<HTMLElement>("theme");
  const searchBtn = $<HTMLButtonElement>("searchBtn");
  const inspectorBtn = $<HTMLButtonElement>("inspectorBtn");
  const zoomOutBtn = $<HTMLButtonElement>("zoomOut");
  const zoomLabel = $<HTMLElement>("zoomLabel");
  const zoomInBtn = $<HTMLButtonElement>("zoomIn");
  const fitBtn = $<HTMLButtonElement>("fit");
  const shortcutsBtn = $<HTMLButtonElement>("shortcuts");
  const exportBtn = $<HTMLButtonElement>("exportBtn");
  const exportMenu = $<HTMLElement>("exportMenu");

  const outlinerEl = $<HTMLElement>("outliner");
  const stageEl = $<HTMLElement>("stage");
  const svgEl = rootEl.querySelector<SVGSVGElement>('svg[data-mm-wb="svg"]');
  const inspectorEl = $<HTMLElement>("inspector");
  const toastEl = $<HTMLElement>("toast");

  if (!stageEl || !svgEl || !outlinerEl || !inspectorEl) return;

  initFolioSelects(rootEl);

  const params = new URLSearchParams(window.location.search);
  const sessionKey = params.get("session") ?? "";
  const handoff = sessionKey ? consumeEditorHandoff(sessionKey) : null;
  const backUrl = sanitizeBackUrl(handoff?.backUrl);
  const watermark = readSiteWatermark();

  let currentDoc: MindMapDocument = handoff?.doc
    ? normalizeDocument(handoff.doc)
    : (loadEditorDraft() ?? createDefaultWorkbenchDoc());

  let selectedIds: string[] = [currentDoc.root.id];
  let selectedRelationId: string | null = null;
  let selectedSummaryId: string | null = null;
  let selectedBoundaryId: string | null = null;
  let pendingRelationFrom: string | null = null;
  let currentExpandLevel = "all";
  let multiSelectMode = false;
  let spaceHeld = false;
  let pannedWithSpace = false;

  let currentLayout: LayoutResult | null = null;
  let currentTheme: MindMapThemeTokens = resolveThemeTokens(currentDoc.theme, rootEl);

  const history = new HistoryStack(currentDoc, 100);
  const workbenchBasePath = (rootEl.dataset.mmBasePath || "/mindmap").replace(/\/+$/, "");
  const siteTitle = rootEl.dataset.mmSiteTitle || "Starlight Folio";

  const trackWorkbenchView = () => {
    const query = `?structure=${encodeURIComponent(currentDoc.structure)}&theme=${encodeURIComponent(currentDoc.theme)}`;
    const nextUrl = `${window.location.pathname}${query}`;
    const fallbackTitle = mmText("思维导图工作台", "Mind Map Workbench", locale);
    const viewTitle = `${currentDoc.title || currentDoc.root.topic || fallbackTitle} | ${siteTitle}`;
    if (
      window.location.pathname === workbenchBasePath ||
      window.location.pathname.startsWith(`${workbenchBasePath}/`)
    ) {
      const next = `${nextUrl}${window.location.hash}`;
      const cur = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (next !== cur) window.history.replaceState(null, "", next);
    }
    trackFolioPageview(nextUrl, viewTitle);
  };

  let toastTimer = 0;
  const showToast = (msg: string) => {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 2400);
  };

  const syncHeaderControls = () => {
    if (titleEl) {
      titleEl.textContent =
        currentDoc.title ||
        currentDoc.root.topic ||
        mmText("思维导图工作台", "Mind Map Workbench", locale);
    }
    if (undoBtn) undoBtn.disabled = !history.canUndo();
    if (redoBtn) redoBtn.disabled = !history.canRedo();
    if (structureSelect) {
      setSelectValue(structureSelect, currentDoc.structure, false);
      const sTrig = structureSelect.querySelector<HTMLButtonElement>("[data-folio-select-trigger]");
      if (sTrig) {
        sTrig.title = `${mmText("导图结构：", "Structure: ", locale)}${getStructureLabel(currentDoc.structure, locale)}`;
      }
    }
    syncDirectionToggleButton(dirToggleBtn, currentDoc.structure);
    if (themeSelect) {
      setSelectValue(themeSelect, currentDoc.theme, false);
      const tTrig = themeSelect.querySelector<HTMLButtonElement>("[data-folio-select-trigger]");
      if (tTrig) {
        tTrig.title = `${mmText("导图主题：", "Theme: ", locale)}${getThemeLabel(currentDoc.theme, locale)}`;
      }
    }
  };

  const renderer = new MindMapSvgRenderer(svgEl, {
    showGrid: true,
    iconUrls: getMindMapIconUrls(),
    resolveImageUrl: src => resolveIdbImage(src),
  });

  let dragCtrl: MindMapInteractionController | null = null;

  const panZoom = createMindMapPanZoom(stageEl, svgEl, {
    wheelMode: "pan-zoom",
    canPanStart: e => {
      if (spaceHeld) {
        pannedWithSpace = true;
        return true;
      }
      return dragCtrl ? dragCtrl.shouldAllowPanStart(e) : true;
    },
    onTransformChange: t => {
      if (zoomLabel) zoomLabel.textContent = `${Math.round(t.scale * 100)}%`;
      dragCtrl?.syncRelationHandles();
    },
  });
  disposers.push(() => panZoom.dispose());

  const liveWm = createLiveWatermarkOverlay(stageEl, () => currentTheme.mode, watermark);
  disposers.push(() => liveWm.dispose());

  let outliner: MindMapOutliner | null = null;
  let inspector: MindMapInspector | null = null;
  const nestedZooms = new Map<string, number>();

  const renderAll = (fitAfter = false) => {
    currentTheme = resolveThemeTokens(currentDoc.theme, rootEl);
    currentLayout = computeLayout(currentDoc, currentTheme, {
      forceExpandAll: false,
    });
    renderer.render(currentLayout, currentTheme, {
      selectedIds,
      editingNodeId: floatingEditor.getEditingId(),
      nestedZooms,
    });
    liveWm.update();
    if (fitAfter && currentLayout) {
      panZoom.fit(currentLayout.bounds, 40);
    }
    dragCtrl?.syncRelationHandles();
    outliner?.render();
    inspector?.render();
    syncHeaderControls();
  };

  const commitDoc = (
    nextDoc: MindMapDocument,
    nextSelectedIds: string[] = selectedIds,
    fitAfter = false
  ) => {
    currentDoc = nextDoc;
    selectedIds = nextSelectedIds.length > 0 ? nextSelectedIds : [currentDoc.root.id];
    history.push(currentDoc, selectedIds);
    saveEditorDraft(currentDoc);
    renderAll(fitAfter);
  };

  const previewDoc = (nextDoc: MindMapDocument) => {
    currentDoc = nextDoc;
    renderAll(false);
  };

  const floatingEditor = new FloatingNodeEditor({
    stage: stageEl,
    svg: svgEl,
    panZoom,
    onCommit: (nodeId, nextTopic) => {
      const prev = findNode(currentDoc, nodeId);
      if (prev && prev.topic !== nextTopic) {
        commitDoc(updateNode(currentDoc, nodeId, { topic: nextTopic }), [nodeId]);
      } else {
        renderAll(false);
      }
    },
    onCancel: () => renderAll(false),
  });
  disposers.push(() => floatingEditor.dispose());

  const openEditorForNode = (nodeId: string) => {
    const node = findNode(currentDoc, nodeId);
    if (!node) return;
    selectedIds = [nodeId];
    renderAll(false);
    floatingEditor.open(nodeId, node.topic, currentLayout);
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
      inspector?.render();
    }
    const box = currentLayout?.nodeMap.get(nodeId);
    if (box) {
      panZoom.centerOn(box.x + box.width / 2, box.y + box.height / 2);
    }
    outliner?.focusNode(nodeId);
  };

  const openInspectorFor = (tab?: "style" | "icons" | "media" | "elements") => {
    inspectorEl.hidden = false;
    inspectorBtn?.setAttribute("aria-pressed", "true");
    if (tab) inspector?.switchTab(tab);
    else inspector?.render();
  };

  const addSummaryForNode = (nodeId: string) => {
    const sumLabel = mmText("概要", "Summary", locale);
    const info = findNodeParent(currentDoc, nodeId);
    if (info?.parent?.children && info.index >= 0) {
      const res = addSummary(currentDoc, {
        parentId: info.parent.id,
        start: info.index,
        end: info.index,
        label: sumLabel,
      });
      selectedSummaryId = res.summaryId;
      commitDoc(res.doc, [nodeId]);
      openInspectorFor("elements");
      return;
    }
    const node = findNode(currentDoc, nodeId);
    if (node?.children && node.children.length > 0) {
      const res = addSummary(currentDoc, {
        parentId: node.id,
        start: 0,
        end: node.children.length - 1,
        label: sumLabel,
      });
      selectedSummaryId = res.summaryId;
      commitDoc(res.doc, [nodeId]);
      openInspectorFor("elements");
    }
  };

  const addBoundaryForNode = (nodeId: string) => {
    if (nodeId === currentDoc.root.id) return;
    const res = addBoundary(currentDoc, {
      targetId: nodeId,
      label: mmText("外框", "Boundary", locale),
      style: { dash: true },
    });
    selectedBoundaryId = res.boundaryId;
    commitDoc(res.doc, [nodeId]);
    openInspectorFor("elements");
  };

  const notePopover = new NotePopoverController();
  disposers.push(() => notePopover.dispose());

  const contextMenu = new MindMapContextMenu({
    editable: true,
    copyable: true,
    getDoc: () => currentDoc,
    onCommitDoc: (doc, sel) => commitDoc(doc, sel),
    onEditNode: openEditorForNode,
    onOpenInspector: nodeId => {
      selectedIds = [nodeId];
      renderer.updateSelection(selectedIds);
      openInspectorFor("style");
    },
    onStartRelationFrom: nodeId => {
      pendingRelationFrom = nodeId;
      addRelationBtn?.setAttribute("aria-pressed", "true");
      showToast(
        mmText(
          "请点击目标节点以建立关联线（Esc 取消）",
          "Click a target node to link (Esc to cancel)",
          locale
        )
      );
    },
    onAddSummaryFor: addSummaryForNode,
    onAddBoundaryFor: addBoundaryForNode,
    onViewNote: (nodeId, cx, cy) => {
      const n = findNode(currentDoc, nodeId);
      if (n?.note) notePopover.show(n.topic, n.note, cx, cy);
    },
    onNotify: showToast,
  });
  disposers.push(() => contextMenu.dispose());

  dragCtrl = new MindMapInteractionController({
    stage: stageEl,
    svg: svgEl,
    editable: true,
    panZoom,
    getDoc: () => currentDoc,
    getLayout: () => currentLayout,
    getSelectedIds: () => selectedIds,
    getSelectedRelationId: () => selectedRelationId,
    isMultiSelectMode: () => multiSelectMode,
    isSpaceHeld: () => spaceHeld,
    onSelectNodes: ids => {
      selectedIds = ids;
      renderer.updateSelection(selectedIds);
      outliner?.render();
      inspector?.render();
    },
    onPreviewDoc: previewDoc,
    onCommitDoc: (doc, sel) => commitDoc(doc, sel),
    onMobileLongPressMenu: (nodeId, cx, cy) => {
      selectedIds = [nodeId];
      renderer.updateSelection(selectedIds);
      contextMenu.open(nodeId, cx, cy);
    },
  });
  disposers.push(() => dragCtrl?.dispose());

  outliner = new MindMapOutliner({
    container: outlinerEl,
    editable: true,
    getDoc: () => currentDoc,
    getSelectedIds: () => selectedIds,
    onSelectNode: (id, reveal) => {
      if (reveal) revealAndFocusNode(id);
      else {
        selectedIds = [id];
        renderer.updateSelection(selectedIds);
        inspector?.render();
      }
    },
    onCommitDoc: (doc, sel) => commitDoc(doc, sel),
    onStartCanvasEdit: openEditorForNode,
  });
  disposers.push(() => outliner?.dispose());

  inspector = new MindMapInspector({
    container: inspectorEl,
    getDoc: () => currentDoc,
    getSelectedIds: () => selectedIds,
    getSelectedRelationId: () => selectedRelationId,
    getSelectedSummaryId: () => selectedSummaryId,
    getSelectedBoundaryId: () => selectedBoundaryId,
    onCommitDoc: (doc, sel) => commitDoc(doc, sel),
    onClose: () => {
      inspectorEl.hidden = true;
      inspectorBtn?.setAttribute("aria-pressed", "false");
    },
    onNotify: showToast,
  });

  const searchPanel = new MindMapSearchPanel({
    host: stageEl,
    editable: true,
    getDoc: () => currentDoc,
    onRevealNode: revealAndFocusNode,
    onCommitDoc: (doc, sel) => commitDoc(doc, sel),
  });
  disposers.push(() => searchPanel.dispose());

  stageEl.addEventListener("click", e => {
    const target = e.target as Element | null;
    if (!target) return;

    const copyCodeEl = target.closest<Element>("[data-mm-copy-code]");
    if (copyCodeEl) {
      const nodeId = copyCodeEl.getAttribute("data-mm-copy-code");
      const node = nodeId ? findNode(currentDoc, nodeId) : null;
      if (node?.code?.code && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(node.code.code).then(
          () => showToast(mmText("已复制代码块", "Code copied", locale)),
          () => showToast(mmText("复制失败", "Copy failed", locale))
        );
      }
      return;
    }

    const nestedZoomEl = target.closest<Element>("[data-mm-nested-zoom]");
    if (nestedZoomEl) {
      const nodeId = nestedZoomEl.getAttribute("data-mm-nested-zoom");
      const act = nestedZoomEl.getAttribute("data-zoom-act");
      if (nodeId && act) {
        const cur = nestedZooms.get(nodeId) ?? 1;
        nestedZooms.set(nodeId, Math.max(0.4, Math.min(3, act === "in" ? cur * 1.25 : cur / 1.25)));
        renderAll(false);
      }
      return;
    }

    const nestedToggleEl = target.closest<Element>("[data-mm-nested-toggle]");
    if (nestedToggleEl) {
      const nodeId = nestedToggleEl.getAttribute("data-mm-nested-toggle");
      const node = nodeId ? findNode(currentDoc, nodeId) : null;
      if (node?.nestedMap && nodeId) {
        const next = cloneDoc(currentDoc);
        const targetNode = findNode(next, nodeId);
        if (targetNode?.nestedMap) {
          targetNode.nestedMap.expanded = !(targetNode.nestedMap.expanded !== false);
          commitDoc(next, [nodeId], false);
        }
      }
      return;
    }

    const collapseEl = target.closest<Element>("[data-mm-collapse]");
    if (collapseEl) {
      const nodeId = collapseEl.getAttribute("data-mm-collapse");
      if (nodeId) {
        const node = findNode(currentDoc, nodeId);
        if (node) {
          commitDoc(setNodeExpanded(currentDoc, nodeId, node.expanded === false), [nodeId]);
        }
      }
      return;
    }

    const linkEl = target.closest<Element>("[data-mm-link]");
    if (linkEl) {
      const safe = sanitizeHref(linkEl.getAttribute("data-href"));
      if (safe) window.open(safe, "_blank", "noopener,noreferrer");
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

    const relEl = target.closest<Element>("[data-mm-relation]");
    if (relEl) {
      selectedRelationId = relEl.getAttribute("data-mm-relation");
      selectedSummaryId = null;
      selectedBoundaryId = null;
      dragCtrl?.syncRelationHandles();
      openInspectorFor("elements");
      return;
    }

    const sumEl = target.closest<Element>("[data-mm-summary]");
    if (sumEl) {
      selectedSummaryId = sumEl.getAttribute("data-mm-summary");
      selectedRelationId = null;
      selectedBoundaryId = null;
      dragCtrl?.syncRelationHandles();
      openInspectorFor("elements");
      return;
    }

    const bndEl = target.closest<Element>("[data-mm-boundary]");
    if (bndEl) {
      selectedBoundaryId = bndEl.getAttribute("data-mm-boundary");
      selectedRelationId = null;
      selectedSummaryId = null;
      dragCtrl?.syncRelationHandles();
      openInspectorFor("elements");
      return;
    }

    const nodeEl = target.closest<Element>("[data-mm-node-id]");
    if (nodeEl) {
      const nodeId = nodeEl.getAttribute("data-mm-node-id");
      if (!nodeId) return;

      if (pendingRelationFrom) {
        const fromId = pendingRelationFrom;
        pendingRelationFrom = null;
        addRelationBtn?.setAttribute("aria-pressed", "false");
        if (fromId !== nodeId) {
          const res = addRelation(currentDoc, {
            from: fromId,
            to: nodeId,
            label: mmText("关联", "Link", locale),
          });
          selectedRelationId = res.relationId;
          commitDoc(res.doc, [nodeId]);
          openInspectorFor("elements");
        }
        return;
      }

      selectedRelationId = null;
      selectedSummaryId = null;
      selectedBoundaryId = null;
      if ((e.ctrlKey || e.metaKey || e.shiftKey) && !selectedIds.includes(nodeId)) {
        selectedIds = [...selectedIds, nodeId];
      } else {
        selectedIds = [nodeId];
      }
      renderer.updateSelection(selectedIds);
      dragCtrl?.syncRelationHandles();
      outliner?.render();
      inspector?.render();
    }
  });

  stageEl.addEventListener("dblclick", e => {
    const target = e.target as Element | null;
    const nodeEl = target?.closest<Element>("[data-mm-node-id]");
    const nodeId = nodeEl?.getAttribute("data-mm-node-id");
    if (nodeId) {
      openEditorForNode(nodeId);
    }
  });

  stageEl.addEventListener("contextmenu", e => {
    const target = e.target as Element | null;
    const nodeEl = target?.closest<Element>("[data-mm-node-id]");
    const nodeId = nodeEl?.getAttribute("data-mm-node-id");
    if (!nodeId) return;
    e.preventDefault();
    selectedIds = [nodeId];
    renderer.updateSelection(selectedIds);
    contextMenu.open(nodeId, e.clientX, e.clientY);
  });

  const onWindowKeyDown = (e: KeyboardEvent) => {
    if (
      e.code === "Space" &&
      (document.activeElement === stageEl || document.activeElement === rootEl)
    ) {
      if (!spaceHeld) {
        spaceHeld = true;
        pannedWithSpace = false;
        stageEl.style.cursor = "grab";
      }
    }
  };
  const onWindowKeyUp = (e: KeyboardEvent) => {
    if (e.code === "Space" && spaceHeld) {
      const didPan = pannedWithSpace;
      spaceHeld = false;
      pannedWithSpace = false;
      stageEl.style.cursor = "";
      if (!didPan) {
        const id = selectedIds[0];
        const node = id ? findNode(currentDoc, id) : null;
        if (node && node.children && node.children.length > 0) {
          commitDoc(setNodeExpanded(currentDoc, node.id, node.expanded === false), [node.id]);
        } else if (currentLayout) {
          panZoom.fit(currentLayout.bounds, 40);
        }
      }
    }
  };
  window.addEventListener("keydown", onWindowKeyDown);
  window.addEventListener("keyup", onWindowKeyUp);
  disposers.push(() => {
    window.removeEventListener("keydown", onWindowKeyDown);
    window.removeEventListener("keyup", onWindowKeyUp);
  });

  backBtn?.addEventListener("click", () => {
    if (backUrl) {
      window.location.href = backUrl;
    } else if (window.history.length > 1) {
      window.history.back();
    } else {
      const base = (document.documentElement.dataset.folioBase || "/").replace(/\/?$/, "/");
      window.location.href = base;
    }
  });

  importBtn?.addEventListener("click", () => importInput?.click());
  importInput?.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const lower = file.name.toLowerCase();
      const isBinary = lower.endsWith(".xmind") || lower.endsWith(".mmap");
      const data = isBinary ? new Uint8Array(await file.arrayBuffer()) : await file.text();
      const { importMindMapFile } = await import("./import/parsers.js");
      const imported = importMindMapFile(file.name, data);
      const normalized = normalizeDocument(imported);
      currentDoc = normalized;
      selectedIds = [normalized.root.id];
      selectedRelationId = null;
      selectedSummaryId = null;
      selectedBoundaryId = null;
      history.reset(normalized, selectedIds);
      saveEditorDraft(normalized);
      renderAll(true);
      trackWorkbenchView();
      showToast(mmText(`已导入：${file.name}`, `Imported: ${file.name}`, locale));
    } catch {
      showToast(
        mmText("导入失败：请检查文件格式", "Import failed: unsupported or invalid file", locale)
      );
    } finally {
      importInput.value = "";
    }
  });

  resetBtn?.addEventListener("click", () => {
    const fresh = createDefaultWorkbenchDoc();
    clearEditorDraft();
    currentDoc = fresh;
    selectedIds = [fresh.root.id];
    selectedRelationId = null;
    selectedSummaryId = null;
    selectedBoundaryId = null;
    history.reset(fresh, selectedIds);
    saveEditorDraft(fresh);
    renderAll(true);
    trackWorkbenchView();
    showToast(mmText("已重置为新思维导图", "Reset to a new Mind Map", locale));
  });

  const doUndo = () => {
    const entry = history.undo();
    if (!entry) return;
    currentDoc = entry.doc;
    selectedIds = entry.selectedIds.length > 0 ? entry.selectedIds : [currentDoc.root.id];
    saveEditorDraft(currentDoc);
    renderAll(false);
  };

  const doRedo = () => {
    const entry = history.redo();
    if (!entry) return;
    currentDoc = entry.doc;
    selectedIds = entry.selectedIds.length > 0 ? entry.selectedIds : [currentDoc.root.id];
    saveEditorDraft(currentDoc);
    renderAll(false);
  };

  undoBtn?.addEventListener("click", doUndo);
  redoBtn?.addEventListener("click", doRedo);

  const newTopicLabel = mmText("新主题", "New Topic", locale);

  const doAddChild = () => {
    const targetId = selectedIds[0] ?? currentDoc.root.id;
    const res = addChildNode(currentDoc, targetId, { topic: newTopicLabel });
    commitDoc(res.doc, [res.nodeId]);
    openEditorForNode(res.nodeId);
  };

  const doAddSibling = () => {
    const targetId = selectedIds[0] ?? currentDoc.root.id;
    const res = addSiblingNode(currentDoc, targetId, { topic: newTopicLabel }, "after");
    commitDoc(res.doc, [res.nodeId]);
    openEditorForNode(res.nodeId);
  };

  const doDelete = () => {
    const deletable = selectedIds.filter(id => id !== currentDoc.root.id);
    if (deletable.length === 0) return;
    const info = findNodeParent(currentDoc, deletable[0]);
    const fallback = info?.parent?.id ?? currentDoc.root.id;
    commitDoc(deleteNodes(currentDoc, deletable), [fallback]);
  };

  addChildBtn?.addEventListener("click", doAddChild);
  addSiblingBtn?.addEventListener("click", doAddSibling);
  addFloatingBtn?.addEventListener("click", () => {
    const next = cloneDoc(currentDoc);
    if (!next.floatingNodes) next.floatingNodes = [];
    const id = createUid("fl");
    const offset = next.floatingNodes.length * 42;
    next.floatingNodes.push({
      id,
      topic: mmText("自由节点", "Floating Node", locale),
      x: 240 + offset,
      y: -140 + offset,
      expanded: true,
    });
    commitDoc(next, [id]);
    openEditorForNode(id);
  });

  addRelationBtn?.addEventListener("click", () => {
    if (pendingRelationFrom) {
      pendingRelationFrom = null;
      addRelationBtn.setAttribute("aria-pressed", "false");
      return;
    }
    const fromId = selectedIds[0] ?? currentDoc.root.id;
    pendingRelationFrom = fromId;
    addRelationBtn.setAttribute("aria-pressed", "true");
    showToast(
      mmText(
        "请点击目标节点以建立关联线（Esc 取消）",
        "Click a target node to link (Esc to cancel)",
        locale
      )
    );
  });

  addSummaryBtn?.addEventListener("click", () => {
    const id = selectedIds[0];
    if (id) addSummaryForNode(id);
  });

  addBoundaryBtn?.addEventListener("click", () => {
    const id = selectedIds[0];
    if (id) addBoundaryForNode(id);
  });

  deleteBtn?.addEventListener("click", doDelete);

  multiSelectBtn?.addEventListener("click", () => {
    multiSelectMode = !multiSelectMode;
    multiSelectBtn.setAttribute("aria-pressed", String(multiSelectMode));
    showToast(
      multiSelectMode
        ? mmText("已开启框选多选模式", "Marquee select enabled", locale)
        : mmText("已切回画布拖拽平移", "Switched to canvas pan", locale)
    );
  });

  if (viewMenuBtn && viewMenu) {
    disposers.push(
      attachViewHierarchyMenu(viewMenuBtn, viewMenu, {
        getCurrentLevel: () => currentExpandLevel,
        getMaxDepth: () => getDocMaxDepth(currentDoc),
        isOutlinerOpen: () => !outlinerEl.hidden,
        onExpandAll: () => {
          currentExpandLevel = "all";
          commitDoc(expandAllNodes(currentDoc), selectedIds, true);
        },
        onCollapseAll: () => {
          currentExpandLevel = "1";
          commitDoc(collapseAllNodes(currentDoc), selectedIds, true);
        },
        onSelectLevel: (val, persist = true) => {
          currentExpandLevel = val;
          if (val === "all") {
            const nextDoc = expandAllNodes(currentDoc);
            if (persist) commitDoc(nextDoc, selectedIds, true);
            else previewDoc(nextDoc);
          } else {
            const lvl = Number.parseInt(val, 10);
            if (Number.isFinite(lvl)) {
              const nextDoc = expandToLevel(currentDoc, lvl);
              if (persist) commitDoc(nextDoc, selectedIds, true);
              else previewDoc(nextDoc);
            }
          }
        },
        onToggleOutliner: () => {
          const nextHidden = !outlinerEl.hidden;
          outlinerEl.hidden = nextHidden;
          viewMenuBtn.classList.toggle("is-active", !nextHidden);
        },
      })
    );
  }

  structureSelect?.addEventListener("change", () => {
    const nextStructure = getSelectValue(structureSelect) as MindMapStructure;
    const next = cloneDoc(currentDoc);
    next.structure = nextStructure;
    commitDoc(next, selectedIds, true);
    trackWorkbenchView();
  });

  dirToggleBtn?.addEventListener("click", () => {
    const nextStructure = getNextDirectionStructure(currentDoc.structure);
    if (!nextStructure) return;
    const next = cloneDoc(currentDoc);
    next.structure = nextStructure;
    commitDoc(next, selectedIds, true);
    trackWorkbenchView();
  });

  themeSelect?.addEventListener("change", () => {
    const nextTheme = getSelectValue(themeSelect) as MindMapThemeId;
    const next = cloneDoc(currentDoc);
    next.theme = nextTheme;
    commitDoc(next, selectedIds, false);
    trackWorkbenchView();
  });

  searchBtn?.addEventListener("click", () => {
    searchPanel.toggle();
    searchBtn.setAttribute("aria-pressed", String(searchPanel.isOpen()));
  });

  inspectorBtn?.addEventListener("click", () => {
    const nextHidden = !inspectorEl.hidden;
    inspectorEl.hidden = nextHidden;
    inspectorBtn.setAttribute("aria-pressed", String(!nextHidden));
    if (!nextHidden) inspector?.render();
  });

  zoomInBtn?.addEventListener("click", () => panZoom.zoomIn());
  zoomOutBtn?.addEventListener("click", () => panZoom.zoomOut());
  fitBtn?.addEventListener("click", () => {
    if (currentLayout) panZoom.fit(currentLayout.bounds, 40);
  });

  if (exportBtn && exportMenu) {
    disposers.push(
      attachExportDropdown(exportBtn, exportMenu, {
        permissions: {
          allowStructuredExport: true,
          allowImageExport: true,
          allowOpenEditor: true,
        },
        getDoc: () => currentDoc,
        getTheme: () => currentTheme,
        getLayout: () => currentLayout,
        getWatermark: () => watermark,
        onNotify: showToast,
      })
    );
  }

  const shortcutHandle = bindMindMapShortcuts(
    rootEl,
    {
      editable: true,
      getLayout: () => currentLayout,
      getSelectedIds: () => selectedIds,
      // Space is handled on keyup so Space+drag pans cleanly without toggling expand
      shouldIgnoreSpace: () => true,
      onSelectNode: id => {
        selectedIds = [id];
        renderer.updateSelection(selectedIds);
        outliner?.render();
        inspector?.render();
      },
      onAddChild: doAddChild,
      onAddSibling: doAddSibling,
      onEditNode: () => {
        const id = selectedIds[0];
        if (id) openEditorForNode(id);
      },
      onDeleteNodes: doDelete,
      onUndo: doUndo,
      onRedo: doRedo,
      onToggleSearch: () => {
        searchPanel.toggle();
        searchBtn?.setAttribute("aria-pressed", String(searchPanel.isOpen()));
      },
      onToggleExpandOrFit: () => {},
      onEscape: () => {
        if (pendingRelationFrom) {
          pendingRelationFrom = null;
          addRelationBtn?.setAttribute("aria-pressed", "false");
          showToast(mmText("已取消关联线创建", "Relation creation canceled", locale));
        }
        notePopover.hide();
      },
    },
    rootEl
  );
  disposers.push(() => shortcutHandle.destroy());

  shortcutsBtn?.addEventListener("click", () => shortcutHandle.openHelp());

  disposers.push(
    observeSiteThemeChange(() => {
      if (currentDoc.theme === "auto" && rootEl.isConnected) {
        renderAll(false);
      }
    })
  );

  const disposeWorkbench = () => {
    if (toastTimer) window.clearTimeout(toastTimer);
    for (const fn of disposers) {
      try {
        fn();
      } catch {
        // ignore cleanup error
      }
    }
    disposers.length = 0;
    document.removeEventListener("astro:before-swap", disposeWorkbench);
    if (activeWorkbenchDispose === disposeWorkbench) {
      activeWorkbenchDispose = null;
    }
  };
  activeWorkbenchDispose = disposeWorkbench;
  document.addEventListener("astro:before-swap", disposeWorkbench, {
    once: true,
  });

  renderAll(true);
}
