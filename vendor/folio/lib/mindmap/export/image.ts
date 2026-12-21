/**
 * Preview-faithful MindMap image, PDF, and interactive offline HTML exporters.
 *
 * Guarantees visual parity across live preview, SVG, PNG, JPG, PDF, and offline HTML:
 * - Inlines ALL images (including `idb://`, external URLs, and `nestedMap` sub-maps) as `data:` URLs.
 * - Embeds MathML styling + on-demand Base64 WOFF2 fonts (`Latin Modern Math`, `Folio Maple Mono`).
 * - Applies the unified `lib/watermark.ts` renderer in identical logical coordinates (`ctx.scale(dpr, dpr)`).
 * - Supports transparent PNG, high-res raster PDF, lossless vector print-to-PDF, and Safari `<foreignObject>` taint fallback.
 */

import { drawCanvasWatermark, type ResolvedFolioWatermark } from "../../watermark.js";
import { detectMindMapLocale } from "../i18n.js";
import { collectResolvedImages } from "../idb-images.js";
import { computeLayout } from "../layout/index.js";
import { buildStandaloneSvg } from "../renderer.js";
import type { LayoutResult, MindMapDocument, MindMapNode, MindMapThemeTokens } from "../types.js";
import { buildExportEmbedCss } from "./fonts-embed.js";
import { buildPdfFromJpeg } from "./pdf-writer.js";

export type ResolvedImageEntry = string | { data: Uint8Array; ext: string };
export type ResolvedImagesInput = Map<string, ResolvedImageEntry>;

export interface MindMapImageExportOptions {
  /** Unified watermark config (omitted or null disables watermark). */
  watermark?: ResolvedFolioWatermark | null;
  /** Transparent PNG background (default `false` — preserves theme paper background matching preview). */
  transparent?: boolean;
  /** Target raster DPR cap (default `2`, up to `3` for crisp PDF). */
  dpr?: number;
}

const EXPORT_PADDING = 40;
const MAX_RASTER_EDGE = 8192;

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function guessMime(ext: string): string {
  const clean = ext.replace(/^\./, "").toLowerCase();
  if (clean === "png") return "image/png";
  if (clean === "jpg" || clean === "jpeg") return "image/jpeg";
  if (clean === "webp") return "image/webp";
  if (clean === "gif") return "image/gif";
  if (clean === "svg") return "image/svg+xml";
  return "image/png";
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function ensureLayout(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  layout?: LayoutResult
): Promise<LayoutResult> {
  if (layout) return layout;
  return computeLayout(doc, theme);
}

/** Recursively collects image URLs across root, floating nodes, AND nested sub-maps (depth < 2). */
function collectImageSources(doc: MindMapDocument, nestDepth = 0): string[] {
  const sources = new Set<string>();
  const walk = (n: MindMapNode, depth: number): void => {
    if (n.image?.src) sources.add(n.image.src);
    if (n.nestedMap?.doc && depth < 2) {
      walk(n.nestedMap.doc.root, depth + 1);
      for (const fn of n.nestedMap.doc.floatingNodes ?? []) {
        walk(fn, depth + 1);
      }
    }
    for (const c of n.children ?? []) walk(c, depth);
  };
  walk(doc.root, nestDepth);
  for (const fn of doc.floatingNodes ?? []) walk(fn, nestDepth);
  return [...sources];
}

async function resolveImageMap(
  doc: MindMapDocument,
  provided?: ResolvedImagesInput
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (provided) {
    for (const [key, val] of provided.entries()) {
      if (typeof val === "string") {
        map.set(key, val);
      } else {
        map.set(key, `data:${guessMime(val.ext)};base64,${uint8ToBase64(val.data)}`);
      }
    }
  }

  const allSources = collectImageSources(doc, 0);
  const missingIdb = allSources.filter(src => src.startsWith("idb://") && !map.has(src));
  if (missingIdb.length > 0) {
    try {
      const resolved = await collectResolvedImages(doc, true);
      for (const [k, v] of resolved.entries()) {
        if (v && !map.has(k)) map.set(k, v);
      }
    } catch {
      // Ignore IDB errors and fall back to original src
    }
  }

  // Convert external & same-origin images to data URLs so standalone SVG & Canvas never break or taint
  const externalSources = allSources.filter(
    src => !src.startsWith("idb://") && !src.startsWith("data:") && !map.has(src)
  );
  if (externalSources.length > 0 && typeof fetch === "function") {
    await Promise.all(
      externalSources.map(async src => {
        try {
          const isSameOrigin = src.startsWith("/");
          const resp = await fetch(src, isSameOrigin ? {} : { mode: "cors" });
          if (!resp.ok) return;
          const blob = await resp.blob();
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result ?? ""));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
          if (dataUrl) map.set(src, dataUrl);
        } catch {
          // Retain original src when CORS disallows reading
        }
      })
    );
  }

  return map;
}

