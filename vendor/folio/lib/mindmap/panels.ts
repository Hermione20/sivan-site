import { type FolioIconName, iconHref } from "../../assets/icons/index.js";
import {
  clearPopoverPlaced,
  markPopoverPlaced,
  notifyPopoverOpen,
  registerPopover,
} from "../popover-manager.js";
import {
  type FolioSelectOption,
  getSelectValue,
  initFolioSelects,
  setSelectValue,
} from "../select-dropdown.js";
import { detectMindMapLocale, mmText } from "./i18n.js";
import { resolveIdbImage, saveLocalImage } from "./idb-images.js";
import {
  addChildNode,
  addSiblingNode,
  deleteBoundary,
  deleteNodes,
  deleteRelation,
  deleteSummary,
  detachToFloating,
  findNode,
  findNodeParent,
  setNodeExpanded,
  updateBoundary,
  updateNode,
  updateRelation,
  updateSummary,
  walkNodes,
} from "./operations.js";
import type { MindMapPanZoomApi } from "./pan-zoom.js";
import { sanitizeHref, sanitizeImageSrc } from "./sanitize.js";
import type { LayoutResult, MindMapDocument, MindMapNode, NodeShape, NodeStyle } from "./types.js";

function svgIcon(name: FolioIconName, size = 15): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", iconHref(name));
  svg.appendChild(use);
  return svg;
}

export function buildFolioSelectDom(
  options: FolioSelectOption[],
  value: string,
  ariaLabel: string,
  extraClass = "",
  iconOnly?: FolioIconName
): HTMLElement {
  const root = document.createElement("div");
  root.className =
    `folio-select not-content folio-select--compact ${iconOnly ? "folio-select--icon-only" : ""} ${extraClass}`.trim();
  root.dataset.folioSelect = "";
  root.dataset.value = value;
  if (iconOnly) {
    root.dataset.iconOnly = "true";
    root.dataset.titlePrefix = ariaLabel;
  }

  const selected =
    options.find(o => o.value === value && !o.hidden) ??
    options.find(o => !o.hidden && !o.disabled) ??
    options[0];

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = iconOnly
    ? "folio-select__trigger folio-mm-btn folio-mm-btn--icon"
    : "folio-select__trigger";
  trigger.dataset.folioSelectTrigger = "";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-label", ariaLabel);
  if (iconOnly) {
    trigger.title = `${ariaLabel}: ${selected?.label ?? ""}`;
    trigger.appendChild(svgIcon(iconOnly, 15));
  }

  const label = document.createElement("span");
  label.className = "folio-select__label";
  label.dataset.folioSelectLabel = "";
  label.textContent = selected?.label ?? "";

  const caret = svgIcon("chevron-down", 14);
  caret.classList.add("folio-select__caret");
  trigger.append(label, caret);

  const menu = document.createElement("ul");
  menu.className = "folio-select__menu";
  menu.setAttribute("role", "listbox");
  menu.dataset.folioSelectMenu = "";
  menu.dataset.folioPopover = "";
  menu.dataset.slidingTabs = "";
  menu.dataset.gliderActive = '[aria-selected="true"]';
  menu.hidden = true;

  for (const opt of options) {
    const li = document.createElement("li");
    if (opt.hidden) li.hidden = true;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "folio-select__option";
    btn.setAttribute("role", "option");
    btn.dataset.value = opt.value;
    btn.setAttribute("aria-selected", opt.value === value ? "true" : "false");
    if (opt.disabled) btn.disabled = true;
    if (opt.hidden) btn.hidden = true;
    const span = document.createElement("span");
    span.className = "folio-select__option-text";
    span.textContent = opt.label;
    btn.appendChild(span);
    li.appendChild(btn);
    menu.appendChild(li);
  }

  root.append(trigger, menu);
  return root;
}

/* ============================================================
 * 1. Floating inline node editor (CJK IME safe)
 * ============================================================ */

export class FloatingNodeEditor {
  private readonly stage: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly panZoom: MindMapPanZoomApi;
  private readonly textarea: HTMLTextAreaElement;
  private editingId: string | null = null;
  private onCommit: (nodeId: string, topic: string) => void;
  private onCancel: () => void;

  constructor(options: {
    stage: HTMLElement;
    svg: SVGSVGElement;
    panZoom: MindMapPanZoomApi;
    onCommit: (nodeId: string, topic: string) => void;
    onCancel: () => void;
  }) {
    this.stage = options.stage;
    this.svg = options.svg;
    this.panZoom = options.panZoom;
    this.onCommit = options.onCommit;
    this.onCancel = options.onCancel;

    this.textarea = document.createElement("textarea");
    this.textarea.className = "folio-mm-floating-editor";
    this.textarea.hidden = true;
    this.textarea.rows = 1;
    this.stage.appendChild(this.textarea);

    this.textarea.addEventListener("input", () => this.autoResize());
    this.textarea.addEventListener("keydown", e => {
      if (e.isComposing || e.key === "Process") return;
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this.commit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.cancel();
      }
    });
    this.textarea.addEventListener("blur", () => {
      if (this.editingId) this.commit();
    });
  }

  public getEditingId(): string | null {
    return this.editingId;
  }

  public open(nodeId: string, topic: string, layout: LayoutResult | null): void {
    const box = layout?.nodeMap.get(nodeId);
    if (!box) return;
    this.editingId = nodeId;
    const t = this.panZoom.getTransform();
    const svgRect = this.svg.getBoundingClientRect();
    const stageRect = this.stage.getBoundingClientRect();

    const left = svgRect.left - stageRect.left + box.x * t.scale + t.x;
    const top = svgRect.top - stageRect.top + box.y * t.scale + t.y;
    const width = Math.max(130, box.width * t.scale);
    const height = Math.max(36, box.height * t.scale);

    this.textarea.value = topic;
    this.textarea.hidden = false;
    this.textarea.style.left = `${Math.round(left)}px`;
    this.textarea.style.top = `${Math.round(top)}px`;
    this.textarea.style.width = `${Math.round(width)}px`;
    this.textarea.style.minHeight = `${Math.round(height)}px`;
    this.textarea.style.fontSize = `${Math.max(12, Math.round(box.measured.fontSize * t.scale))}px`;
    this.autoResize();
    this.textarea.focus();
    this.textarea.select();
  }

  private autoResize(): void {
    this.textarea.style.height = "auto";
    this.textarea.style.height = `${Math.max(36, this.textarea.scrollHeight)}px`;
  }

  private commit(): void {
    const id = this.editingId;
    if (!id) return;
    const nextTopic = this.textarea.value.trim() || mmText("未命名主题", "Untitled");
    this.editingId = null;
    this.textarea.hidden = true;
    this.onCommit(id, nextTopic);
  }

  public cancel(): void {
    if (!this.editingId) return;
    this.editingId = null;
    this.textarea.hidden = true;
    this.onCancel();
  }

  public dispose(): void {
    this.textarea.remove();
  }
}

