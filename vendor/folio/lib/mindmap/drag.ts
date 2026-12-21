import { detectMindMapLocale, mmText } from "./i18n.js";
import {
  attachFloatingToNode,
  cloneDoc,
  detachToFloating,
  findNode,
  isDescendant,
  moveNodes,
  updateRelation,
} from "./operations.js";
import type { MindMapPanZoomApi } from "./pan-zoom.js";
import type { LayoutResult, MindMapDocument, NodeBox, RelationLayout } from "./types.js";

export interface MindMapDragOptions {
  stage: HTMLElement;
  svg: SVGSVGElement;
  editable: boolean;
  panZoom: MindMapPanZoomApi;
  getDoc: () => MindMapDocument;
  getLayout: () => LayoutResult | null;
  getSelectedIds: () => string[];
  getSelectedRelationId?: () => string | null;
  isMultiSelectMode: () => boolean;
  isSpaceHeld: () => boolean;
  onSelectNodes: (ids: string[]) => void;
  onPreviewDoc: (doc: MindMapDocument) => void;
  onCommitDoc: (doc: MindMapDocument, selectedIds?: string[]) => void;
  onMobileLongPressMenu?: (nodeId: string, clientX: number, clientY: number) => void;
}

type DropPos = "before" | "in" | "after";

function worldToStageCoords(
  stage: HTMLElement,
  svg: SVGSVGElement,
  panZoom: MindMapPanZoomApi,
  wx: number,
  wy: number
): { x: number; y: number } {
  const t = panZoom.getTransform();
  const svgRect = svg.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const sx = wx * t.scale + t.x;
  const sy = wy * t.scale + t.y;
  return {
    x: svgRect.left - stageRect.left + sx,
    y: svgRect.top - stageRect.top + sy,
  };
}

export class MindMapInteractionController {
  private readonly opts: MindMapDragOptions;
  private readonly marqueeEl: HTMLElement;
  private readonly ghostEl: HTMLElement;
  private readonly dropLineEl: HTMLElement;
  private readonly handle1El: HTMLButtonElement;
  private readonly handle2El: HTMLButtonElement;

  private activeMode:
    | null
    | {
        kind: "node-drag";
        pointerId: number;
        nodeId: string;
        isFloating: boolean;
        startClientX: number;
        startClientY: number;
        startWorldX: number;
        startWorldY: number;
        initFloatingX: number;
        initFloatingY: number;
        started: boolean;
        altDetach: boolean;
        dropTarget: { id: string; pos: DropPos } | null;
        lastClientX: number;
        lastClientY: number;
      }
    | {
        kind: "marquee";
        pointerId: number;
        startX: number;
        startY: number;
        baseSelection: string[];
      }
    | {
        kind: "relation-handle";
        pointerId: number;
        relationId: string;
        which: 1 | 2;
        startWorldX: number;
        startWorldY: number;
        initDelta: { x: number; y: number };
        moved: boolean;
        latestDoc: MindMapDocument | null;
      } = null;

  private touchTimer: number | null = null;
  private touchPending: {
    pointerId: number;
    nodeId: string;
    isFloating: boolean;
    startClientX: number;
    startClientY: number;
    longPressed: boolean;
  } | null = null;

  private edgePanRaf = 0;

  constructor(options: MindMapDragOptions) {
    this.opts = options;

    this.marqueeEl = document.createElement("div");
    this.marqueeEl.className = "folio-mm-marquee";
    this.marqueeEl.hidden = true;

    this.ghostEl = document.createElement("div");
    this.ghostEl.className = "folio-mm-drag-ghost";
    this.ghostEl.hidden = true;

    this.dropLineEl = document.createElement("div");
    this.dropLineEl.className = "folio-mm-drop-line";
    this.dropLineEl.hidden = true;

    this.handle1El = this.createHandleButton(1);
    this.handle2El = this.createHandleButton(2);

    this.opts.stage.append(this.marqueeEl, this.dropLineEl, this.handle1El, this.handle2El);
    document.body.appendChild(this.ghostEl);

    this.opts.stage.addEventListener("pointerdown", this.handleStagePointerDown);
    window.addEventListener("pointermove", this.handlePointerMove);
    window.addEventListener("pointerup", this.handlePointerUp);
    window.addEventListener("pointercancel", this.handlePointerUp);
  }