function parseViewBoxBounds(svgElement: SVGSVGElement): {
  minX: number;
  minY: number;
  width: number;
  height: number;
} {
  const raw = svgElement.getAttribute("viewBox") ?? "";
  const parts = raw
    .trim()
    .split(/\s+/)
    .map(v => Number.parseFloat(v));
  if (parts.length === 4 && parts.every(Number.isFinite)) {
    return {
      minX: parts[0],
      minY: parts[1],
      width: parts[2],
      height: parts[3],
    };
  }
  const w = Number.parseFloat(svgElement.getAttribute("width") ?? "200") || 200;
  const h = Number.parseFloat(svgElement.getAttribute("height") ?? "160") || 160;
  return { minX: 0, minY: 0, width: w, height: h };
}

function buildExportSvgString(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  layout: LayoutResult,
  images: Map<string, string>,
  extraCss: string,
  watermark: ResolvedFolioWatermark | null,
  includeBg: boolean,
  formulaAsPlainText = false
): { svgMarkup: string; width: number; height: number } {
  const svgMarkup = buildStandaloneSvg(layout, theme, {
    padding: EXPORT_PADDING,
    background: includeBg,
    showGrid: false,
    title: doc.title ?? doc.root.topic,
    resolvedImages: images,
    inlineIcons: true,
    collapseAnchorMode: "collapsed-only",
    minWidth: 200,
    minHeight: 160,
    extraCss,
    watermark,
    formulaAsPlainText,
  });

  const parsed = new DOMParser().parseFromString(svgMarkup, "image/svg+xml");
  const svgElement = parsed.documentElement as unknown as SVGSVGElement;
  const vb = parseViewBoxBounds(svgElement);
  return { svgMarkup, width: vb.width, height: vb.height };
}

async function rasterizeSvgToCanvasOnce(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  layout: LayoutResult,
  images: Map<string, string>,
  extraCss: string,
  watermark: ResolvedFolioWatermark | null,
  opaqueBackground: boolean,
  targetDpr: number,
  formulaAsPlainText: boolean
): Promise<HTMLCanvasElement> {
  // Wait for document fonts so Canvas watermark & text metrics match preview identically
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed if fonts API rejects
    }
  }

  // Draw diagram SVG WITHOUT watermark, then render watermark via logical-coord Canvas2D
  // (using the exact same `lib/watermark.ts` math) for razor-sharp antialiasing at export DPR.
  const { svgMarkup, width, height } = buildExportSvgString(
    doc,
    theme,
    layout,
    images,
    extraCss,
    null,
    opaqueBackground,
    formulaAsPlainText
  );

  // Use a base64 `data:image/svg+xml` URL instead of `blob:` URL so Chromium & Firefox
  // do NOT taint the `<canvas>` when the SVG contains `<foreignObject>` MathML formulas!
  const svgBytes = new TextEncoder().encode(svgMarkup);
  const svgUrl = `data:image/svg+xml;base64,${uint8ToBase64(svgBytes)}`;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("SVG rasterization load failed"));
    el.src = svgUrl;
  });

  const maxSourceEdge = Math.max(width, height, 1);
  const dpr = Math.min(targetDpr, MAX_RASTER_EDGE / maxSourceEdge);
  const canvasW = Math.max(1, Math.round(width * dpr));
  const canvasH = Math.max(1, Math.round(height * dpr));

  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }

  if (opaqueBackground) {
    ctx.fillStyle = theme.background || "#ffffff";
    ctx.fillRect(0, 0, canvasW, canvasH);
  }

  ctx.drawImage(img, 0, 0, canvasW, canvasH);

  if (watermark && watermark.targets.mindmapExport) {
    drawCanvasWatermark(ctx, width, height, dpr, watermark, theme.mode);
  }
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        blob => {
          if (blob) resolve(blob);
          else reject(new Error(`Canvas export ${mime} failed`));
        },
        mime,
        quality
      );
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function rasterizeAndEncode(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  layout: LayoutResult,
  images: Map<string, string>,
  extraCss: string,
  watermark: ResolvedFolioWatermark | null,
  opaqueBackground: boolean,
  targetDpr: number,
  mime: string,
  quality?: number
): Promise<{ blob: Blob; width: number; height: number }> {
  try {
    const canvas = await rasterizeSvgToCanvasOnce(
      doc,
      theme,
      layout,
      images,
      extraCss,
      watermark,
      opaqueBackground,
      targetDpr,
      false
    );
    const blob = await canvasToBlob(canvas, mime, quality);
    return { blob, width: canvas.width, height: canvas.height };
  } catch {
    // Safari WebKit taints canvas on `<foreignObject>` MathML — fallback to clean SVG `<text>` formulas
    const fallbackCanvas = await rasterizeSvgToCanvasOnce(
      doc,
      theme,
      layout,
      images,
      extraCss,
      watermark,
      opaqueBackground,
      targetDpr,
      true
    );
    const blob = await canvasToBlob(fallbackCanvas, mime, quality);
    return { blob, width: fallbackCanvas.width, height: fallbackCanvas.height };
  }
}

