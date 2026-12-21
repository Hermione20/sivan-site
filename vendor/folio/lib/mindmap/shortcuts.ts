import { iconHref } from "../../assets/icons/index.js";
import { detectMindMapLocale, mmText } from "./i18n.js";
import type { LayoutResult, NodeBox } from "./types.js";

export interface ShortcutHandlers {
  editable: boolean;
  getLayout: () => LayoutResult | null;
  getSelectedIds: () => string[];
  onSelectNode: (nodeId: string) => void;
  onAddChild?: () => void;
  onAddSibling?: () => void;
  onEditNode?: () => void;
  onDeleteNodes?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onToggleSearch: () => void;
  onToggleExpandOrFit: () => void;
  onEscape?: () => void;
  shouldIgnoreSpace?: () => boolean;
}

interface ShortcutRow {
  zhAction: string;
  enAction: string;
  winKey: string;
  macKey: string;
  editOnly?: boolean;
}

const SHORTCUT_ROWS: ShortcutRow[] = [
  {
    zhAction: "新增子节点",
    enAction: "Add child node",
    winKey: "Tab",
    macKey: "Tab",
    editOnly: true,
  },
  {
    zhAction: "新增同级节点",
    enAction: "Add sibling node",
    winKey: "Enter",
    macKey: "Return",
    editOnly: true,
  },
  {
    zhAction: "编辑节点文本",
    enAction: "Edit node text",
    winKey: "F2 / Double-click",
    macKey: "F2 / Double-click",
    editOnly: true,
  },
  {
    zhAction: "删除选中节点",
    enAction: "Delete selected nodes",
    winKey: "Delete / Backspace",
    macKey: "Delete / ⌫",
    editOnly: true,
  },
  {
    zhAction: "脱离为自由节点",
    enAction: "Detach as floating node",
    winKey: "Alt + Drag",
    macKey: "Option + Drag",
    editOnly: true,
  },
  {
    zhAction: "撤销",
    enAction: "Undo",
    winKey: "Ctrl + Z",
    macKey: "⌘ + Z",
    editOnly: true,
  },
  {
    zhAction: "重做",
    enAction: "Redo",
    winKey: "Ctrl + Y / Ctrl + Shift + Z",
    macKey: "⌘ + Shift + Z",
    editOnly: true,
  },
  {
    zhAction: "展开 / 收起节点（或适应画布）",
    enAction: "Expand / collapse (or fit canvas)",
    winKey: "Space",
    macKey: "Space",
  },
  {
    zhAction: "切换选中相邻节点",
    enAction: "Navigate spatial neighbor",
    winKey: "↑ ↓ ← →",
    macKey: "↑ ↓ ← →",
  },
  {
    zhAction: "查找与替换",
    enAction: "Find & replace",
    winKey: "Ctrl + F",
    macKey: "⌘ + F",
  },
  {
    zhAction: "缩放 / 拖拽平移",
    enAction: "Zoom / Drag to pan",
    winKey: "Ctrl + Wheel / Drag",
    macKey: "Pinch / Drag",
  },
  {
    zhAction: "框选多选（编辑器）",
    enAction: "Marquee multi-select",
    winKey: "Drag on blank canvas",
    macKey: "Drag on blank canvas",
    editOnly: true,
  },
  {
    zhAction: "打开快捷键面板",
    enAction: "Open shortcuts help",
    winKey: "?",
    macKey: "?",
  },
];

function isTypingOrControlContext(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLButtonElement ||
    target instanceof HTMLAnchorElement ||
    (target as HTMLElement).isContentEditable
  ) {
    return true;
  }
  if (
    target.closest(
      '[role="menuitem"], [role="option"], [data-folio-select], .folio-mm-outliner, dialog[open]'
    )
  ) {
    return true;
  }
  return false;
}

function findSpatialNeighbor(
  layout: LayoutResult,
  currentId: string,
  dir: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"
): string | null {
  const cur = layout.nodeMap.get(currentId);
  if (!cur) return layout.nodes[0]?.id ?? null;

  const cx = cur.x + cur.width / 2;
  const cy = cur.y + cur.height / 2;

  let best: NodeBox | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of layout.nodes) {
    if (cand.id === currentId) continue;
    const nx = cand.x + cand.width / 2;
    const ny = cand.y + cand.height / 2;
    const dx = nx - cx;
    const dy = ny - cy;

    let primary = 0;
    let ortho = 0;
    if (dir === "ArrowRight") {
      if (dx <= 4) continue;
      primary = dx;
      ortho = Math.abs(dy);
    } else if (dir === "ArrowLeft") {
      if (dx >= -4) continue;
      primary = -dx;
      ortho = Math.abs(dy);
    } else if (dir === "ArrowDown") {
      if (dy <= 4) continue;
      primary = dy;
      ortho = Math.abs(dx);
    } else {
      if (dy >= -4) continue;
      primary = -dy;
      ortho = Math.abs(dx);
    }

    const score = primary + ortho * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best?.id ?? null;
}

