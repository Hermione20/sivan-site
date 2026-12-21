import { tokenizeMindMapCode } from "./code-tokens.js";
import type {
  LayoutResult,
  MeasuredCodeBox,
  MeasuredFormulaBox,
  MeasuredNestedBox,
  MeasuredNodeSize,
  MindMapNode,
  MindMapThemeTokens,
} from "./types.js";

const MAX_TEXT_WIDTH = 240;
const MAX_IMAGE_WIDTH = 220;
const MAX_IMAGE_HEIGHT = 160;
const MAX_FORMULA_WIDTH = 480;
const MAX_CODE_WIDTH = 580;
const MAX_NESTED_WIDTH = 420;
const DEFAULT_NESTED_HEIGHT = 220;
const ICON_SIZE = 18;
const ICON_GAP = 4;
const BADGE_SIZE = 16;
const BADGE_GAP = 4;

const FALLBACK_FONT_FAMILY =
  'system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const MONO_FONT_FAMILY =
  '"Folio Maple Mono", "Maple Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

let canvasCtx: CanvasRenderingContext2D | null | undefined;
const textWidthCache = new Map<string, number>();

function resolveActiveBodyFontFamily(): string {
  if (typeof document !== "undefined" && typeof getComputedStyle === "function") {
    try {
      const fam = getComputedStyle(document.documentElement).getPropertyValue("--sl-font").trim();
      if (fam) return fam;
      const bodyFam = getComputedStyle(document.body).fontFamily.trim();
      if (bodyFam) return bodyFam;
    } catch {
      // Fallback safely
    }
  }
  return FALLBACK_FONT_FAMILY;
}

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (canvasCtx !== undefined) return canvasCtx;
  if (typeof document === "undefined") {
    canvasCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvasCtx = canvas.getContext("2d");
  } catch {
    canvasCtx = null;
  }
  return canvasCtx;
}

function isFullWidthCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    cp >= 0x1f300
  );
}

export function estimateTextWidthFallback(
  text: string,
  fontSize: number,
  fontWeight: "normal" | "bold"
): number {
  const weightScale = fontWeight === "bold" ? 1.04 : 1;
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isFullWidthCodePoint(cp)) {
      units += 1.02;
    } else if (ch === " " || ch === "\t") {
      units += 0.34;
    } else if (/[ilI1.,:;|!'`()]/.test(ch)) {
      units += 0.36;
    } else if (/[mwMW@%&]/.test(ch)) {
      units += 0.84;
    } else if (/[A-Z]/.test(ch)) {
      units += 0.68;
    } else {
      units += 0.56;
    }
  }
  return units * fontSize * weightScale;
}

