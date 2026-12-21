import type { LayoutBounds } from "./types.js";

export interface MindMapTransform {
  x: number;
  y: number;
  scale: number;
}

export interface MindMapPanZoomOptions {
  minZoom?: number;
  maxZoom?: number;
  zoomScaleSensitivity?: number;
  /**
   * - `"ctrl-zoom"`: Ctrl/Meta+wheel zooms; plain wheel scrolls the host document (prevents embedded scroll trap).
   * - `"pan-zoom"`: Ctrl/Meta+wheel zooms; plain wheel pans canvas (ideal for fullscreen workbench).
   * - `"zoom"`: plain wheel zooms directly (ideal for standalone offline HTML viewer).
   */
  wheelMode?: "ctrl-zoom" | "pan-zoom" | "zoom";
  canPanStart?: (e: PointerEvent) => boolean;
  onTransformChange?: (transform: MindMapTransform) => void;
}

export interface MindMapPanZoomApi {
  zoomIn(): void;
  zoomOut(): void;
  fit(bounds?: LayoutBounds, padding?: number): void;
  centerOn(worldX: number, worldY: number, targetScale?: number): void;
  zoomTo(scale: number, anchorClientX?: number, anchorClientY?: number): void;
  getTransform(): MindMapTransform;
  setTransform(next: Partial<MindMapTransform>): void;
  setWheelMode(mode: "ctrl-zoom" | "pan-zoom" | "zoom"): void;
  screenToWorld(clientX: number, clientY: number): { x: number; y: number };
  dispose(): void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function ensureViewportGroup(svg: SVGSVGElement): SVGGElement {
  const existing = svg.querySelector<SVGGElement>("g[data-mm-viewport]");
  if (existing) return existing;
  const g = document.createElementNS(SVG_NS, "g");
  g.setAttribute("data-mm-viewport", "");
  while (svg.firstChild) g.appendChild(svg.firstChild);
  svg.appendChild(g);
  return g;
}

function defaultCanPanStart(e: PointerEvent): boolean {
  if (e.pointerType === "mouse" && e.button === 1) return true;
  if (e.pointerType === "mouse" && e.button !== 0) return false;
  const target = e.target as Element | null;
  if (!target) return true;
  if (target.closest("[data-mm-node-id], [data-mm-collapse], [data-mm-link], [data-mm-note]")) {
    return false;
  }
  return true;
}

export function createMindMapPanZoom(
  viewport: HTMLElement,
  svg: SVGSVGElement,
  options: MindMapPanZoomOptions = {}
): MindMapPanZoomApi {
  const minZoom = options.minZoom ?? 0.15;
  const maxZoom = options.maxZoom ?? 4;
  const sensitivity = options.zoomScaleSensitivity ?? 0.2;
  let wheelMode = options.wheelMode ?? "pan-zoom";
  const canPanStart = options.canPanStart ?? defaultCanPanStart;
  const onTransformChange = options.onTransformChange;

  const g = ensureViewportGroup(svg);
  const transform: MindMapTransform = { x: 0, y: 0, scale: 1 };

  let dirty = false;
  let raf = 0;

  const applyTransform = (): void => {
    dirty = false;
    raf = 0;
    g.setAttribute(
      "transform",
      `matrix(${transform.scale} 0 0 ${transform.scale} ${transform.x} ${transform.y})`
    );
  };

  const schedule = (): void => {
    onTransformChange?.({ ...transform });
    if (dirty) return;
    dirty = true;
    raf = window.requestAnimationFrame(applyTransform);
  };

  const toSvgCoords = (clientX: number, clientY: number): { x: number; y: number } => {
    const r = svg.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return { x: 0, y: 0 };
    const vb = svg.getAttribute("viewBox");
    if (vb) {
      const parts = vb
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
        return {
          x: parts[0] + ((clientX - r.left) / r.width) * parts[2],
          y: parts[1] + ((clientY - r.top) / r.height) * parts[3],
        };
      }
    }
    return {
      x: clientX - r.left,
      y: clientY - r.top,
    };
  };