/* ============================================================
 * 2. Node context menu (desktop right-click / mobile long-press)
 * ============================================================ */

export interface ContextMenuActions {
  editable: boolean;
  copyable: boolean;
  getDoc: () => MindMapDocument;
  onCommitDoc: (doc: MindMapDocument, selectedIds?: string[]) => void;
  onEditNode: (nodeId: string) => void;
  onOpenInspector: (nodeId: string) => void;
  onStartRelationFrom: (nodeId: string) => void;
  onAddSummaryFor: (nodeId: string) => void;
  onAddBoundaryFor: (nodeId: string) => void;
  onViewNote: (nodeId: string, clientX: number, clientY: number) => void;
  onNotify?: (msg: string) => void;
}

export class MindMapContextMenu {
  private readonly menu: HTMLElement;
  private readonly actions: ContextMenuActions;
  private readonly unregisterPopover: () => void;
  private lastX = 0;
  private lastY = 0;

  constructor(actions: ContextMenuActions) {
    this.actions = actions;
    this.menu = document.createElement("div");
    this.menu.className = "folio-mm-context";
    this.menu.setAttribute("role", "menu");
    this.menu.dataset.folioPopover = "";
    this.menu.hidden = true;
    document.body.appendChild(this.menu);

    this.unregisterPopover = registerPopover({
      root: this.menu,
      menu: this.menu,
      close: () => this.close(),
    });

    document.addEventListener("pointerdown", this.onGlobalPointerDown);
    document.addEventListener("keydown", this.onGlobalKeyDown);
  }

  private onGlobalPointerDown = (e: PointerEvent): void => {
    if (this.menu.hidden) return;
    if (e.target instanceof Node && !this.menu.contains(e.target)) {
      this.close();
    }
  };