/** Exports a standalone self-contained SVG with embedded Base64 fonts, MathML CSS, data-URL images, and unified watermark. */
export async function exportMindMapSvg(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  layout?: LayoutResult,
  resolvedImages?: ResolvedImagesInput,
  options: MindMapImageExportOptions = {}
): Promise<Blob> {
  const watermark = options.watermark ?? null;
  const [resolvedLayout, imgMap, extraCss] = await Promise.all([
    ensureLayout(doc, theme, layout),
    resolveImageMap(doc, resolvedImages),
    buildExportEmbedCss(doc, watermark),
  ]);
  const { svgMarkup } = buildExportSvgString(
    doc,
    theme,
    resolvedLayout,
    imgMap,
    extraCss,
    watermark,
    !options.transparent,
    false
  );
  const serialized = `<?xml version="1.0" encoding="UTF-8"?>\n${svgMarkup}`;
  return new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
}

/** Exports high-resolution (2x DPR, up to 8192px) PNG matching preview fonts, images, and logical-coord watermark. */
export async function exportMindMapPng(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  layout?: LayoutResult,
  resolvedImages?: ResolvedImagesInput,
  options: MindMapImageExportOptions = {}
): Promise<Blob> {
  const watermark = options.watermark ?? null;
  const [resolvedLayout, imgMap, extraCss] = await Promise.all([
    ensureLayout(doc, theme, layout),
    resolveImageMap(doc, resolvedImages),
    buildExportEmbedCss(doc, watermark),
  ]);
  const { blob } = await rasterizeAndEncode(
    doc,
    theme,
    resolvedLayout,
    imgMap,
    extraCss,
    watermark,
    !options.transparent,
    options.dpr ?? 2,
    "image/png"
  );
  return blob;
}

/** Exports theme-backed JPG with embedded preview fonts, data-URL images, and logical-coord watermark. */
export async function exportMindMapJpg(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  layout?: LayoutResult,
  resolvedImages?: ResolvedImagesInput,
  options: MindMapImageExportOptions = {}
): Promise<Blob> {
  const watermark = options.watermark ?? null;
  const [resolvedLayout, imgMap, extraCss] = await Promise.all([
    ensureLayout(doc, theme, layout),
    resolveImageMap(doc, resolvedImages),
    buildExportEmbedCss(doc, watermark),
  ]);
  const { blob } = await rasterizeAndEncode(
    doc,
    theme,
    resolvedLayout,
    imgMap,
    extraCss,
    watermark,
    true,
    options.dpr ?? 2,
    "image/jpeg",
    0.92
  );
  return blob;
}