  const screenToWorld = (clientX: number, clientY: number): { x: number; y: number } => {
    const p = toSvgCoords(clientX, clientY);
    return {
      x: (p.x - transform.x) / transform.scale,
      y: (p.y - transform.y) / transform.scale,
    };
  };

  const viewportCenterSvg = (): { x: number; y: number } => {
    const r = viewport.getBoundingClientRect();
    return toSvgCoords(r.left + r.width / 2, r.top + r.height / 2);
  };

  const zoomByRatioAt = (sx: number, sy: number, ratio: number): void => {
    const nextScale = clamp(transform.scale * ratio, minZoom, maxZoom);
    const effective = nextScale / transform.scale;
    if (effective === 1) return;
    transform.x = sx - effective * (sx - transform.x);
    transform.y = sy - effective * (sy - transform.y);
    transform.scale = nextScale;
    schedule();
  };

  const onWheel = (e: WheelEvent): void => {
    // In embedded `ctrl-zoom` mode, allow normal page scrolling unless Ctrl/Meta is held
    if (wheelMode === "ctrl-zoom" && !(e.ctrlKey || e.metaKey)) {
      return;
    }

    const shouldZoom = wheelMode === "zoom" ? !e.shiftKey : e.ctrlKey || e.metaKey;
    e.preventDefault();
    e.stopPropagation();

    if (shouldZoom) {
      let delta = e.deltaY;
      if (e.deltaMode > 0) delta *= 100;
      const adjusted = Math.min(0.28, Math.abs((sensitivity * delta) / 128));
      const ratio = 1 - Math.sign(delta) * adjusted;
      const pt = toSvgCoords(e.clientX, e.clientY);
      zoomByRatioAt(pt.x, pt.y, ratio);
      return;
    }

    let dx = e.deltaX;
    let dy = e.deltaY;
    if (e.deltaMode === 1) {
      dx *= 24;
      dy *= 24;
    } else if (e.deltaMode === 2) {
      dx *= 120;
      dy *= 120;
    }
    if (e.shiftKey && dx === 0) {
      dx = dy;
      dy = 0;
    }
    transform.x -= dx;
    transform.y -= dy;
    schedule();
  };

  const activePointers = new Map<number, { x: number; y: number }>();
  let panning = false;
  let lastPinchDist = 0;
  let lastPinchMid: { x: number; y: number } | null = null;

  const getTwoPointers = (): [{ x: number; y: number }, { x: number; y: number }] | null => {
    if (activePointers.size !== 2) return null;
    const values = Array.from(activePointers.values());
    return [values[0], values[1]];
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (activePointers.size === 0 && !canPanStart(e)) return;
    const pt = toSvgCoords(e.clientX, e.clientY);
    activePointers.set(e.pointerId, pt);

    if (activePointers.size === 1) {
      panning = true;
      viewport.classList.add("is-panning");
      try {
        viewport.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in non-DOM mocks
      }
    } else if (activePointers.size === 2) {
      const pair = getTwoPointers();
      if (pair) {
        lastPinchDist = Math.hypot(pair[1].x - pair[0].x, pair[1].y - pair[0].y);
        lastPinchMid = {
          x: (pair[0].x + pair[1].x) / 2,
          y: (pair[0].y + pair[1].y) / 2,
        };
      }
    }
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (!activePointers.has(e.pointerId)) return;
    const prev = activePointers.get(e.pointerId)!;
    const next = toSvgCoords(e.clientX, e.clientY);
    activePointers.set(e.pointerId, next);

    if (activePointers.size === 2) {
      const pair = getTwoPointers();
      if (!pair) return;
      const dist = Math.hypot(pair[1].x - pair[0].x, pair[1].y - pair[0].y);
      const mid = {
        x: (pair[0].x + pair[1].x) / 2,
        y: (pair[0].y + pair[1].y) / 2,
      };
      if (lastPinchMid) {
        transform.x += mid.x - lastPinchMid.x;
        transform.y += mid.y - lastPinchMid.y;
      }
      if (lastPinchDist > 4 && dist > 4) {
        zoomByRatioAt(mid.x, mid.y, dist / lastPinchDist);
      } else {
        schedule();
      }
      lastPinchDist = dist;
      lastPinchMid = mid;
      return;
    }

    if (panning && activePointers.size === 1) {
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      if (dx !== 0 || dy !== 0) {
        transform.x += dx;
        transform.y += dy;
        schedule();
      }
    }
  };