  private createHandleButton(which: 1 | 2): HTMLButtonElement {
    const locale = detectMindMapLocale();
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "folio-mm-rel-handle";
    btn.hidden = true;
    btn.setAttribute(
      "aria-label",
      mmText(`调节关联线控制点 ${which}`, `Adjust relation handle ${which}`, locale)
    );
    btn.style.position = "absolute";
    btn.style.zIndex = "20";
    btn.style.width = "12px";
    btn.style.height = "12px";
    btn.style.padding = "0";
    btn.style.borderRadius = "9999px";
    btn.style.border = "2px solid var(--sl-color-accent)";
    btn.style.background = "var(--sl-color-bg)";
    btn.style.cursor = "grab";
    btn.style.transform = "translate(-50%, -50%)";

    btn.addEventListener("pointerdown", e => {
      if (!this.opts.editable || e.button !== 0) return;
      const relId = this.opts.getSelectedRelationId?.();
      if (!relId) return;
      const doc = this.opts.getDoc();
      const rel = doc.relations?.find(r => r.id === relId);
      if (!rel) return;

      e.stopPropagation();
      e.preventDefault();
      const w = this.opts.panZoom.screenToWorld(e.clientX, e.clientY);
      const initDelta =
        which === 1
          ? { x: rel.delta1?.x ?? 0, y: rel.delta1?.y ?? 0 }
          : { x: rel.delta2?.x ?? 0, y: rel.delta2?.y ?? 0 };
      this.activeMode = {
        kind: "relation-handle",
        pointerId: e.pointerId,
        relationId: relId,
        which,
        startWorldX: w.x,
        startWorldY: w.y,
        initDelta,
        moved: false,
        latestDoc: null,
      };
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    });

    return btn;
  }

  public syncRelationHandles(): void {
    const relId = this.opts.editable ? this.opts.getSelectedRelationId?.() : null;
    const layout = this.opts.getLayout();
    const rel: RelationLayout | undefined =
      relId && layout ? layout.relations.find(r => r.relation.id === relId) : undefined;
    if (!rel) {
      this.handle1El.hidden = true;
      this.handle2El.hidden = true;
      return;
    }

    const p1 = worldToStageCoords(
      this.opts.stage,
      this.opts.svg,
      this.opts.panZoom,
      rel.c1X,
      rel.c1Y
    );
    const p2 = worldToStageCoords(
      this.opts.stage,
      this.opts.svg,
      this.opts.panZoom,
      rel.c2X,
      rel.c2Y
    );

    this.handle1El.hidden = false;
    this.handle1El.style.left = `${p1.x}px`;
    this.handle1El.style.top = `${p1.y}px`;

    this.handle2El.hidden = false;
    this.handle2El.style.left = `${p2.x}px`;
    this.handle2El.style.top = `${p2.y}px`;
  }

  public shouldAllowPanStart(e: PointerEvent): boolean {
    if (e.pointerType === "mouse" && e.button === 1) return true;
    if (this.opts.isSpaceHeld()) return true;
    const target = e.target as Element | null;
    if (
      target?.closest(
        "[data-mm-node-id], [data-mm-collapse], [data-mm-link], [data-mm-note], .folio-mm-rel-handle"
      )
    ) {
      return false;
    }
    if (this.opts.editable && e.button === 0) {
      if (e.pointerType === "mouse" || this.opts.isMultiSelectMode()) {
        return false;
      }
    }
    return true;
  }

  private clearTouchTimer(): void {
    if (this.touchTimer !== null) {
      window.clearTimeout(this.touchTimer);
      this.touchTimer = null;
    }
  }

  private handleStagePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (this.opts.isSpaceHeld()) return;

    const target = e.target as Element | null;
    if (
      target?.closest(
        "[data-mm-collapse], [data-mm-link], [data-mm-note], .folio-mm-rel-handle, .folio-mm-floating-editor, .folio-mm-search-bar"
      )
    ) {
      return;
    }

