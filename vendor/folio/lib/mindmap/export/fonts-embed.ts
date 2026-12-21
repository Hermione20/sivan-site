/**
 * On-demand Base64 font & MathML CSS embedder for preview-faithful MindMap exports.
 *
 * Browsers block external font requests inside `<img src="blob:svg">` rasterization and
 * offline `.svg` / `.html` files. Embedding only the fonts actually used by the diagram
 * (Latin Modern Math when formulas exist; Maple Mono when code blocks or watermark
 * description exist) guarantees exported SVG / PNG / JPG / PDF / HTML match the live
 * preview pixel-for-pixel without bloating exports that don't use them.
 */

import latinModernMathUrl from "../../../assets/fonts/LatinModernMath/latin-modern-math.woff2?url";
import mapleBoldUrl from "../../../assets/fonts/MapleMonoNormalNL/MapleMonoNormalNL-Bold.ttf.woff2?url";
import mapleRegularUrl from "../../../assets/fonts/MapleMonoNormalNL/MapleMonoNormalNL-Regular.ttf.woff2?url";
import type { ResolvedFolioWatermark } from "../../watermark.js";
import type { MindMapDocument, MindMapNode } from "../types.js";

const fontBase64Cache = new Map<string, Promise<string | null>>();

export const MATHML_BASE_CSS = `
math {
  font-family: "Latin Modern Math", "STIX Two Math", "Cambria Math", "Apple Symbols", math;
  font-size: 1.04em;
  line-height: 1.45;
  font-synthesis: none;
}
math[display="block"] {
  display: block;
  text-align: center;
  margin: 0;
}
.katex-mathml {
  display: inline-block;
  position: static;
  clip: auto;
  overflow: visible;
  width: auto;
  height: auto;
  border: 0;
  padding: 0;
}
.folio-mm-formula-box {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
}
`.trim();

function fetchFontAsDataUrl(url: string): Promise<string | null> {
  if (typeof fetch !== "function" || typeof FileReader === "undefined") {
    return Promise.resolve(null);
  }
  const existing = fontBase64Cache.get(url);
  if (existing) return existing;

  const task = fetch(url)
    .then(resp => {
      if (!resp.ok) return null;
      return resp.blob();
    })
    .then(blob => {
      if (!blob) return null;
      return new Promise<string | null>(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    })
    .catch(() => null);

  fontBase64Cache.set(url, task);
  return task;
}

export function inspectDocFontNeeds(
  doc: MindMapDocument,
  watermark?: ResolvedFolioWatermark | null
): { hasFormula: boolean; hasMono: boolean } {
  let hasFormula = false;
  let hasMono = Boolean(watermark?.description);

  const walk = (node: MindMapNode, depth: number): void => {
    if (node.formula?.tex) hasFormula = true;
    if (node.code?.code) hasMono = true;
    if (node.nestedMap?.doc && depth < 2) {
      walk(node.nestedMap.doc.root, depth + 1);
      for (const fn of node.nestedMap.doc.floatingNodes ?? []) {
        walk(fn, depth + 1);
      }
    }
    for (const c of node.children ?? []) {
      walk(c, depth);
    }
  };

  walk(doc.root, 0);
  for (const fn of doc.floatingNodes ?? []) {
    walk(fn, 0);
  }
  return { hasFormula, hasMono };
}

/**
 * Builds the exact CSS block (MathML layout + Base64 `@font-face` declarations)
 * required for standalone SVG, raster Canvas, and offline HTML exports.
 */
export async function buildExportEmbedCss(
  doc: MindMapDocument,
  watermark?: ResolvedFolioWatermark | null
): Promise<string> {
  const { hasFormula, hasMono } = inspectDocFontNeeds(doc, watermark);
  const rules: string[] = [];

  const [mathDataUrl, monoRegDataUrl, monoBoldDataUrl] = await Promise.all([
    hasFormula ? fetchFontAsDataUrl(latinModernMathUrl) : Promise.resolve(null),
    hasMono ? fetchFontAsDataUrl(mapleRegularUrl) : Promise.resolve(null),
    hasMono ? fetchFontAsDataUrl(mapleBoldUrl) : Promise.resolve(null),
  ]);

  if (mathDataUrl) {
    rules.push(
      `@font-face { font-family: "Latin Modern Math"; src: url("${mathDataUrl}") format("woff2"); font-weight: 400; font-style: normal; }`
    );
  }
  if (monoRegDataUrl) {
    rules.push(
      `@font-face { font-family: "Folio Maple Mono"; src: url("${monoRegDataUrl}") format("woff2"); font-weight: 400 500; font-style: normal; }`,
      `@font-face { font-family: "Maple Mono"; src: url("${monoRegDataUrl}") format("woff2"); font-weight: 400 500; font-style: normal; }`
    );
  }
  if (monoBoldDataUrl) {
    rules.push(
      `@font-face { font-family: "Folio Maple Mono"; src: url("${monoBoldDataUrl}") format("woff2"); font-weight: 600 700; font-style: normal; }`,
      `@font-face { font-family: "Maple Mono"; src: url("${monoBoldDataUrl}") format("woff2"); font-weight: 600 700; font-style: normal; }`
    );
  }
  if (hasFormula) {
    rules.push(MATHML_BASE_CSS);
  }

  return rules.join("\n");
}