  const onPointerUp = (e: PointerEvent): void => {
    activePointers.delete(e.pointerId);
    try {
      if (viewport.hasPointerCapture(e.pointerId)) {
        viewport.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore in non-DOM mocks
    }
    if (activePointers.size < 2) {
      lastPinchDist = 0;
      lastPinchMid = null;
    }
    if (activePointers.size === 0) {
      panning = false;
      viewport.classList.remove("is-panning");
    }
  };

  const zoomTo = (scale: number, anchorClientX?: number, anchorClientY?: number): void => {
    const anchor =
      anchorClientX !== undefined && anchorClientY !== undefined
        ? toSvgCoords(anchorClientX, anchorClientY)
        : viewportCenterSvg();
    zoomByRatioAt(anchor.x, anchor.y, scale / transform.scale);
  };

  const zoomIn = (): void => {
    const c = viewportCenterSvg();
    zoomByRatioAt(c.x, c.y, 1.25);
  };

  const zoomOut = (): void => {
    const c = viewportCenterSvg();
    zoomByRatioAt(c.x, c.y, 0.8);
  };

  const centerOn = (worldX: number, worldY: number, targetScale?: number): void => {
    const scale =
      targetScale !== undefined ? clamp(targetScale, minZoom, maxZoom) : transform.scale;
    const c = viewportCenterSvg();
    transform.scale = scale;
    transform.x = c.x - worldX * scale;
    transform.y = c.y - worldY * scale;
    schedule();
  };

  const fit = (bounds?: LayoutBounds, padding = 40): void => {
    const vw = viewport.clientWidth || svg.clientWidth;
    const vh = viewport.clientHeight || svg.clientHeight;
    if (vw <= 0 || vh <= 0) return;

    let box: { minX: number; minY: number; width: number; height: number };
    if (bounds && bounds.width > 0 && bounds.height > 0) {
      box = bounds;
    } else {
      try {
        const bb = g.getBBox();
        if (bb.width <= 0 || bb.height <= 0) return;
        box = { minX: bb.x, minY: bb.y, width: bb.width, height: bb.height };
      } catch {
        return;
      }
    }

    const availW = Math.max(40, vw - padding * 2);
    const availH = Math.max(40, vh - padding * 2);
    const nextScale = clamp(
      Math.min(availW / box.width, availH / box.height, 1.25),
      minZoom,
      maxZoom
    );
    const cx = box.minX + box.width / 2;
    const cy = box.minY + box.height / 2;
    centerOn(cx, cy, nextScale);
  };

  viewport.addEventListener("wheel", onWheel, { passive: false });
  viewport.addEventListener("pointerdown", onPointerDown);
  viewport.addEventListener("pointermove", onPointerMove);
  viewport.addEventListener("pointerup", onPointerUp);
  viewport.addEventListener("pointercancel", onPointerUp);

  return {
    zoomIn,
    zoomOut,
    fit,
    centerOn,
    zoomTo,
    getTransform: () => ({ ...transform }),
    setTransform: next => {
      if (next.scale !== undefined) {
        transform.scale = clamp(next.scale, minZoom, maxZoom);
      }
      if (next.x !== undefined && Number.isFinite(next.x)) {
        transform.x = next.x;
      }
      if (next.y !== undefined && Number.isFinite(next.y)) {
        transform.y = next.y;
      }
      schedule();
    },
    setWheelMode: nextMode => {
      wheelMode = nextMode;
    },
    screenToWorld,
    dispose: () => {
      if (raf) window.cancelAnimationFrame(raf);
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("pointermove", onPointerMove);
      viewport.removeEventListener("pointerup", onPointerUp);
      viewport.removeEventListener("pointercancel", onPointerUp);
    },
  };
}
