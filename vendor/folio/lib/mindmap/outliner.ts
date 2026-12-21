import { type FolioIconName, iconHref } from "../../assets/icons/index.js";
import { detectMindMapLocale, mmText } from "./i18n.js";
import {
  addChildNode,
  addSiblingNode,
  deleteNodes,
  findNode,
  findNodeParent,
  isDescendant,
  moveNodes,
  setNodeExpanded,
  updateNode,
} from "./operations.js";
import type { MindMapDocument, MindMapNode } from "./types.js";

export interface MindMapOutlinerOptions {
  container: HTMLElement;
  editable: boolean;
  getDoc: () => MindMapDocument;
  getSelectedIds: () => string[];
  onSelectNode: (nodeId: string, reveal?: boolean) => void;
  onCommitDoc: (nextDoc: MindMapDocument, nextSelectedIds?: string[]) => void;
  onStartCanvasEdit?: (nodeId: string) => void;
}

type DropPosition = "before" | "in" | "after";

function createSvgIcon(name: FolioIconName, size = 14): SVGSVGElement {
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

const BRANCH_FALLBACK_COLORS = [
  "#5064a5",
  "#3d9ac2",
  "#5c9945",
  "#c2851a",
  "#d94168",
  "#9d5ec4",
  "#2e7d6b",
  "#b55d35",
];

function formatBadgeIcon(token: string): string {
  if (token.startsWith("emoji:")) return token.slice(6);
  if (token.startsWith("priority:")) return `P${token.slice(9)}`;
  if (token.startsWith("progress:")) return `${token.slice(9)}%`;
  if (token.startsWith("flag:")) return "⚑";
  if (token.startsWith("star:")) return "★";
  return token;
}

export class MindMapOutliner {
  private readonly opts: MindMapOutlinerOptions;
  private readonly listHost: HTMLElement;
  private editingId: string | null = null;
  private draggingId: string | null = null;
  private dropTarget: { id: string; pos: DropPosition } | null = null;

  constructor(options: MindMapOutlinerOptions) {
    this.opts = options;
    this.listHost = document.createElement("div");
    this.listHost.className = "folio-mm-outline-host";
    this.opts.container.replaceChildren(this.listHost);

    this.opts.container.addEventListener("keydown", this.onKeyDown);
    this.render();
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.opts.editable) return;
    if (this.editingId || e.isComposing || e.key === "Process") return;
    const target = e.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      return;
    }
    const selected = this.opts.getSelectedIds();
    const activeId = selected[0];
    if (!activeId) return;

    const locale = detectMindMapLocale();
    const newTopicLabel = mmText("新主题", "New Topic", locale);

    if (e.key === "F2") {
      e.preventDefault();
      this.startInlineEdit(activeId);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const doc = this.opts.getDoc();
      const res =
        activeId === doc.root.id
          ? addChildNode(doc, activeId, { topic: newTopicLabel })
          : addSiblingNode(doc, activeId, { topic: newTopicLabel }, "after");
      this.opts.onCommitDoc(res.doc, [res.nodeId]);
      this.startInlineEdit(res.nodeId);
    } else if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      const doc = this.opts.getDoc();
      const res = addChildNode(doc, activeId, { topic: newTopicLabel });
      this.opts.onCommitDoc(res.doc, [res.nodeId]);
      this.startInlineEdit(res.nodeId);
    } else if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      this.promoteNode(activeId);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      const doc = this.opts.getDoc();
      if (activeId !== doc.root.id) {
        e.preventDefault();
        const info = findNodeParent(doc, activeId);
        const fallbackId = info?.parent?.id ?? doc.root.id;
        const next = deleteNodes(doc, [activeId]);
        this.opts.onCommitDoc(next, [fallbackId]);
      }
    }
  };

  public render(): void {
    const locale = detectMindMapLocale();
    const scrollTop = this.opts.container.scrollTop;
    const doc = this.opts.getDoc();
    const selectedSet = new Set(this.opts.getSelectedIds());

    const ul = document.createElement("ul");
    ul.className = "folio-mm-outline-list";
    ul.setAttribute("role", "tree");

    ul.appendChild(this.buildNodeItem(doc.root, 0, 0, selectedSet));

    if (doc.floatingNodes && doc.floatingNodes.length > 0) {
      const label = document.createElement("li");
      label.className = "folio-mm-menu__section";
      label.textContent = mmText("自由节点", "Floating nodes", locale);
      ul.appendChild(label);

      doc.floatingNodes.forEach((fn, idx) => {
        ul.appendChild(this.buildNodeItem(fn, 1, idx, selectedSet));
      });
    }

    this.listHost.replaceChildren(ul);
    this.opts.container.scrollTop = scrollTop;

    if (this.editingId) {
      const input = this.listHost.querySelector<HTMLInputElement>(
        `[data-outline-id="${CSS.escape(this.editingId)}"] .folio-mm-outline-input`
      );
      if (input) {
        input.focus();
        input.select();
      }
    }
  }

  public startInlineEdit(nodeId: string): void {
    if (!this.opts.editable) return;
    this.editingId = nodeId;
    this.render();
  }

  public focusNode(nodeId: string): void {
    const row = this.listHost.querySelector<HTMLElement>(
      `.folio-mm-outline-row[data-outline-id="${CSS.escape(nodeId)}"]`
    );
    row?.scrollIntoView({ block: "nearest" });
  }

  private promoteNode(nodeId: string): void {
    const doc = this.opts.getDoc();
    if (nodeId === doc.root.id) return;
    const info = findNodeParent(doc, nodeId);
    if (!info || !info.parent || info.parent.id === doc.root.id) return;
    const next = moveNodes(doc, [nodeId], info.parent.id, "after");
    this.opts.onCommitDoc(next, [nodeId]);
  }

  private indentNode(nodeId: string): boolean {
    const doc = this.opts.getDoc();
    if (nodeId === doc.root.id) return false;
    const info = findNodeParent(doc, nodeId);
    if (!info || !info.parent || !info.parent.children || info.index <= 0) {
      return false;
    }
    const prevSibling = info.parent.children[info.index - 1];
    if (!prevSibling) return false;
    const next = moveNodes(doc, [nodeId], prevSibling.id, "in");
    this.opts.onCommitDoc(next, [nodeId]);
    return true;
  }

  private buildNodeItem(
    node: MindMapNode,
    depth: number,
    branchIdx: number,
    selectedSet: Set<string>
  ): HTMLLIElement {
    const locale = detectMindMapLocale();
    const li = document.createElement("li");
    li.className = "folio-mm-outline-item";
    li.setAttribute("role", "treeitem");

    const hasChildren = Boolean(node.children && node.children.length > 0);
    const expanded = node.expanded !== false;
    if (hasChildren) {
      li.setAttribute("aria-expanded", expanded ? "true" : "false");
    }

    const row = document.createElement("div");
    row.className = "folio-mm-outline-row";
    if (selectedSet.has(node.id)) row.classList.add("is-selected");
    row.dataset.outlineId = node.id;
    row.tabIndex = 0;

    const doc = this.opts.getDoc();
    const isRoot = node.id === doc.root.id;
    if (this.opts.editable && !isRoot) {
      row.draggable = true;
    }

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = hasChildren
      ? "folio-mm-outline-toggle"
      : "folio-mm-outline-toggle folio-mm-outline-toggle--leaf";
    toggleBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
    toggleBtn.setAttribute(
      "aria-label",
      expanded
        ? mmText("收起子节点", "Collapse children", locale)
        : mmText("展开子节点", "Expand children", locale)
    );
    toggleBtn.tabIndex = -1;
    toggleBtn.appendChild(createSvgIcon("chevron-down", 12));
    if (hasChildren) {
      toggleBtn.addEventListener("click", e => {
        e.stopPropagation();
        const curDoc = this.opts.getDoc();
        const nextDoc = setNodeExpanded(curDoc, node.id, !expanded);
        this.opts.onCommitDoc(nextDoc, [node.id]);
      });
    }
    row.appendChild(toggleBtn);

    const dot = document.createElement("span");
    dot.className = "folio-mm-outline-dot";
    dot.style.background =
      node.style?.branchColor ??
      node.style?.borderColor ??
      BRANCH_FALLBACK_COLORS[branchIdx % BRANCH_FALLBACK_COLORS.length];
    row.appendChild(dot);

    if (this.editingId === node.id && this.opts.editable) {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "folio-mm-outline-input";
      input.value = node.topic;
      let finished = false;
      const untitled = mmText("未命名主题", "Untitled", locale);
      const newTopicLabel = mmText("新主题", "New Topic", locale);

      const commit = (action?: "sibling" | "indent" | "promote" | "child") => {
        if (finished) return;
        finished = true;
        this.editingId = null;
        const val = input.value.trim() || untitled;
        let curDoc = this.opts.getDoc();
        if (val !== node.topic) {
          curDoc = updateNode(curDoc, node.id, { topic: val });
        }
        if (action === "sibling") {
          const res =
            node.id === curDoc.root.id
              ? addChildNode(curDoc, node.id, { topic: newTopicLabel })
              : addSiblingNode(curDoc, node.id, { topic: newTopicLabel }, "after");
          this.opts.onCommitDoc(res.doc, [res.nodeId]);
          this.startInlineEdit(res.nodeId);
          return;
        }
        if (action === "indent") {
          this.opts.onCommitDoc(curDoc, [node.id]);
          if (!this.indentNode(node.id)) {
            const res = addChildNode(this.opts.getDoc(), node.id, {
              topic: newTopicLabel,
            });
            this.opts.onCommitDoc(res.doc, [res.nodeId]);
            this.startInlineEdit(res.nodeId);
          } else {
            this.startInlineEdit(node.id);
          }
          return;
        }
        if (action === "promote") {
          this.opts.onCommitDoc(curDoc, [node.id]);
          this.promoteNode(node.id);
          this.startInlineEdit(node.id);
          return;
        }
        this.opts.onCommitDoc(curDoc, [node.id]);
      };

      input.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.isComposing || e.key === "Process") return;
        if (e.key === "Enter") {
          e.preventDefault();
          commit("sibling");
        } else if (e.key === "Tab" && !e.shiftKey) {
          e.preventDefault();
          commit("indent");
        } else if (e.key === "Tab" && e.shiftKey) {
          e.preventDefault();
          commit("promote");
        } else if (e.key === "Escape") {
          e.preventDefault();
          finished = true;
          this.editingId = null;
          this.render();
        }
      });

      input.addEventListener("blur", () => commit());
      input.addEventListener("click", e => e.stopPropagation());
      row.appendChild(input);
    } else {
      const text = document.createElement("span");
      text.className = "folio-mm-outline-text";
      text.textContent = node.topic || mmText("未命名主题", "Untitled", locale);
      text.title = node.topic;
      row.appendChild(text);
    }

    const hasBadges =
      (node.icons && node.icons.length > 0) ||
      Boolean(node.note) ||
      Boolean(node.hyperlink) ||
      Boolean(node.image);
    if (hasBadges) {
      const badges = document.createElement("span");
      badges.className = "folio-mm-outline-badges";
      if (node.icons) {
        for (const ic of node.icons.slice(0, 2)) {
          const sp = document.createElement("span");
          sp.textContent = formatBadgeIcon(ic);
          badges.appendChild(sp);
        }
      }
      if (node.note) {
        badges.appendChild(createSvgIcon("mm-note", 12));
      }
      if (node.hyperlink) {
        badges.appendChild(createSvgIcon("mm-external", 12));
      }
      if (node.image) {
        badges.appendChild(createSvgIcon("mm-image", 12));
      }
      row.appendChild(badges);
    }

    row.addEventListener("click", () => {
      this.opts.onSelectNode(node.id, true);
    });

    row.addEventListener("dblclick", e => {
      e.stopPropagation();
      if (this.opts.editable) {
        this.startInlineEdit(node.id);
      } else {
        this.opts.onSelectNode(node.id, true);
      }
    });

    if (this.opts.editable) {
      this.attachRowDrag(row, node.id, isRoot);
    }

    li.appendChild(row);

    if (hasChildren && expanded && node.children) {
      const childrenUl = document.createElement("ul");
      childrenUl.className = "folio-mm-outline-children";
      childrenUl.setAttribute("role", "group");
      node.children.forEach((child, idx) => {
        childrenUl.appendChild(
          this.buildNodeItem(child, depth + 1, depth === 0 ? idx : branchIdx, selectedSet)
        );
      });
      li.appendChild(childrenUl);
    }

    return li;
  }

  private clearDropIndicators(): void {
    for (const el of this.listHost.querySelectorAll<HTMLElement>(
      ".is-drop-before, .is-drop-after, .is-drop-in"
    )) {
      el.classList.remove("is-drop-before", "is-drop-after", "is-drop-in");
    }
  }

  private attachRowDrag(row: HTMLElement, nodeId: string, isRoot: boolean): void {
    if (!isRoot) {
      row.addEventListener("dragstart", e => {
        this.draggingId = nodeId;
        e.dataTransfer?.setData("text/plain", nodeId);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      });

      row.addEventListener("dragend", () => {
        this.draggingId = null;
        this.dropTarget = null;
        this.clearDropIndicators();
      });
    }

    row.addEventListener("dragover", e => {
      const srcId = this.draggingId;
      if (!srcId || srcId === nodeId) return;
      const doc = this.opts.getDoc();
      const srcNode = findNode(doc, srcId);
      if (srcNode && isDescendant(srcNode, nodeId)) return;

      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";

      const rect = row.getBoundingClientRect();
      const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
      let pos: DropPosition = "in";
      if (!isRoot) {
        if (relY < 0.28) pos = "before";
        else if (relY > 0.72) pos = "after";
      }

      this.clearDropIndicators();
      row.classList.add(`is-drop-${pos}`);
      this.dropTarget = { id: nodeId, pos };
    });

    row.addEventListener("dragleave", () => {
      row.classList.remove("is-drop-before", "is-drop-after", "is-drop-in");
    });

    row.addEventListener("drop", e => {
      e.preventDefault();
      const srcId = this.draggingId;
      const target = this.dropTarget;
      this.draggingId = null;
      this.dropTarget = null;
      this.clearDropIndicators();
      if (!srcId || !target || srcId === target.id) return;

      const doc = this.opts.getDoc();
      const srcNode = findNode(doc, srcId);
      if (srcNode && isDescendant(srcNode, target.id)) return;

      const next = moveNodes(doc, [srcId], target.id, target.pos);
      this.opts.onCommitDoc(next, [srcId]);
    });
  }

  public dispose(): void {
    this.opts.container.removeEventListener("keydown", this.onKeyDown);
  }
}