  private onGlobalKeyDown = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && !this.menu.hidden) {
      this.close();
    }
  };

  public close(): void {
    clearPopoverPlaced(this.menu);
    this.menu.hidden = true;
  }

  public open(nodeId: string, clientX: number, clientY: number): void {
    const locale = detectMindMapLocale();
    const doc = this.actions.getDoc();
    const node = findNode(doc, nodeId);
    if (!node) return;
    this.lastX = clientX;
    this.lastY = clientY;

    const info = findNodeParent(doc, nodeId);
    const isRoot = nodeId === doc.root.id;
    const isFloatingRoot = Boolean(info?.isFloatingRoot);
    const hasChildren = Boolean(node.children && node.children.length > 0);
    const expanded = node.expanded !== false;
    const newTopicLabel = mmText("新主题", "New Topic", locale);

    const items: HTMLElement[] = [];
    const addItem = (
      label: string,
      iconName: FolioIconName,
      onClick: () => void,
      opts?: { disabled?: boolean; danger?: boolean; kbd?: string }
    ) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = opts?.danger
        ? "folio-mm-menu__item folio-mm-menu__item--danger"
        : "folio-mm-menu__item";
      btn.setAttribute("role", "menuitem");
      if (opts?.disabled) btn.disabled = true;
      btn.appendChild(svgIcon(iconName, 14));
      const span = document.createElement("span");
      span.textContent = label;
      btn.appendChild(span);
      if (opts?.kbd) {
        const kbd = document.createElement("span");
        kbd.className = "folio-mm-menu__kbd";
        kbd.textContent = opts.kbd;
        btn.appendChild(kbd);
      }
      btn.addEventListener("click", () => {
        this.close();
        onClick();
      });
      items.push(btn);
    };

    const addDivider = () => {
      const div = document.createElement("div");
      div.className = "folio-mm-menu__divider";
      items.push(div);
    };

    if (this.actions.editable) {
      addItem(
        mmText("编辑文本", "Edit text", locale),
        "mm-edit",
        () => this.actions.onEditNode(nodeId),
        { kbd: "F2" }
      );
      addItem(
        mmText("添加子节点", "Add child", locale),
        "mm-add-child",
        () => {
          const res = addChildNode(doc, nodeId, { topic: newTopicLabel });
          this.actions.onCommitDoc(res.doc, [res.nodeId]);
          this.actions.onEditNode(res.nodeId);
        },
        { kbd: "Tab" }
      );
      addItem(
        mmText("添加同级节点", "Add sibling", locale),
        "mm-add-sibling",
        () => {
          const res = addSiblingNode(doc, nodeId, { topic: newTopicLabel }, "after");
          this.actions.onCommitDoc(res.doc, [res.nodeId]);
          this.actions.onEditNode(res.nodeId);
        },
        { disabled: isRoot, kbd: "Enter" }
      );
      if (!isRoot && !isFloatingRoot) {
        addItem(mmText("脱离为自由节点", "Detach as floating", locale), "mm-floating", () => {
          const next = detachToFloating(doc, nodeId, 240, 140);
          this.actions.onCommitDoc(next, [nodeId]);
        });
      }
      addDivider();
      if (hasChildren) {
        addItem(
          expanded
            ? mmText("收起子节点", "Collapse children", locale)
            : mmText("展开子节点", "Expand children", locale),
          "expand",
          () => {
            this.actions.onCommitDoc(setNodeExpanded(doc, nodeId, !expanded), [nodeId]);
          }
        );
      }
      addItem(mmText("样式 / 备注 / 图标", "Style / Notes / Icons", locale), "palette", () =>
        this.actions.onOpenInspector(nodeId)
      );
      addItem(mmText("添加关联线", "Add relation", locale), "mm-relation", () =>
        this.actions.onStartRelationFrom(nodeId)
      );
      if (!isRoot && !isFloatingRoot) {
        addItem(mmText("添加概要", "Add summary", locale), "mm-summary", () =>
          this.actions.onAddSummaryFor(nodeId)
        );
      }
      if (!isRoot) {
        addItem(mmText("添加外框", "Add boundary", locale), "mm-boundary", () =>
          this.actions.onAddBoundaryFor(nodeId)
        );
      }
      addDivider();
      addItem(
        mmText("删除节点", "Delete node", locale),
        "mm-delete",
        () => {
          const fallback = info?.parent?.id ?? doc.root.id;
          this.actions.onCommitDoc(deleteNodes(doc, [nodeId]), [fallback]);
        },
        { disabled: isRoot, danger: true, kbd: "Del" }
      );
    } else {
      if (hasChildren) {
        addItem(
          expanded
            ? mmText("收起子节点", "Collapse children", locale)
            : mmText("展开子节点", "Expand children", locale),
          "expand",
          () => {
            this.actions.onCommitDoc(setNodeExpanded(doc, nodeId, !expanded), [nodeId]);
          }
        );
        addItem(mmText("展开此分支全部", "Expand branch", locale), "answer-plus", () => {
          const cloned = updateNode(doc, nodeId, { expanded: true });
          const target = findNode(cloned, nodeId);
          if (target) {
            walkNodes(target, n => {
              if (n.children?.length) n.expanded = true;
            });
          }
          this.actions.onCommitDoc(cloned, [nodeId]);
        });
      }
      if (node.note) {
        addItem(mmText("查看备注", "View note", locale), "mm-note", () =>
          this.actions.onViewNote(nodeId, this.lastX, this.lastY)
        );
      }
      const safeLink = sanitizeHref(node.hyperlink);
      if (safeLink) {
        addItem(mmText("打开链接", "Open link", locale), "mm-external", () => {
          window.open(safeLink, "_blank", "noopener,noreferrer");
        });
      }
      if (this.actions.copyable) {
        addItem(mmText("复制节点文本", "Copy topic text", locale), "copy", () => {
          void navigator.clipboard?.writeText(node.topic).then(() => {
            this.actions.onNotify?.(mmText("已复制节点文本", "Topic copied", locale));
          });
        });
      }
    }

    if (items.length === 0) return;

    notifyPopoverOpen(this.menu);
    clearPopoverPlaced(this.menu);
    this.menu.replaceChildren(...items);
    this.menu.hidden = false;

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const rect = this.menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(vw - rect.width - 8, clientX));
    const top = Math.max(8, Math.min(vh - rect.height - 8, clientY));
    this.menu.style.left = `${Math.round(left)}px`;
    this.menu.style.top = `${Math.round(top)}px`;
    markPopoverPlaced(this.menu);
  }

  public dispose(): void {
    this.unregisterPopover();
    document.removeEventListener("pointerdown", this.onGlobalPointerDown);
    document.removeEventListener("keydown", this.onGlobalKeyDown);
    this.menu.remove();
  }
}

/* ============================================================
 * 3. Node & Element Inspector drawer (zero stale doc closures)
 * ============================================================ */

const COLOR_SWATCHES = [
  "#1e1d1a",
  "#ffffff",
  "#5064a5",
  "#3d9ac2",
  "#5c9945",
  "#c2851a",
  "#d94168",
  "#9d5ec4",
  "#fef3c7",
  "#dbeafe",
  "#dcfce7",
  "#fce7f3",
];

const PRIORITY_ICONS = [
  { token: "priority:1", label: "P1" },
  { token: "priority:2", label: "P2" },
  { token: "priority:3", label: "P3" },
  { token: "priority:4", label: "P4" },
  { token: "priority:5", label: "P5" },
];

const PROGRESS_ICONS = [
  { token: "progress:0", label: "0%" },
  { token: "progress:25", label: "25%" },
  { token: "progress:50", label: "50%" },
  { token: "progress:75", label: "75%" },
  { token: "progress:100", label: "100%" },
];

const EMOJI_ICONS = ["🔥", "⭐", "✅", "⚠️", "💡", "📌", "🎯", "🚀", "❓", "📝", "🔍", "❤️"];

const FONT_SIZE_OPTIONS: FolioSelectOption[] = [
  { value: "12", label: "12 px" },
  { value: "13", label: "13 px" },
  { value: "14", label: "14 px" },
  { value: "16", label: "16 px" },
  { value: "18", label: "18 px" },
  { value: "22", label: "22 px" },
  { value: "26", label: "26 px" },
];

