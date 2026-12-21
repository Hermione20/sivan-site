/**
 * Unified watermark rendering kernel for Starlight Folio.
 *
 * Single source of truth shared across:
 * 1. `/print/` preview & printed PDF (`routes/print.astro`)
 * 2. Live MindMap viewport overlay (`lib/mindmap/mount.ts`)
 * 3. MindMap SVG export (`lib/mindmap/export/image.ts`)
 * 4. MindMap PNG / JPG / PDF Canvas2D export (`lib/mindmap/export/image.ts`)
 * 5. MindMap offline HTML viewer + its in-viewer Export SVG (`lib/mindmap/export/html.ts`)
 *
 * All renderers share identical geometry (`computeWatermarkMetrics`, `computeWatermarkCenters`),
 * color+opacity composition (`resolveWatermarkColors`), and logical-coordinate Canvas scaling
 * (`ctx.scale(dpr, dpr)`) so live preview, SVG, raster exports, and offline HTML match visually.
 */

export type FolioWatermarkLayout = "auto" | "center" | "tile";

export interface FolioWatermarkTargets {
  /** Render watermark on `/print/` preview & printed PDF (default `true`). */
  print?: boolean;
  /** Render watermark overlay on live MindMap viewport (default `true`). */
  mindmapPreview?: boolean;
  /** Embed watermark into exported MindMap SVG / PNG / JPG / PDF (default `true`). */
  mindmapExport?: boolean;
  /** Embed watermark into exported offline interactive MindMap HTML & its Export SVG (default `true`). */
  mindmapHtml?: boolean;
}

export interface FolioWatermarkOptions {
  /** Primary title line (e.g. `"Starlight Folio"`). Required when watermark is enabled. */
  title: string;
  /** Optional secondary description/URL line (e.g. `"https://folio.hxcn.dev"`). */
  description?: string;
  /** Placement mode: `"auto"` (single centered <= 1400×1000, gently tiled on larger canvases), `"center"`, or `"tile"`. */
  layout?: FolioWatermarkLayout;
  /** Rotation angle in degrees (default `-28`). */
  angle?: number;
  /** Base ink color on light surfaces (hex/rgb/rgba, default `"#000000"`). */
  color?: string;
  /** Base ink color on dark surfaces (hex/rgb/rgba, default `"#ffffff"`). */
  darkColor?: string;
  /** Primary line opacity on light surfaces (`0`–`1`, default `0.07`). */
  opacity?: number;
  /** Primary line opacity on dark surfaces (`0`–`1`, default `0.08`). */
  darkOpacity?: number;
  /** Title font family stack (default serif matching BrushUp watermark typography). */
  titleFont?: string;
  /** Description font family stack (default monospace matching Maple Mono). */
  descriptionFont?: string;
  /** Title font weight (default `700`). */
  titleWeight?: number | string;
  /** Description font weight (default `500`). */
  descriptionWeight?: number | string;
  /** Optional explicit title font size in px (defaults to responsive canvas scaling). */
  titleSize?: number;
  /** Optional explicit description font size in px (defaults to `round(titleSize * 0.44)`). */
  descriptionSize?: number;
  /** Letter spacing CSS string (default `"0.04em"`). */
  letterSpacing?: string;
  /** Vertical spacing multiplier between title and description relative to titleSize (default `0.65`). */
  lineGap?: number;
  /** Horizontal tile interval reference in px (default `1100`). */
  gapX?: number;
  /** Vertical tile interval reference in px (default `800`). */
  gapY?: number;
  /** Fine-grained per-surface toggle (all `true` by default when watermark is enabled). */
  targets?: FolioWatermarkTargets;
}