    const nodeEl = target?.closest<SVGGElement>("g[data-mm-node-id]");
    if (nodeEl) {
      const nodeId = nodeEl.getAttribute("data-mm-node-id");
      if (!nodeId) return;

      if (e.pointerType !== "mouse") {
        this.clearTouchTimer();
        const isFloating = nodeEl.getAttribute("data-mm-floating") === "1";
        this.touchPending = {
          pointerId: e.pointerId,
          nodeId,
          isFloating,
          startClientX: e.clientX,
          startClientY: e.clientY,
          longPressed: false,
        };
        this.touchTimer = window.setTimeout(() => {
          if (!this.touchPending || this.touchPending.pointerId !== e.pointerId) {
            return;
          }
          this.touchPending.longPressed = true;
          try {
            navigator.vibrate?.(12);
          } catch {
            // ignore
          }
          if (this.opts.editable) {
            const doc = this.opts.getDoc();
            if (nodeId !== doc.root.id) {
              const node = findNode(doc, nodeId);
              this.ghostEl.textContent = node?.topic || mmText("节点", "Node");
              this.ghostEl.style.left = `${this.touchPending.startClientX + 12}px`;
              this.ghostEl.style.top = `${this.touchPending.startClientY + 12}px`;
              this.ghostEl.hidden = false;
            }
          }
        }, 450);
        return;
      }

      if (!this.opts.editable) return;
      const doc = this.opts.getDoc();
      const isFloating = nodeEl.getAttribute("data-mm-floating") === "1";
      if (nodeId === doc.root.id && !isFloating) return;

      const fn = isFloating ? doc.floatingNodes?.find(f => f.id === nodeId) : undefined;
      const w = this.opts.panZoom.screenToWorld(e.clientX, e.clientY);

      this.activeMode = {
        kind: "node-drag",
        pointerId: e.pointerId,
        nodeId,
        isFloating,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: w.x,
        startWorldY: w.y,
        initFloatingX: fn?.x ?? 0,
        initFloatingY: fn?.y ?? 0,
        started: false,
        altDetach: e.altKey && !isFloating,
        dropTarget: null,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
      };
      return;
    }

    if (this.opts.editable && (e.pointerType === "mouse" || this.opts.isMultiSelectMode())) {
      const rect = this.opts.stage.getBoundingClientRect();
      this.activeMode = {
        kind: "marquee",
        pointerId: e.pointerId,
        startX: e.clientX - rect.left,
        startY: e.clientY - rect.top,
        baseSelection: e.shiftKey ? [...this.opts.getSelectedIds()] : [],
      };
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.touchPending && this.touchPending.pointerId === e.pointerId) {
      const dist = Math.hypot(
        e.clientX - this.touchPending.startClientX,
        e.clientY - this.touchPending.startClientY
      );
      if (!this.touchPending.longPressed && dist > 8) {
        this.clearTouchTimer();
        this.touchPending = null;
        return;
      }
      if (this.touchPending.longPressed && dist > 8 && this.opts.editable) {
        const pending = this.touchPending;
        this.touchPending = null;
        const doc = this.opts.getDoc();
        if (pending.nodeId !== doc.root.id) {
          const fn = pending.isFloating
            ? doc.floatingNodes?.find(f => f.id === pending.nodeId)
            : undefined;
          const w = this.opts.panZoom.screenToWorld(pending.startClientX, pending.startClientY);
          this.activeMode = {
            kind: "node-drag",
            pointerId: e.pointerId,
            nodeId: pending.nodeId,
            isFloating: pending.isFloating,
            startClientX: pending.startClientX,
            startClientY: pending.startClientY,
            startWorldX: w.x,
            startWorldY: w.y,
            initFloatingX: fn?.x ?? 0,
            initFloatingY: fn?.y ?? 0,
            started: true,
            altDetach: false,
            dropTarget: null,
            lastClientX: e.clientX,
            lastClientY: e.clientY,
          };
        }
      }
    }

    if (!this.activeMode || this.activeMode.pointerId !== e.pointerId) return;

    if (this.activeMode.kind === "relation-handle") {
      const w = this.opts.panZoom.screenToWorld(e.clientX, e.clientY);
      const dx = w.x - this.activeMode.startWorldX;
      const dy = w.y - this.activeMode.startWorldY;
      if (Math.hypot(dx, dy) > 1) {
        this.activeMode.moved = true;
      }
      const nextDelta = {
        x: Math.round(this.activeMode.initDelta.x + dx),
        y: Math.round(this.activeMode.initDelta.y + dy),
      };
      const patch = this.activeMode.which === 1 ? { delta1: nextDelta } : { delta2: nextDelta };
      const nextDoc = updateRelation(this.opts.getDoc(), this.activeMode.relationId, patch);
      this.activeMode.latestDoc = nextDoc;
      this.opts.onPreviewDoc(nextDoc);
      return;
    }