export interface MindMapInspectorOptions {
  container: HTMLElement;
  getDoc: () => MindMapDocument;
  getSelectedIds: () => string[];
  getSelectedRelationId: () => string | null;
  getSelectedSummaryId: () => string | null;
  getSelectedBoundaryId: () => string | null;
  onCommitDoc: (doc: MindMapDocument, selectedIds?: string[]) => void;
  onClose?: () => void;
  onNotify?: (msg: string) => void;
}

type InspectorTab = "style" | "icons" | "media" | "elements";

export class MindMapInspector {
  private readonly opts: MindMapInspectorOptions;
  private activeTab: InspectorTab = "style";
  private readonly bodyEl: HTMLElement;
  private readonly tabButtons = new Map<InspectorTab, HTMLButtonElement>();

  constructor(options: MindMapInspectorOptions) {
    this.opts = options;
    const locale = detectMindMapLocale();
    this.opts.container.replaceChildren();

    const head = document.createElement("div");
    head.className = "folio-mm-drawer-head";
    const title = document.createElement("h3");
    title.className = "folio-mm-drawer-title";
    title.textContent = mmText("节点属性", "Inspector", locale);
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "folio-mm-btn folio-mm-btn--sm folio-mm-btn--icon";
    closeBtn.setAttribute("aria-label", mmText("关闭属性面板", "Close inspector", locale));
    closeBtn.appendChild(svgIcon("close", 14));
    closeBtn.addEventListener("click", () => this.opts.onClose?.());
    head.append(title, closeBtn);

    const tabs = document.createElement("div");
    tabs.className = "folio-mm-insp-tabs";
    tabs.setAttribute("role", "tablist");

    const tabDefs: Array<{ id: InspectorTab; label: string }> = [
      { id: "style", label: mmText("样式", "Style", locale) },
      { id: "icons", label: mmText("图标备注", "Notes", locale) },
      { id: "media", label: mmText("链接图片", "Media", locale) },
      { id: "elements", label: mmText("关联外框", "Links", locale) },
    ];
    for (const td of tabDefs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "folio-mm-insp-tab";
      btn.setAttribute("role", "tab");
      btn.textContent = td.label;
      btn.setAttribute("aria-selected", td.id === this.activeTab ? "true" : "false");
      btn.addEventListener("click", () => {
        this.activeTab = td.id;
        for (const [k, b] of this.tabButtons) {
          b.setAttribute("aria-selected", String(k === td.id));
        }
        this.render();
      });
      this.tabButtons.set(td.id, btn);
      tabs.appendChild(btn);
    }

    this.bodyEl = document.createElement("div");
    this.bodyEl.className = "folio-mm-drawer-body";

    this.opts.container.append(head, tabs, this.bodyEl);
    this.render();
  }

  public switchTab(tab: InspectorTab): void {
    this.activeTab = tab;
    for (const [k, b] of this.tabButtons) {
      b.setAttribute("aria-selected", String(k === tab));
    }
    this.render();
  }

  private getActiveNode(): MindMapNode | null {
    const id = this.opts.getSelectedIds()[0];
    if (!id) return null;
    return findNode(this.opts.getDoc(), id);
  }

  private updateSelectedNodesStyle(patch: Partial<NodeStyle>): void {
    const ids = this.opts.getSelectedIds();
    if (ids.length === 0) return;
    let doc = this.opts.getDoc();
    for (const id of ids) {
      doc = updateNode(doc, id, { style: patch });
    }
    this.opts.onCommitDoc(doc, ids);
  }

  private buildColorRow(
    labelText: string,
    currentColor: string | undefined,
    onChange: (val: string | undefined) => void
  ): HTMLElement {
    const locale = detectMindMapLocale();
    const field = document.createElement("div");
    field.className = "folio-mm-field";

    const head = document.createElement("div");
    head.className = "folio-mm-field-row";
    const lbl = document.createElement("span");
    lbl.className = "folio-mm-field-label";
    lbl.textContent = labelText;

    const picker = document.createElement("input");
    picker.type = "color";
    picker.className = "folio-mm-color-picker";
    picker.value =
      currentColor && /^#[0-9a-fA-F]{6}$/.test(currentColor) ? currentColor : "#5064a5";
    picker.setAttribute("aria-label", labelText);
    picker.addEventListener("change", () => onChange(picker.value));

    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "folio-mm-btn folio-mm-btn--sm";
    reset.textContent = mmText("默认", "Reset", locale);
    reset.addEventListener("click", () => onChange(undefined));

    head.append(lbl, picker, reset);

    const swatches = document.createElement("div");
    swatches.className = "folio-mm-swatches";
    for (const c of COLOR_SWATCHES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "folio-mm-swatch";
      if (currentColor?.toLowerCase() === c.toLowerCase()) {
        btn.classList.add("is-active");
      }
      btn.style.background = c;
      btn.setAttribute("aria-label", `${labelText} ${c}`);
      btn.addEventListener("click", () => onChange(c));
      swatches.appendChild(btn);
    }

    field.append(head, swatches);
    return field;
  }

  public render(): void {
    const locale = detectMindMapLocale();
    this.bodyEl.replaceChildren();
    if (this.activeTab === "elements") {
      this.renderElementsTab();
      return;
    }

    const node = this.getActiveNode();
    if (!node) {
      const p = document.createElement("p");
      p.className = "folio-mm-empty-hint";
      p.textContent = mmText(
        "请先点击画布中的一个节点。",
        "Select a node on the canvas first.",
        locale
      );
      this.bodyEl.appendChild(p);
      return;
    }

    if (this.activeTab === "style") {
      this.renderStyleTab(node);
    } else if (this.activeTab === "icons") {
      this.renderIconsNoteTab(node);
    } else if (this.activeTab === "media") {
      this.renderMediaTab(node);
    }
  }