function measureTextWidth(
  text: string,
  fontSize: number,
  fontWeight: "normal" | "bold",
  fontStyle: "normal" | "italic",
  fontFamily?: string
): number {
  if (!text) return 0;
  const family = fontFamily ?? resolveActiveBodyFontFamily();
  const cacheKey = `${family}:${fontStyle}:${fontWeight}:${fontSize}:${text}`;
  const cached = textWidthCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const ctx = getMeasureContext();
  let width: number;
  if (ctx) {
    ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${family}`;
    width = ctx.measureText(text).width;
  } else {
    width = estimateTextWidthFallback(text, fontSize, fontWeight);
  }

  if (textWidthCache.size > 4000) {
    textWidthCache.clear();
  }
  textWidthCache.set(cacheKey, width);
  return width;
}

export function clearMeasureCache(): void {
  textWidthCache.clear();
}

function wrapParagraph(
  paragraph: string,
  maxWidth: number,
  fontSize: number,
  fontWeight: "normal" | "bold",
  fontStyle: "normal" | "italic"
): string[] {
  if (!paragraph) return [""];
  if (measureTextWidth(paragraph, fontSize, fontWeight, fontStyle) <= maxWidth) {
    return [paragraph];
  }

  const lines: string[] = [];
  let current = "";
  const chars = Array.from(paragraph);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = current + ch;
    if (current.length > 0 && measureTextWidth(next, fontSize, fontWeight, fontStyle) > maxWidth) {
      const lastSpace = current.lastIndexOf(" ");
      if (lastSpace > current.length * 0.4 && lastSpace < current.length - 1) {
        lines.push(current.slice(0, lastSpace));
        current = current.slice(lastSpace + 1) + ch;
      } else {
        lines.push(current);
        current = ch === " " ? "" : ch;
      }
    } else {
      current = next;
    }
  }
  if (current.length > 0 || lines.length === 0) {
    lines.push(current);
  }
  return lines;
}

function computeImageBox(node: MindMapNode): { width: number; height: number } | undefined {
  if (!node.image?.src) return undefined;
  const rawW = node.image.width && node.image.width > 0 ? node.image.width : 160;
  const rawH = node.image.height && node.image.height > 0 ? node.image.height : 100;
  const ratio = Math.min(1, MAX_IMAGE_WIDTH / rawW, MAX_IMAGE_HEIGHT / rawH);
  return {
    width: Math.max(24, Math.round(rawW * ratio)),
    height: Math.max(24, Math.round(rawH * ratio)),
  };
}

function computeFormulaBox(node: MindMapNode, yOffset: number): MeasuredFormulaBox | undefined {
  const rawTex = node.formula?.tex?.trim();
  if (!rawTex) return undefined;

  const stripped = rawTex
    .replace(/\\(?:left|right|displaystyle|mathrm|mathbf|text|boldsymbol)\b/g, "")
    .replace(/[{}]/g, "");
  const lines = stripped.split(/\\\\|\n/);
  const fontSize = 13.5;

  let maxLinePx = 40;
  for (const line of lines) {
    let px = 0;
    for (const ch of line) {
      const cp = ch.codePointAt(0) ?? 0;
      px += isFullWidthCodePoint(cp) ? fontSize * 1.15 : 8.8;
    }
    if (px > maxLinePx) maxLinePx = px;
  }

  const hasTallOp =
    /\\(?:d?frac|sum|prod|int|lim|begin\{(?:matrix|pmatrix|bmatrix|cases|aligned)\})/.test(rawTex);
  const hasMatrix = /\\begin\{(?:matrix|pmatrix|bmatrix|cases)\}/.test(rawTex);

  const estWidth = Math.ceil(Math.min(MAX_FORMULA_WIDTH, Math.max(96, maxLinePx + 36)));
  const perLineH = hasMatrix ? 54 : hasTallOp ? 44 : 30;
  const height = Math.min(
    320,
    Math.max(38, lines.length * perLineH + (lines.length > 1 ? 14 : 10))
  );

  return {
    width: estWidth,
    height,
    fontSize,
    y: yOffset,
  };
}

function computeCodeBox(node: MindMapNode, yOffset: number): MeasuredCodeBox | undefined {
  if (!node.code?.code) return undefined;
  const lines =
    node.code.tokens && node.code.tokens.length > 0
      ? node.code.tokens
      : tokenizeMindMapCode(node.code.code, node.code.lang ?? "c");

  const lineCount = Math.max(1, lines.length);
  const showLineNumbers =
    node.code.lineNumbers !== undefined ? node.code.lineNumbers : lineCount > 1;
  const lineHeight = 16;
  const headerHeight = 24;
  const gutterWidth = showLineNumbers ? Math.max(22, String(lineCount).length * 8 + 12) : 0;

  let maxLinePx = 0;
  const ctx = getMeasureContext();
  for (const row of lines) {
    const plain = row.map(t => t.text).join("");
    let px: number;
    if (ctx) {
      px = measureTextWidth(plain, 11.5, "normal", "normal", MONO_FONT_FAMILY);
    } else {
      let units = 0;
      for (const ch of plain) {
        const cp = ch.codePointAt(0) ?? 0;
        units += isFullWidthCodePoint(cp) ? 1.72 : 1;
      }
      px = units * 7.0;
    }
    if (px > maxLinePx) maxLinePx = px;
  }

  const headerTitle = `${node.code.title ?? ""} ${node.code.lang ?? "Code"}`.trim();
  const minHeaderW = Math.max(132, headerTitle.length * 8 + 56);
  const width = Math.ceil(
    Math.min(MAX_CODE_WIDTH, Math.max(minHeaderW, gutterWidth + maxLinePx + 24))
  );
  const bodyPadY = 12;
  const height = Math.ceil(headerHeight + lineCount * lineHeight + bodyPadY);

  return {
    width,
    height,
    y: yOffset,
    lines,
    lineHeight,
    headerHeight,
    gutterWidth,
    showLineNumbers,
  };
}

function countMapNodes(node: MindMapNode): number {
  let total = 1;
  for (const c of node.children ?? []) {
    total += countMapNodes(c);
  }
  return total;
}

function computeNestedBox(
  node: MindMapNode,
  yOffset: number,
  nestedLayout?: LayoutResult
): MeasuredNestedBox | undefined {
  if (!node.nestedMap?.doc) return undefined;
  const doc = node.nestedMap.doc;
  const nodeCount =
    countMapNodes(doc.root) +
    (doc.floatingNodes ?? []).reduce((acc, fn) => acc + countMapNodes(fn), 0);
  const expanded = node.nestedMap.expanded !== false;
  const headerHeight = 26;

  if (!expanded || !nestedLayout) {
    return {
      width: 210,
      height: 30,
      y: yOffset,
      headerHeight: 30,
      expanded: false,
      nodeCount,
      scale: 1,
      layout: nestedLayout,
    };
  }

  const maxH = Math.max(140, Math.min(360, node.nestedMap.maxHeight ?? DEFAULT_NESTED_HEIGHT));
  const bw = Math.max(120, nestedLayout.bounds.width + 24);
  const bh = Math.max(80, nestedLayout.bounds.height + 24);
  const availH = maxH - headerHeight;
  const availW = MAX_NESTED_WIDTH - 16;
  const scale = Math.min(1, availW / bw, availH / bh);

  const canvasW = Math.max(220, Math.min(MAX_NESTED_WIDTH, Math.ceil(bw * scale) + 12));
  const canvasH = Math.max(110, Math.min(availH, Math.ceil(bh * scale) + 12));

  return {
    width: canvasW,
    height: headerHeight + canvasH,
    y: yOffset,
    headerHeight,
    expanded: true,
    nodeCount,
    scale,
    layout: nestedLayout,
  };
}

export function measureNode(
  node: MindMapNode,
  depth: number,
  isRoot: boolean,
  _theme: MindMapThemeTokens,
  nestedLayout?: LayoutResult
): MeasuredNodeSize {
  const defaultFontSize = isRoot ? 18 : depth === 1 ? 15 : 13.5;
  const fontSize =
    node.style?.fontSize && node.style.fontSize > 0 ? node.style.fontSize : defaultFontSize;
  const fontWeight: "normal" | "bold" =
    node.style?.fontWeight ?? (isRoot || depth === 1 ? "bold" : "normal");
  const fontStyle: "normal" | "italic" = node.style?.fontStyle ?? "normal";
  const lineHeight = Math.max(16, Math.round(fontSize * 1.42));

  const padX = isRoot ? 22 : depth === 1 ? 16 : 12;
  const padY = isRoot ? 12 : depth === 1 ? 9 : 7;

  const rawTopic = node.topic ?? "";
  const hasRichPayload = Boolean(
    node.image?.src || node.formula?.tex || node.code?.code || node.nestedMap?.doc
  );
  const hideEmptyTopic = hasRichPayload && rawTopic.trim().length === 0;

  let lines: string[] = [];
  let textBlockWidth = 0;
  let textBlockHeight = 0;
  if (!hideEmptyTopic) {
    const topicText = rawTopic.length > 0 ? rawTopic : " ";
    const paragraphs = topicText.split(/\r?\n/);
    for (const para of paragraphs) {
      lines.push(...wrapParagraph(para, MAX_TEXT_WIDTH, fontSize, fontWeight, fontStyle));
    }
    if (lines.length === 0) lines.push("");
    let maxLineWidth = 0;
    for (const line of lines) {
      const w = measureTextWidth(line, fontSize, fontWeight, fontStyle);
      if (w > maxLineWidth) maxLineWidth = w;
    }
    textBlockWidth = Math.ceil(Math.max(12, maxLineWidth));
    textBlockHeight = lines.length * lineHeight;
  }

  const iconCount = node.icons?.length ?? 0;
  const iconsWidth = iconCount > 0 ? iconCount * ICON_SIZE + (iconCount - 1) * ICON_GAP + 6 : 0;

  const badgeCount = (node.note ? 1 : 0) + (node.hyperlink ? 1 : 0);
  const badgesWidth =
    badgeCount > 0 ? badgeCount * BADGE_SIZE + (badgeCount - 1) * BADGE_GAP + 6 : 0;

  const rawImage = computeImageBox(node);
  let cursorY = padY;

  const imageBox = rawImage;
  if (rawImage) {
    cursorY += rawImage.height + (hideEmptyTopic ? 0 : 8);
  }

  const textY = cursorY;
  const headerRowHeight = hideEmptyTopic
    ? iconCount > 0 || badgeCount > 0
      ? Math.max(ICON_SIZE, BADGE_SIZE)
      : 0
    : Math.max(textBlockHeight, iconCount > 0 ? ICON_SIZE : 0);

  if (headerRowHeight > 0) {
    cursorY += headerRowHeight;
  }

  const gapAfterRow = headerRowHeight > 0 || rawImage ? 8 : 0;

  const formulaBox = computeFormulaBox(node, cursorY + (node.formula?.tex ? gapAfterRow : 0));
  if (formulaBox) {
    cursorY = formulaBox.y + formulaBox.height;
  }

  const codeBox = computeCodeBox(node, cursorY + (node.code?.code ? (cursorY > padY ? 8 : 0) : 0));
  if (codeBox) {
    cursorY = codeBox.y + codeBox.height;
  }

  const nestedBox = computeNestedBox(
    node,
    cursorY + (node.nestedMap?.doc ? (cursorY > padY ? 8 : 0) : 0),
    nestedLayout
  );
  if (nestedBox) {
    cursorY = nestedBox.y + nestedBox.height;
  }

  const topRowWidth = hideEmptyTopic
    ? iconsWidth + badgesWidth
    : iconsWidth + textBlockWidth + badgesWidth;

  const contentWidth = Math.max(
    topRowWidth,
    imageBox ? imageBox.width : 0,
    formulaBox ? formulaBox.width : 0,
    codeBox ? codeBox.width : 0,
    nestedBox ? nestedBox.width : 0,
    isRoot ? 48 : 28
  );
  const contentHeight = Math.max(cursorY - padY, isRoot ? 20 : 16);

  const width = Math.ceil(contentWidth + padX * 2);
  const height = Math.ceil(contentHeight + padY * 2);

  return {
    width,
    height,
    lines,
    lineHeight,
    fontSize,
    fontWeight,
    fontStyle,
    textX: padX + iconsWidth,
    textY,
    iconsWidth,
    imageBox,
    formulaBox,
    codeBox,
    nestedBox,
    badgesWidth,
  };
}