    if (this.activeMode.kind === "marquee") {
      const rect = this.opts.stage.getBoundingClientRect();
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;
      const x1 = Math.min(this.activeMode.startX, curX);
      const y1 = Math.min(this.activeMode.startY, curY);
      const w = Math.abs(curX - this.activeMode.startX);
      const h = Math.abs(curY - this.activeMode.startY);
      if (w < 4 && h < 4) return;

      this.marqueeEl.hidden = false;
      this.marqueeEl.style.left = `${x1}px`;
      this.marqueeEl.style.top = `${y1}px`;
      this.marqueeEl.style.width = `${w}px`;
      this.marqueeEl.style.height = `${h}px`;

      const p1 = this.opts.panZoom.screenToWorld(rect.left + x1, rect.top + y1);
      const p2 = this.opts.panZoom.screenToWorld(rect.left + x1 + w, rect.top + y1 + h);
      const wxMin = Math.min(p1.x, p2.x);
      const wxMax = Math.max(p1.x, p2.x);
      const wyMin = Math.min(p1.y, p2.y);
      const wyMax = Math.max(p1.y, p2.y);

      const layout = this.opts.getLayout();
      if (layout) {
        const hits = new Set(this.activeMode.baseSelection);
        for (const box of layout.nodes) {
          const overlaps =
            box.x < wxMax &&
            box.x + box.width > wxMin &&
            box.y < wyMax &&
            box.y + box.height > wyMin;
          if (overlaps) hits.add(box.id);
        }
        this.opts.onSelectNodes(Array.from(hits));
      }
      return;
    }