  private renderStyleTab(node: MindMapNode): void {
    const locale = detectMindMapLocale();
    const st = node.style ?? {};

    const shapeOptions: FolioSelectOption[] = [
      { value: "rounded", label: mmText("圆角矩形", "Rounded", locale) },
      { value: "rect", label: mmText("直角矩形", "Rectangle", locale) },
      { value: "pill", label: mmText("胶囊形状", "Pill", locale) },
      { value: "underline", label: mmText("下划线", "Underline", locale) },
      { value: "none", label: mmText("无边框", "No border", locale) },
    ];
    const borderOptions: FolioSelectOption[] = [
      { value: "solid", label: mmText("实线", "Solid", locale) },
      { value: "dashed", label: mmText("虚线", "Dashed", locale) },
      { value: "dotted", label: mmText("点线", "Dotted", locale) },
    ];

    const shapeField = document.createElement("div");
    shapeField.className = "folio-mm-field";
    const shapeLbl = document.createElement("span");
    shapeLbl.className = "folio-mm-field-label";
    shapeLbl.textContent = mmText("节点形状", "Node shape", locale);
    const shapeSelect = buildFolioSelectDom(
      shapeOptions,
      st.shape ?? "rounded",
      mmText("节点形状", "Node shape", locale),
      "folio-select--full"
    );
    shapeSelect.addEventListener("change", () => {
      const v = getSelectValue(shapeSelect) as NodeShape;
      this.updateSelectedNodesStyle({ shape: v });
    });
    shapeField.append(shapeLbl, shapeSelect);

    const fontField = document.createElement("div");
    fontField.className = "folio-mm-field";
    const fontLbl = document.createElement("span");
    fontLbl.className = "folio-mm-field-label";
    fontLbl.textContent = mmText("字号与排版", "Typography", locale);
    const fontRow = document.createElement("div");
    fontRow.className = "folio-mm-field-row";

    const sizeVal = String(st.fontSize ?? 14);
    const sizeSelect = buildFolioSelectDom(
      FONT_SIZE_OPTIONS,
      sizeVal,
      mmText("字号", "Font size", locale)
    );
    sizeSelect.addEventListener("change", () => {
      const n = Number(getSelectValue(sizeSelect));
      if (Number.isFinite(n)) this.updateSelectedNodesStyle({ fontSize: n });
    });

    const boldBtn = document.createElement("button");
    boldBtn.type = "button";
    boldBtn.className = "folio-mm-btn folio-mm-btn--sm";
    boldBtn.textContent = "B";
    boldBtn.style.fontWeight = "700";
    boldBtn.setAttribute("aria-pressed", String(st.fontWeight === "bold"));
    boldBtn.addEventListener("click", () => {
      const latest = this.getActiveNode()?.style;
      this.updateSelectedNodesStyle({
        fontWeight: latest?.fontWeight === "bold" ? "normal" : "bold",
      });
    });

    const italicBtn = document.createElement("button");
    italicBtn.type = "button";
    italicBtn.className = "folio-mm-btn folio-mm-btn--sm";
    italicBtn.textContent = "I";
    italicBtn.style.fontStyle = "italic";
    italicBtn.setAttribute("aria-pressed", String(st.fontStyle === "italic"));
    italicBtn.addEventListener("click", () => {
      const latest = this.getActiveNode()?.style;
      this.updateSelectedNodesStyle({
        fontStyle: latest?.fontStyle === "italic" ? "normal" : "italic",
      });
    });

    const strikeBtn = document.createElement("button");
    strikeBtn.type = "button";
    strikeBtn.className = "folio-mm-btn folio-mm-btn--sm";
    strikeBtn.textContent = "S";
    strikeBtn.style.textDecoration = "line-through";
    strikeBtn.setAttribute("aria-pressed", String(st.textDecoration === "line-through"));
    strikeBtn.addEventListener("click", () => {
      const latest = this.getActiveNode()?.style;
      this.updateSelectedNodesStyle({
        textDecoration: latest?.textDecoration === "line-through" ? "none" : "line-through",
      });
    });

    fontRow.append(sizeSelect, boldBtn, italicBtn, strikeBtn);
    fontField.append(fontLbl, fontRow);

    const borderField = document.createElement("div");
    borderField.className = "folio-mm-field";
    const borderLbl = document.createElement("span");
    borderLbl.className = "folio-mm-field-label";
    borderLbl.textContent = mmText("边框线型", "Border style", locale);
    const borderSelect = buildFolioSelectDom(
      borderOptions,
      st.borderStyle ?? "solid",
      mmText("边框线型", "Border style", locale),
      "folio-select--full"
    );
    borderSelect.addEventListener("change", () => {
      const v = getSelectValue(borderSelect) as NodeStyle["borderStyle"];
      this.updateSelectedNodesStyle({ borderStyle: v });
    });
    borderField.append(borderLbl, borderSelect);

    this.bodyEl.append(
      shapeField,
      fontField,
      borderField,
      this.buildColorRow(mmText("文字颜色", "Text color", locale), st.color, val =>
        this.updateSelectedNodesStyle({ color: val })
      ),
      this.buildColorRow(mmText("背景颜色", "Background", locale), st.background, val =>
        this.updateSelectedNodesStyle({ background: val })
      ),
      this.buildColorRow(mmText("边框颜色", "Border color", locale), st.borderColor, val =>
        this.updateSelectedNodesStyle({ borderColor: val })
      ),
      this.buildColorRow(mmText("分支线颜色", "Branch color", locale), st.branchColor, val =>
        this.updateSelectedNodesStyle({ branchColor: val })
      )
    );

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "folio-mm-btn folio-mm-btn--sm";
    resetBtn.textContent = mmText("重置当前节点样式", "Reset node style", locale);
    resetBtn.addEventListener("click", () => {
      const ids = this.opts.getSelectedIds();
      let doc = this.opts.getDoc();
      for (const id of ids) {
        doc = updateNode(doc, id, { style: undefined });
      }
      this.opts.onCommitDoc(doc, ids);
    });
    this.bodyEl.appendChild(resetBtn);

    initFolioSelects(this.bodyEl);
    setSelectValue(shapeSelect, st.shape ?? "rounded", false);
    setSelectValue(sizeSelect, String(st.fontSize ?? 14), false);
    setSelectValue(borderSelect, st.borderStyle ?? "solid", false);
  }