export function createShortcutsDialog(editable: boolean): HTMLDialogElement {
  const locale = detectMindMapLocale();
  const dialog = document.createElement("dialog");
  dialog.className = "folio-mm-dialog";
  dialog.setAttribute("aria-label", mmText("快捷键说明", "Keyboard Shortcuts", locale));

  const wrap = document.createElement("div");
  wrap.className = "folio-mm-dialog__wrap";

  const head = document.createElement("div");
  head.className = "folio-mm-dialog__head";
  const title = document.createElement("h3");
  title.textContent = mmText("思维导图快捷键", "Mind Map Shortcuts", locale);
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "folio-mm-btn folio-mm-btn--icon folio-mm-btn--sm";
  closeBtn.setAttribute("aria-label", mmText("关闭", "Close", locale));
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", iconHref("close"));
  svg.appendChild(use);
  closeBtn.appendChild(svg);
  closeBtn.addEventListener("click", () => dialog.close());
  head.append(title, closeBtn);

  const body = document.createElement("div");
  body.className = "folio-mm-dialog__body";

  const grid = document.createElement("div");
  grid.className = "folio-mm-shortcut-grid";

  const h1 = document.createElement("div");
  h1.className = "folio-mm-shortcut-head";
  h1.textContent = mmText("操作", "Action", locale);
  const h2 = document.createElement("div");
  h2.className = "folio-mm-shortcut-head";
  h2.textContent = "Windows / Linux";
  const h3 = document.createElement("div");
  h3.className = "folio-mm-shortcut-head folio-mm-shortcut-col-mac";
  h3.textContent = "macOS";
  grid.append(h1, h2, h3);

  const rows = SHORTCUT_ROWS.filter(r => editable || !r.editOnly);
  for (const row of rows) {
    const labelEl = document.createElement("div");
    labelEl.textContent = locale === "zh" ? row.zhAction : row.enAction;

    const winEl = document.createElement("div");
    const winKbd = document.createElement("kbd");
    winKbd.className = "folio-mm-kbd";
    winKbd.textContent = row.winKey;
    winEl.appendChild(winKbd);

    const macEl = document.createElement("div");
    macEl.className = "folio-mm-shortcut-col-mac";
    const macKbd = document.createElement("kbd");
    macKbd.className = "folio-mm-kbd";
    macKbd.textContent = row.macKey;
    macEl.appendChild(macKbd);

    grid.append(labelEl, winEl, macEl);
  }

  body.appendChild(grid);
  wrap.append(head, body);
  dialog.appendChild(wrap);

  dialog.addEventListener("click", e => {
    if (e.target === dialog) dialog.close();
  });

  return dialog;
}

export function bindMindMapShortcuts(
  scope: HTMLElement,
  handlers: ShortcutHandlers,
  dialogHost: HTMLElement
): { openHelp: () => void; destroy: () => void } {
  const dialog = createShortcutsDialog(handlers.editable);
  dialogHost.appendChild(dialog);

  const openHelp = () => {
    if (!dialog.open) {
      dialog.showModal();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.key === "Process") return;
    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === "f") {
      e.preventDefault();
      handlers.onToggleSearch();
      return;
    }

    if (e.key === "Escape") {
      if (dialog.open) {
        dialog.close();
        return;
      }
      handlers.onEscape?.();
      return;
    }

    if (isTypingOrControlContext(e.target)) return;

    if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
      e.preventDefault();
      openHelp();
      return;
    }

    if (mod && handlers.editable) {
      const lower = e.key.toLowerCase();
      if (lower === "z" && !e.shiftKey) {
        e.preventDefault();
        handlers.onUndo?.();
        return;
      }
      if (lower === "y" || (lower === "z" && e.shiftKey)) {
        e.preventDefault();
        handlers.onRedo?.();
        return;
      }
    }

    if (e.key === " ") {
      if (e.repeat || handlers.shouldIgnoreSpace?.()) return;
      e.preventDefault();
      handlers.onToggleExpandOrFit();
      return;
    }

    if (
      e.key === "ArrowUp" ||
      e.key === "ArrowDown" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight"
    ) {
      const layout = handlers.getLayout();
      const selected = handlers.getSelectedIds();
      if (layout && selected.length > 0) {
        const nextId = findSpatialNeighbor(layout, selected[0], e.key);
        if (nextId) {
          e.preventDefault();
          handlers.onSelectNode(nextId);
        }
      }
      return;
    }

    if (!handlers.editable) return;

    if (e.key === "Tab") {
      e.preventDefault();
      handlers.onAddChild?.();
    } else if (e.key === "Enter") {
      e.preventDefault();
      handlers.onAddSibling?.();
    } else if (e.key === "F2") {
      e.preventDefault();
      handlers.onEditNode?.();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      handlers.onDeleteNodes?.();
    }
  };

  scope.addEventListener("keydown", onKeyDown);

  return {
    openHelp,
    destroy: () => {
      scope.removeEventListener("keydown", onKeyDown);
      dialog.remove();
    },
  };
}