    if (this.activeMode.kind === "node-drag") {
      this.activeMode.lastClientX = e.clientX;
      this.activeMode.lastClientY = e.clientY;
      const dist = Math.hypot(
        e.clientX - this.activeMode.startClientX,
        e.clientY - this.activeMode.startClientY
      );
      if (!this.activeMode.started) {
        if (dist < 6) return;
        this.activeMode.started = true;
        const node = findNode(this.opts.getDoc(), this.activeMode.nodeId);
        const label = node?.topic || mmText("节点", "Node");
        this.ghostEl.textContent = this.activeMode.altDetach
          ? `${mmText("脱离为自由节点：", "Detach floating: ")}${label}`
          : label;
        this.ghostEl.hidden = false;
        this.startEdgePanLoop();
      }

      this.activeMode.altDetach = e.altKey && !this.activeMode.isFloating;
      this.ghostEl.style.left = `${e.clientX + 14}px`;
      this.ghostEl.style.top = `${e.clientY + 14}px`;

      if (this.activeMode.altDetach) {
        this.activeMode.dropTarget = null;
        this.dropLineEl.hidden = true;
        return;
      }

      this.updateNodeDropTarget(e.clientX, e.clientY);
    }
  };

  private updateNodeDropTarget(clientX: number, clientY: number): void {
    if (!this.activeMode || this.activeMode.kind !== "node-drag") return;
    const layout = this.opts.getLayout();
    const doc = this.opts.getDoc();
    if (!layout) return;

    const w = this.opts.panZoom.screenToWorld(clientX, clientY);
    const draggedNode = findNode(doc, this.activeMode.nodeId);

    let hit: NodeBox | null = null;
    for (const box of layout.nodes) {
      if (box.id === this.activeMode.nodeId) continue;
      if (draggedNode && isDescendant(draggedNode, box.id)) continue;
      const pad = 10;
      if (
        w.x >= box.x - pad &&
        w.x <= box.x + box.width + pad &&
        w.y >= box.y - pad &&
        w.y <= box.y + box.height + pad
      ) {
        hit = box;
        break;
      }
    }

    if (!hit) {
      this.activeMode.dropTarget = null;
      this.dropLineEl.hidden = true;
      return;
    }

    const isRootTarget = hit.id === doc.root.id && !hit.isFloating;
    let pos: DropPos = "in";
    if (!isRootTarget && !hit.isFloating) {
      const relY = (w.y - hit.y) / Math.max(1, hit.height);
      if (relY < 0.28) pos = "before";
      else if (relY > 0.72) pos = "after";
    }

    this.activeMode.dropTarget = { id: hit.id, pos };

    const tl = worldToStageCoords(this.opts.stage, this.opts.svg, this.opts.panZoom, hit.x, hit.y);
    const br = worldToStageCoords(
      this.opts.stage,
      this.opts.svg,
      this.opts.panZoom,
      hit.x + hit.width,
      hit.y + hit.height
    );
    const bw = Math.max(16, br.x - tl.x);
    const bh = Math.max(12, br.y - tl.y);

    this.dropLineEl.hidden = false;
    if (pos === "in") {
      this.dropLineEl.className = "folio-mm-drop-line folio-mm-drop-line--in";
      this.dropLineEl.style.left = `${tl.x - 3}px`;
      this.dropLineEl.style.top = `${tl.y - 3}px`;
      this.dropLineEl.style.width = `${bw + 6}px`;
      this.dropLineEl.style.height = `${bh + 6}px`;
    } else {
      this.dropLineEl.className = "folio-mm-drop-line";
      this.dropLineEl.style.left = `${tl.x}px`;
      this.dropLineEl.style.top = pos === "before" ? `${tl.y - 4}px` : `${br.y + 2}px`;
      this.dropLineEl.style.width = `${bw}px`;
      this.dropLineEl.style.height = "3px";
    }
  }

  private startEdgePanLoop(): void {
    if (this.edgePanRaf) return;
    const step = () => {
      if (!this.activeMode || this.activeMode.kind !== "node-drag") {
        this.edgePanRaf = 0;
        return;
      }
      const rect = this.opts.stage.getBoundingClientRect();
      const margin = 36;
      const speed = 10;
      let dx = 0;
      let dy = 0;
      if (this.activeMode.lastClientX < rect.left + margin) dx = speed;
      else if (this.activeMode.lastClientX > rect.right - margin) dx = -speed;
      if (this.activeMode.lastClientY < rect.top + margin) dy = speed;
      else if (this.activeMode.lastClientY > rect.bottom - margin) dy = -speed;

      if (dx !== 0 || dy !== 0) {
        const t = this.opts.panZoom.getTransform();
        this.opts.panZoom.setTransform({ x: t.x + dx, y: t.y + dy });
        this.updateNodeDropTarget(this.activeMode.lastClientX, this.activeMode.lastClientY);
      }
      this.edgePanRaf = window.requestAnimationFrame(step);
    };
    this.edgePanRaf = window.requestAnimationFrame(step);
  }

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.touchPending && this.touchPending.pointerId === e.pointerId) {
      const wasLongPress = this.touchPending.longPressed;
      const pendingNodeId = this.touchPending.nodeId;
      this.clearTouchTimer();
      this.touchPending = null;
      this.ghostEl.hidden = true;
      if (wasLongPress) {
        this.opts.onMobileLongPressMenu?.(pendingNodeId, e.clientX, e.clientY);
      }
    }

    if (!this.activeMode || this.activeMode.pointerId !== e.pointerId) return;
    const mode = this.activeMode;
    this.activeMode = null;

    if (this.edgePanRaf) {
      window.cancelAnimationFrame(this.edgePanRaf);
      this.edgePanRaf = 0;
    }

    this.marqueeEl.hidden = true;
    this.ghostEl.hidden = true;
    this.dropLineEl.hidden = true;

    if (mode.kind === "relation-handle") {
      if (mode.moved && mode.latestDoc) {
        this.opts.onCommitDoc(mode.latestDoc, this.opts.getSelectedIds());
      }
      return;
    }

    if (mode.kind === "node-drag" && mode.started) {
      const doc = this.opts.getDoc();
      const endWorld = this.opts.panZoom.screenToWorld(e.clientX, e.clientY);

      if (mode.altDetach) {
        const next = detachToFloating(
          doc,
          mode.nodeId,
          Math.round(endWorld.x),
          Math.round(endWorld.y)
        );
        this.opts.onCommitDoc(next, [mode.nodeId]);
        return;
      }

      if (mode.dropTarget) {
        if (mode.isFloating && mode.dropTarget.pos === "in") {
          const next = attachFloatingToNode(doc, mode.nodeId, mode.dropTarget.id);
          this.opts.onCommitDoc(next, [mode.nodeId]);
          return;
        }
        const selected = this.opts.getSelectedIds();
        const moveIds = selected.includes(mode.nodeId) ? selected : [mode.nodeId];
        const next = moveNodes(doc, moveIds, mode.dropTarget.id, mode.dropTarget.pos);
        this.opts.onCommitDoc(next, [mode.nodeId]);
        return;
      }

      if (mode.isFloating) {
        const dx = endWorld.x - mode.startWorldX;
        const dy = endWorld.y - mode.startWorldY;
        const next = cloneDoc(doc);
        const fn = next.floatingNodes?.find(f => f.id === mode.nodeId);
        if (fn) {
          fn.x = Math.round(mode.initFloatingX + dx);
          fn.y = Math.round(mode.initFloatingY + dy);
          this.opts.onCommitDoc(next, [mode.nodeId]);
        }
      }
    }
  };

  public dispose(): void {
    this.clearTouchTimer();
    if (this.edgePanRaf) window.cancelAnimationFrame(this.edgePanRaf);
    this.opts.stage.removeEventListener("pointerdown", this.handleStagePointerDown);
    window.removeEventListener("pointermove", this.handlePointerMove);
    window.removeEventListener("pointerup", this.handlePointerUp);
    window.removeEventListener("pointercancel", this.handlePointerUp);
    this.marqueeEl.remove();
    this.ghostEl.remove();
    this.dropLineEl.remove();
    this.handle1El.remove();
    this.handle2El.remove();
  }
}