  private renderIconsNoteTab(node: MindMapNode): void {
    const locale = detectMindMapLocale();
    const nodeId = node.id;

    const noteField = document.createElement("div");
    noteField.className = "folio-mm-field";
    const noteLbl = document.createElement("span");
    noteLbl.className = "folio-mm-field-label";
    noteLbl.textContent = mmText("节点备注", "Node note", locale);
    const noteArea = document.createElement("textarea");
    noteArea.className = "folio-mm-textarea";
    noteArea.placeholder = mmText(
      "输入节点备注（支持多行）…",
      "Enter node note (multiline supported)…",
      locale
    );
    noteArea.value = node.note ?? "";
    noteArea.addEventListener("change", () => {
      const next = updateNode(this.opts.getDoc(), nodeId, {
        note: noteArea.value.trim() ? noteArea.value : undefined,
      });
      this.opts.onCommitDoc(next, [nodeId]);
    });
    noteField.append(noteLbl, noteArea);
    this.bodyEl.appendChild(noteField);

    const currentIcons = new Set(node.icons ?? []);
    const toggleIcon = (token: string, prefixGroup?: string) => {
      const curDoc = this.opts.getDoc();
      const latestNode = findNode(curDoc, nodeId);
      const list = [...(latestNode?.icons ?? [])];
      const idx = list.indexOf(token);
      if (idx >= 0) {
        list.splice(idx, 1);
      } else {
        if (prefixGroup) {
          for (let i = list.length - 1; i >= 0; i--) {
            if (list[i].startsWith(prefixGroup)) list.splice(i, 1);
          }
        }
        list.push(token);
      }
      const next = updateNode(curDoc, nodeId, {
        icons: list.length > 0 ? list : undefined,
      });
      this.opts.onCommitDoc(next, [nodeId]);
    };

    const flagStarIcons = [
      { token: "flag:#ef4444", label: mmText("⚑ 红", "⚑ Red", locale) },
      { token: "flag:#f97316", label: mmText("⚑ 橙", "⚑ Org", locale) },
      { token: "flag:#22c55e", label: mmText("⚑ 绿", "⚑ Grn", locale) },
      { token: "flag:#3b82f6", label: mmText("⚑ 蓝", "⚑ Blu", locale) },
      { token: "star:#eab308", label: mmText("★ 金", "★ Gold", locale) },
      { token: "star:#ef4444", label: mmText("★ 红", "★ Red", locale) },
    ];

    const addGroup = (
      title: string,
      items: Array<{ token: string; label: string }>,
      exclusivePrefix?: string
    ) => {
      const field = document.createElement("div");
      field.className = "folio-mm-field";
      const lbl = document.createElement("span");
      lbl.className = "folio-mm-field-label";
      lbl.textContent = title;
      const grid = document.createElement("div");
      grid.className = "folio-mm-icon-grid";
      for (const item of items) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "folio-mm-icon-chip";
        if (currentIcons.has(item.token)) chip.classList.add("is-active");
        chip.textContent = item.label;
        chip.addEventListener("click", () => toggleIcon(item.token, exclusivePrefix));
        grid.appendChild(chip);
      }
      field.append(lbl, grid);
      this.bodyEl.appendChild(field);
    };