/** Exports high-res adaptive-page PDF 1.4 Blob (up to 2.5x DPR). */
export async function exportMindMapPdf(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  layout?: LayoutResult,
  resolvedImages?: ResolvedImagesInput,
  options: MindMapImageExportOptions = {}
): Promise<Blob> {
  const watermark = options.watermark ?? null;
  const [resolvedLayout, imgMap, extraCss] = await Promise.all([
    ensureLayout(doc, theme, layout),
    resolveImageMap(doc, resolvedImages),
    buildExportEmbedCss(doc, watermark),
  ]);
  const {
    blob: jpegBlob,
    width,
    height,
  } = await rasterizeAndEncode(
    doc,
    theme,
    resolvedLayout,
    imgMap,
    extraCss,
    watermark,
    true,
    options.dpr ?? 2.5,
    "image/jpeg",
    0.95
  );
  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const pdfBytes = buildPdfFromJpeg(jpegBytes, width, height);
  return new Blob([pdfBytes as BlobPart], { type: "application/pdf" });
}

/**
 * Lossless vector print-to-PDF via clean hidden iframe sized exactly to the SVG diagram
 * with embedded fonts, MathML styling, and unified watermark.
 */
export async function printMindMapVectorPdf(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  layout?: LayoutResult,
  resolvedImages?: ResolvedImagesInput,
  options: MindMapImageExportOptions = {}
): Promise<void> {
  const watermark = options.watermark ?? null;
  const [resolvedLayout, imgMap, extraCss] = await Promise.all([
    ensureLayout(doc, theme, layout),
    resolveImageMap(doc, resolvedImages),
    buildExportEmbedCss(doc, watermark),
  ]);
  const { svgMarkup, width, height } = buildExportSvgString(
    doc,
    theme,
    resolvedLayout,
    imgMap,
    extraCss,
    watermark,
    true,
    false
  );

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.left = "-9999px";
  iframe.style.top = "-9999px";
  iframe.style.width = `${Math.ceil(width)}px`;
  iframe.style.height = `${Math.ceil(height)}px`;
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => iframe.remove(), 1200);
  };

  try {
    const frameDoc = iframe.contentDocument;
    const frameWin = iframe.contentWindow;
    if (!frameDoc || !frameWin) {
      iframe.remove();
      return;
    }
    const pageW = Math.ceil(width);
    const pageH = Math.ceil(height);
    frameDoc.open();
    frameDoc.write(`<!doctype html><html><head><meta charset="utf-8" /><title>${(doc.title ?? doc.root.topic).replace(/</g, "&lt;")}</title><style>
@page { size: ${pageW}px ${pageH}px; margin: 0; }
html, body { margin: 0; padding: 0; width: ${pageW}px; height: ${pageH}px; background: ${theme.background}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
svg { display: block; width: ${pageW}px; height: ${pageH}px; }
</style></head><body>${svgMarkup}</body></html>`);
    frameDoc.close();

    if (frameDoc.fonts?.ready) {
      await frameDoc.fonts.ready;
    }
    await new Promise(resolve => window.setTimeout(resolve, 120));
    frameWin.onafterprint = cleanup;
    frameWin.focus();
    frameWin.print();
    window.setTimeout(cleanup, 15000);
  } catch {
    iframe.remove();
  }
}

/**
 * Exports a self-contained offline interactive HTML file with embedded fonts, MathML CSS,
 * data-URL images, and unified watermark (lazy-loading the offline viewer runtime chunk).
 */
export async function exportMindMapHtml(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  resolvedImages?: ResolvedImagesInput,
  options: MindMapImageExportOptions = {}
): Promise<Blob> {
  const watermark = options.watermark ?? null;
  const [imgMap, extraCss, htmlMod] = await Promise.all([
    resolveImageMap(doc, resolvedImages),
    buildExportEmbedCss(doc, watermark),
    import("./html.js"),
  ]);
  const html = await htmlMod.exportToHtmlAsync(doc, theme, imgMap, {
    watermark,
    extraCss,
    lang: detectMindMapLocale(),
  });
  return new Blob([html], { type: "text/html;charset=utf-8" });
}