export interface ResolvedFolioWatermark {
  title: string;
  description: string;
  layout: FolioWatermarkLayout;
  angle: number;
  color: string;
  darkColor: string;
  opacity: number;
  darkOpacity: number;
  titleFont: string;
  descriptionFont: string;
  titleWeight: string;
  descriptionWeight: string;
  titleSize?: number;
  descriptionSize?: number;
  letterSpacing: string;
  lineGap: number;
  gapX: number;
  gapY: number;
  targets: Required<FolioWatermarkTargets>;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export const DEFAULT_WATERMARK_TITLE_FONT =
  '"Folio Latin Serif", Georgia, "Times New Roman", serif';
export const DEFAULT_WATERMARK_DESC_FONT =
  '"Folio Maple Mono", "Maple Mono", "Fira Code", ui-monospace, monospace';

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function resolveWatermarkConfig(
  raw: false | FolioWatermarkOptions | undefined
): false | ResolvedFolioWatermark {
  if (!raw || typeof raw !== "object") return false;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (!title && !description) return false;

  const layout: FolioWatermarkLayout =
    raw.layout === "center" || raw.layout === "tile" || raw.layout === "auto" ? raw.layout : "auto";

  const titleSize =
    typeof raw.titleSize === "number" && Number.isFinite(raw.titleSize) && raw.titleSize > 0
      ? Math.max(12, Math.min(180, Math.round(raw.titleSize)))
      : undefined;
  const descriptionSize =
    typeof raw.descriptionSize === "number" &&
    Number.isFinite(raw.descriptionSize) &&
    raw.descriptionSize > 0
      ? Math.max(10, Math.min(120, Math.round(raw.descriptionSize)))
      : undefined;

  return {
    title,
    description,
    layout,
    angle: clampNum(raw.angle, -90, 90, -28),
    color: (raw.color ?? "#000000").trim() || "#000000",
    darkColor: (raw.darkColor ?? "#ffffff").trim() || "#ffffff",
    opacity: clampNum(raw.opacity, 0.01, 0.5, 0.07),
    darkOpacity: clampNum(raw.darkOpacity, 0.01, 0.5, 0.08),
    titleFont:
      (raw.titleFont ?? DEFAULT_WATERMARK_TITLE_FONT).trim() || DEFAULT_WATERMARK_TITLE_FONT,
    descriptionFont:
      (raw.descriptionFont ?? DEFAULT_WATERMARK_DESC_FONT).trim() || DEFAULT_WATERMARK_DESC_FONT,
    titleWeight: String(raw.titleWeight ?? 700),
    descriptionWeight: String(raw.descriptionWeight ?? 500),
    titleSize,
    descriptionSize,
    letterSpacing: (raw.letterSpacing ?? "0.04em").trim() || "0.04em",
    lineGap: clampNum(raw.lineGap, 0.35, 1.8, 0.65),
    gapX: clampNum(raw.gapX, 240, 3200, 1100),
    gapY: clampNum(raw.gapY, 180, 2400, 800),
    targets: {
      print: raw.targets?.print ?? true,
      mindmapPreview: raw.targets?.mindmapPreview ?? true,
      mindmapExport: raw.targets?.mindmapExport ?? true,
      mindmapHtml: raw.targets?.mindmapHtml ?? true,
    },
  };
}

/** Parses hex / rgb / rgba color string and applies target opacity cleanly. */
export function applyColorAlpha(color: string, opacity: number): string {
  const c = color.trim();
  const a = Number(Math.max(0, Math.min(1, opacity)).toFixed(4));

  const hex3 = /^#([0-9a-f]{3})$/i.exec(c);
  if (hex3) {
    const [r, g, b] = hex3[1].split("").map(ch => Number.parseInt(ch + ch, 16));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  const hex6 = /^#([0-9a-f]{6})$/i.exec(c);
  if (hex6) {
    const r = Number.parseInt(hex6[1].slice(0, 2), 16);
    const g = Number.parseInt(hex6[1].slice(2, 4), 16);
    const b = Number.parseInt(hex6[1].slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  const hex8 = /^#([0-9a-f]{8})$/i.exec(c);
  if (hex8) {
    const r = Number.parseInt(hex8[1].slice(0, 2), 16);
    const g = Number.parseInt(hex8[1].slice(2, 4), 16);
    const b = Number.parseInt(hex8[1].slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  const rgbMatch =
    /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(c);
  if (rgbMatch) {
    const r = Math.round(Number(rgbMatch[1]));
    const g = Math.round(Number(rgbMatch[2]));
    const b = Math.round(Number(rgbMatch[3]));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  // Fallback: wrap named/hsl/var colors via color-mix (modern browsers + SVG)
  const pct = Number((a * 100).toFixed(2));
  return `color-mix(in srgb, ${c} ${pct}%, transparent)`;
}

export function resolveWatermarkColors(
  wm: ResolvedFolioWatermark,
  mode: "light" | "dark"
): {
  titleColor: string;
  descriptionColor: string;
} {
  const baseColor = mode === "dark" ? wm.darkColor : wm.color;
  const baseOpacity = mode === "dark" ? wm.darkOpacity : wm.opacity;
  const descOpacity = baseOpacity * (mode === "dark" ? 0.875 : 0.857);
  return {
    titleColor: applyColorAlpha(baseColor, baseOpacity),
    descriptionColor: applyColorAlpha(baseColor, descOpacity),
  };
}

export interface WatermarkMetrics {
  titleSize: number;
  descriptionSize: number;
  titleY: number;
  descriptionY: number;
}

export function computeWatermarkMetrics(
  width: number,
  height: number,
  wm: ResolvedFolioWatermark
): WatermarkMetrics {
  const base = Math.max(240, Math.min(width, height));
  const titleSize = wm.titleSize ?? Math.round(Math.max(28, Math.min(72, base * 0.085)));
  const descriptionSize = wm.descriptionSize ?? Math.round(titleSize * 0.44);
  const lineOffset = Math.round(titleSize * wm.lineGap);

  if (wm.title && wm.description) {
    return {
      titleSize,
      descriptionSize,
      titleY: -Math.round(lineOffset * 0.45),
      descriptionY: Math.round(lineOffset * 0.72),
    };
  }
  return {
    titleSize,
    descriptionSize,
    titleY: 0,
    descriptionY: 0,
  };
}

export function computeWatermarkCenters(
  minX: number,
  minY: number,
  width: number,
  height: number,
  wm: ResolvedFolioWatermark
): Array<{ cx: number; cy: number }> {
  const cx = minX + width / 2;
  const cy = minY + height / 2;

  if (wm.layout === "center") {
    return [{ cx, cy }];
  }
  if (wm.layout === "auto" && width <= 1400 && height <= 1000) {
    return [{ cx, cy }];
  }

  const minCols = wm.layout === "tile" ? 2 : 1;
  const minRows = wm.layout === "tile" ? 2 : 1;
  const cols = Math.max(minCols, Math.min(4, Math.round(width / wm.gapX) || minCols));
  const rows = Math.max(minRows, Math.min(4, Math.round(height / wm.gapY) || minRows));

  const centers: Array<{ cx: number; cy: number }> = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      centers.push({
        cx: minX + ((c + 0.5) / cols) * width,
        cy: minY + ((r + 0.5) / rows) * height,
      });
    }
  }
  return centers;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Appends a live DOM SVG `<g data-folio-watermark="true">` group to any SVG element.
 * Removes any previous watermark node first so repeated calls are idempotent.
 */
export function appendSvgWatermark(
  svg: SVGSVGElement,
  bounds: { minX: number; minY: number; width: number; height: number },
  wm: ResolvedFolioWatermark,
  mode: "light" | "dark"
): void {
  svg.querySelector("[data-folio-watermark]")?.remove();
  if (!wm.title && !wm.description) return;

  const doc = svg.ownerDocument;
  const metrics = computeWatermarkMetrics(bounds.width, bounds.height, wm);
  const { titleColor, descriptionColor } = resolveWatermarkColors(wm, mode);
  const centers = computeWatermarkCenters(
    bounds.minX,
    bounds.minY,
    bounds.width,
    bounds.height,
    wm
  );

  const container = doc.createElementNS(SVG_NS, "g");
  container.setAttribute("data-folio-watermark", "true");
  container.setAttribute("aria-hidden", "true");
  container.setAttribute("pointer-events", "none");

  for (const { cx, cy } of centers) {
    const group = doc.createElementNS(SVG_NS, "g");
    group.setAttribute(
      "transform",
      `translate(${cx.toFixed(1)}, ${cy.toFixed(1)}) rotate(${wm.angle})`
    );

    if (wm.title) {
      const titleEl = doc.createElementNS(SVG_NS, "text");
      titleEl.setAttribute("x", "0");
      titleEl.setAttribute("y", String(metrics.titleY));
      titleEl.setAttribute("text-anchor", "middle");
      titleEl.setAttribute("dominant-baseline", "central");
      titleEl.setAttribute("font-family", wm.titleFont);
      titleEl.setAttribute("font-weight", wm.titleWeight);
      titleEl.setAttribute("font-size", String(metrics.titleSize));
      titleEl.setAttribute("letter-spacing", wm.letterSpacing);
      titleEl.setAttribute("fill", titleColor);
      titleEl.textContent = wm.title;
      group.appendChild(titleEl);
    }

    if (wm.description) {
      const descEl = doc.createElementNS(SVG_NS, "text");
      descEl.setAttribute("x", "0");
      descEl.setAttribute("y", String(metrics.descriptionY));
      descEl.setAttribute("text-anchor", "middle");
      descEl.setAttribute("dominant-baseline", "central");
      descEl.setAttribute("font-family", wm.descriptionFont);
      descEl.setAttribute("font-weight", wm.descriptionWeight);
      descEl.setAttribute("font-size", String(metrics.descriptionSize));
      descEl.setAttribute("letter-spacing", wm.letterSpacing);
      descEl.setAttribute("fill", descriptionColor);
      descEl.textContent = wm.description;
      group.appendChild(descEl);
    }

    container.appendChild(group);
  }

  svg.appendChild(container);
}

/**
 * Serializes the watermark `<g>` fragment as pure SVG markup string (for offline HTML & SSR).
 */
export function buildWatermarkSvgMarkup(
  bounds: { minX: number; minY: number; width: number; height: number },
  wm: ResolvedFolioWatermark,
  mode: "light" | "dark"
): string {
  if (!wm.title && !wm.description) return "";
  const metrics = computeWatermarkMetrics(bounds.width, bounds.height, wm);
  const { titleColor, descriptionColor } = resolveWatermarkColors(wm, mode);
  const centers = computeWatermarkCenters(
    bounds.minX,
    bounds.minY,
    bounds.width,
    bounds.height,
    wm
  );

  const groups = centers
    .map(({ cx, cy }) => {
      const parts: string[] = [];
      if (wm.title) {
        parts.push(
          `<text x="0" y="${metrics.titleY}" text-anchor="middle" dominant-baseline="central" ` +
            `font-family="${escapeXml(wm.titleFont)}" font-weight="${escapeXml(wm.titleWeight)}" ` +
            `font-size="${metrics.titleSize}" letter-spacing="${escapeXml(wm.letterSpacing)}" ` +
            `fill="${escapeXml(titleColor)}">${escapeXml(wm.title)}</text>`
        );
      }
      if (wm.description) {
        parts.push(
          `<text x="0" y="${metrics.descriptionY}" text-anchor="middle" dominant-baseline="central" ` +
            `font-family="${escapeXml(wm.descriptionFont)}" font-weight="${escapeXml(wm.descriptionWeight)}" ` +
            `font-size="${metrics.descriptionSize}" letter-spacing="${escapeXml(wm.letterSpacing)}" ` +
            `fill="${escapeXml(descriptionColor)}">${escapeXml(wm.description)}</text>`
        );
      }
      return `<g transform="translate(${cx.toFixed(1)}, ${cy.toFixed(1)}) rotate(${wm.angle})">${parts.join("")}</g>`;
    })
    .join("");

  return `<g data-folio-watermark="true" aria-hidden="true" pointer-events="none">${groups}</g>`;
}

/**
 * Renders the watermark onto a Canvas2D context using **logical coordinates** (`ctx.scale(dpr, dpr)`),
 * ensuring pixel-exact parity with SVG export regardless of export DPR (1x / 2x / 3x).
 */
export function drawCanvasWatermark(
  ctx: CanvasRenderingContext2D,
  logicalWidth: number,
  logicalHeight: number,
  dpr: number,
  wm: ResolvedFolioWatermark,
  mode: "light" | "dark"
): void {
  if (!wm.title && !wm.description) return;
  const metrics = computeWatermarkMetrics(logicalWidth, logicalHeight, wm);
  const { titleColor, descriptionColor } = resolveWatermarkColors(wm, mode);
  const centers = computeWatermarkCenters(0, 0, logicalWidth, logicalHeight, wm);
  const rad = (wm.angle * Math.PI) / 180;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if ("letterSpacing" in ctx) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = wm.letterSpacing;
  }

  for (const { cx, cy } of centers) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad);

    if (wm.title) {
      ctx.font = `${wm.titleWeight} ${metrics.titleSize}px ${wm.titleFont}`;
      ctx.fillStyle = titleColor;
      ctx.fillText(wm.title, 0, metrics.titleY);
    }

    if (wm.description) {
      ctx.font = `${wm.descriptionWeight} ${metrics.descriptionSize}px ${wm.descriptionFont}`;
      ctx.fillStyle = descriptionColor;
      ctx.fillText(wm.description, 0, metrics.descriptionY);
    }

    ctx.restore();
  }

  ctx.restore();
}

/**
 * Builds inline CSS custom properties for `/print/` DOM watermark overlay so screen preview
 * and printed A4 paper reflect every `FolioWatermarkOptions` setting cleanly.
 */
export function buildPrintWatermarkStyleVars(wm: ResolvedFolioWatermark): string {
  const light = resolveWatermarkColors(wm, "light");
  const dark = resolveWatermarkColors(wm, "dark");
  const printTitle = applyColorAlpha(wm.color, Math.min(0.5, wm.opacity * 1.14));
  const printDesc = applyColorAlpha(wm.color, Math.min(0.5, wm.opacity * 1.0));
  return [
    `--wm-angle:${wm.angle}deg`,
    `--wm-title-font:${wm.titleFont}`,
    `--wm-desc-font:${wm.descriptionFont}`,
    `--wm-title-weight:${wm.titleWeight}`,
    `--wm-desc-weight:${wm.descriptionWeight}`,
    `--wm-letter-spacing:${wm.letterSpacing}`,
    `--wm-title-color:${light.titleColor}`,
    `--wm-desc-color:${light.descriptionColor}`,
    `--wm-title-color-dark:${dark.titleColor}`,
    `--wm-desc-color-dark:${dark.descriptionColor}`,
    `--wm-title-color-print:${printTitle}`,
    `--wm-desc-color-print:${printDesc}`,
    ...(wm.titleSize ? [`--wm-title-size:${wm.titleSize}px`] : []),
    ...(wm.descriptionSize ? [`--wm-desc-size:${wm.descriptionSize}px`] : []),
  ].join(";");
}