    addGroup(mmText("优先级", "Priority", locale), PRIORITY_ICONS, "priority:");
    addGroup(mmText("进度", "Progress", locale), PROGRESS_ICONS, "progress:");
    addGroup(mmText("旗帜与星标", "Flags & Stars", locale), flagStarIcons);
    addGroup(
      mmText("常用表情", "Emoji", locale),
      EMOJI_ICONS.map(e => ({ token: `emoji:${e}`, label: e }))
    );
  }

  private renderMediaTab(node: MindMapNode): void {
    const locale = detectMindMapLocale();
    const nodeId = node.id;

    const linkField = document.createElement("div");
    linkField.className = "folio-mm-field";
    const linkLbl = document.createElement("span");
    linkLbl.className = "folio-mm-field-label";
    linkLbl.textContent = mmText("超链接（URL）", "Hyperlink (URL)", locale);
    const linkRow = document.createElement("div");
    linkRow.className = "folio-mm-field-row";
    const linkInput = document.createElement("input");
    linkInput.type = "url";
    linkInput.className = "folio-mm-input";
    linkInput.placeholder = "https://...";
    linkInput.value = node.hyperlink ?? "";

    const applyLinkBtn = document.createElement("button");
    applyLinkBtn.type = "button";
    applyLinkBtn.className = "folio-mm-btn folio-mm-btn--sm";
    applyLinkBtn.textContent = mmText("应用", "Apply", locale);
    applyLinkBtn.addEventListener("click", () => {
      const raw = linkInput.value.trim();
      if (raw) {
        const safe = sanitizeHref(raw);
        if (!safe) {
          this.opts.onNotify?.(
            mmText(
              "仅支持 http(s)://、mailto: 或站内路径链接",
              "Only http(s)://, mailto:, or site-relative URLs are allowed",
              locale
            )
          );
          return;
        }
        const next = updateNode(this.opts.getDoc(), nodeId, {
          hyperlink: safe,
        });
        this.opts.onCommitDoc(next, [nodeId]);
      } else {
        const next = updateNode(this.opts.getDoc(), nodeId, {
          hyperlink: undefined,
        });
        this.opts.onCommitDoc(next, [nodeId]);
      }
    });

    const clearLinkBtn = document.createElement("button");
    clearLinkBtn.type = "button";
    clearLinkBtn.className = "folio-mm-btn folio-mm-btn--sm";
    clearLinkBtn.textContent = mmText("清除", "Clear", locale);
    clearLinkBtn.addEventListener("click", () => {
      const next = updateNode(this.opts.getDoc(), nodeId, {
        hyperlink: undefined,
      });
      this.opts.onCommitDoc(next, [nodeId]);
    });

    linkRow.append(linkInput, applyLinkBtn, clearLinkBtn);
    linkField.append(linkLbl, linkRow);

    const imgField = document.createElement("div");
    imgField.className = "folio-mm-field";
    const imgLbl = document.createElement("span");
    imgLbl.className = "folio-mm-field-label";
    imgLbl.textContent = mmText("节点图片（本地缓存或外链）", "Node image (local or URL)", locale);

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    fileInput.hidden = true;
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const saved = await saveLocalImage(file);
        const next = updateNode(this.opts.getDoc(), nodeId, {
          image: {
            src: saved.idbUrl,
            width: saved.width,
            height: saved.height,
            alt: file.name,
          },
        });
        this.opts.onCommitDoc(next, [nodeId]);
        this.opts.onNotify?.(
          mmText("图片已压缩并写入本地 IndexedDB", "Image compressed and saved locally", locale)
        );
      } catch {
        this.opts.onNotify?.(mmText("图片处理失败，请重试", "Image processing failed", locale));
      }
    });

    const imgBtnRow = document.createElement("div");
    imgBtnRow.className = "folio-mm-field-row";
    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "folio-mm-btn folio-mm-btn--sm";
    uploadBtn.textContent = mmText("上传本地图片", "Upload image", locale);
    uploadBtn.addEventListener("click", () => fileInput.click());

    const removeImgBtn = document.createElement("button");
    removeImgBtn.type = "button";
    removeImgBtn.className = "folio-mm-btn folio-mm-btn--sm folio-mm-btn--danger";
    removeImgBtn.textContent = mmText("移除图片", "Remove", locale);
    removeImgBtn.disabled = !node.image;
    removeImgBtn.addEventListener("click", () => {
      const next = updateNode(this.opts.getDoc(), nodeId, {
        image: undefined,
      });
      this.opts.onCommitDoc(next, [nodeId]);
    });
    imgBtnRow.append(uploadBtn, removeImgBtn, fileInput);

    const urlRow = document.createElement("div");
    urlRow.className = "folio-mm-field-row";
    const imgUrlInput = document.createElement("input");
    imgUrlInput.type = "url";
    imgUrlInput.className = "folio-mm-input";
    imgUrlInput.placeholder = mmText("或粘贴外链图片 URL…", "Or paste image URL…", locale);
    imgUrlInput.value =
      node.image?.src && !node.image.src.startsWith("idb://") ? node.image.src : "";
    const applyImgBtn = document.createElement("button");
    applyImgBtn.type = "button";
    applyImgBtn.className = "folio-mm-btn folio-mm-btn--sm";
    applyImgBtn.textContent = mmText("设置", "Set", locale);
    applyImgBtn.addEventListener("click", () => {
      const raw = imgUrlInput.value.trim();
      if (!raw) return;
      const safe = sanitizeImageSrc(raw);
      if (!safe) {
        this.opts.onNotify?.(
          mmText("不支持的图片链接协议", "Unsupported image URL protocol", locale)
        );
        return;
      }
      const next = updateNode(this.opts.getDoc(), nodeId, {
        image: { src: safe, width: 180, height: 120 },
      });
      this.opts.onCommitDoc(next, [nodeId]);
    });
    urlRow.append(imgUrlInput, applyImgBtn);

    imgField.append(imgLbl, imgBtnRow, urlRow);

    if (node.image?.src) {
      const preview = document.createElement("img");
      preview.className = "folio-mm-img-preview";
      preview.alt = node.image.alt ?? node.topic;
      void resolveIdbImage(node.image.src).then(resolved => {
        if (resolved) preview.src = resolved;
      });
      imgField.appendChild(preview);
    }

    this.bodyEl.append(linkField, imgField);
  }

  private renderElementsTab(): void {
    const locale = detectMindMapLocale();
    const doc = this.opts.getDoc();
    const relId = this.opts.getSelectedRelationId();
    const sumId = this.opts.getSelectedSummaryId();
    const bndId = this.opts.getSelectedBoundaryId();

    let hasAny = false;

    if (relId) {
      const rel = doc.relations?.find(r => r.id === relId);
      if (rel) {
        hasAny = true;
        const targetRelId = rel.id;
        const f = document.createElement("div");
        f.className = "folio-mm-field";
        const lbl = document.createElement("span");
        lbl.className = "folio-mm-field-label";
        lbl.textContent = mmText("选中关联线", "Selected relation", locale);
        const input = document.createElement("input");
        input.type = "text";
        input.className = "folio-mm-input";
        input.placeholder = mmText("关联线标签…", "Relation label…", locale);
        input.value = rel.label ?? "";
        input.addEventListener("change", () => {
          this.opts.onCommitDoc(
            updateRelation(this.opts.getDoc(), targetRelId, {
              label: input.value.trim() || undefined,
            }),
            this.opts.getSelectedIds()
          );
        });
        const row = document.createElement("div");
        row.className = "folio-mm-field-row";
        const biBtn = document.createElement("button");
        biBtn.type = "button";
        biBtn.className = "folio-mm-btn folio-mm-btn--sm";
        biBtn.setAttribute("aria-pressed", String(Boolean(rel.bidirectional)));
        biBtn.textContent = mmText("双向箭头", "Bidirectional", locale);
        biBtn.addEventListener("click", () => {
          const latestDoc = this.opts.getDoc();
          const latestRel = latestDoc.relations?.find(r => r.id === targetRelId);
          if (!latestRel) return;
          this.opts.onCommitDoc(
            updateRelation(latestDoc, targetRelId, {
              bidirectional: !latestRel.bidirectional,
            }),
            this.opts.getSelectedIds()
          );
        });
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "folio-mm-btn folio-mm-btn--sm folio-mm-btn--danger";
        delBtn.textContent = mmText("删除关联线", "Delete relation", locale);
        delBtn.addEventListener("click", () => {
          this.opts.onCommitDoc(
            deleteRelation(this.opts.getDoc(), targetRelId),
            this.opts.getSelectedIds()
          );
        });
        row.append(biBtn, delBtn);
        f.append(lbl, input, row);
        this.bodyEl.appendChild(f);
      }
    }

    if (sumId) {
      const sum = doc.summaries?.find(s => s.id === sumId);
      if (sum) {
        hasAny = true;
        const targetSumId = sum.id;
        const f = document.createElement("div");
        f.className = "folio-mm-field";
        const lbl = document.createElement("span");
        lbl.className = "folio-mm-field-label";
        lbl.textContent = mmText("选中概要", "Selected summary", locale);
        const input = document.createElement("input");
        input.type = "text";
        input.className = "folio-mm-input";
        input.value = sum.label;
        input.addEventListener("change", () => {
          this.opts.onCommitDoc(
            updateSummary(this.opts.getDoc(), targetSumId, {
              label: input.value.trim() || mmText("概要", "Summary", locale),
            }),
            this.opts.getSelectedIds()
          );
        });
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "folio-mm-btn folio-mm-btn--sm folio-mm-btn--danger";
        delBtn.textContent = mmText("删除概要", "Delete summary", locale);
        delBtn.addEventListener("click", () => {
          this.opts.onCommitDoc(
            deleteSummary(this.opts.getDoc(), targetSumId),
            this.opts.getSelectedIds()
          );
        });
        f.append(lbl, input, delBtn);
        this.bodyEl.appendChild(f);
      }
    }

    if (bndId) {
      const bnd = doc.boundaries?.find(b => b.id === bndId);
      if (bnd) {
        hasAny = true;
        const targetBndId = bnd.id;
        const f = document.createElement("div");
        f.className = "folio-mm-field";
        const lbl = document.createElement("span");
        lbl.className = "folio-mm-field-label";
        lbl.textContent = mmText("选中外框", "Selected boundary", locale);
        const input = document.createElement("input");
        input.type = "text";
        input.className = "folio-mm-input";
        input.placeholder = mmText("外框标题…", "Boundary title…", locale);
        input.value = bnd.label ?? "";
        input.addEventListener("change", () => {
          this.opts.onCommitDoc(
            updateBoundary(this.opts.getDoc(), targetBndId, {
              label: input.value.trim() || undefined,
            }),
            this.opts.getSelectedIds()
          );
        });
        const row = document.createElement("div");
        row.className = "folio-mm-field-row";
        const dashBtn = document.createElement("button");
        dashBtn.type = "button";
        dashBtn.className = "folio-mm-btn folio-mm-btn--sm";
        dashBtn.setAttribute("aria-pressed", String(Boolean(bnd.style?.dash)));
        dashBtn.textContent = mmText("虚线边框", "Dashed border", locale);
        dashBtn.addEventListener("click", () => {
          const latestDoc = this.opts.getDoc();
          const latestBnd = latestDoc.boundaries?.find(b => b.id === targetBndId);
          if (!latestBnd) return;
          this.opts.onCommitDoc(
            updateBoundary(latestDoc, targetBndId, {
              style: { ...(latestBnd.style ?? {}), dash: !latestBnd.style?.dash },
            }),
            this.opts.getSelectedIds()
          );
        });
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "folio-mm-btn folio-mm-btn--sm folio-mm-btn--danger";
        delBtn.textContent = mmText("删除外框", "Delete boundary", locale);
        delBtn.addEventListener("click", () => {
          this.opts.onCommitDoc(
            deleteBoundary(this.opts.getDoc(), targetBndId),
            this.opts.getSelectedIds()
          );
        });
        row.append(dashBtn, delBtn);
        f.append(lbl, input, row);
        this.bodyEl.appendChild(f);
      }
    }

    if (!hasAny) {
      const hint = document.createElement("p");
      hint.className = "folio-mm-empty-hint";
      hint.textContent = mmText(
        "点击画布上的关联线、概要或外框，或通过顶部工具栏为选中节点添加。",
        "Click a relation, summary, or boundary on the canvas, or add one from the toolbar.",
        locale
      );
      this.bodyEl.appendChild(hint);
    }
  }
}
