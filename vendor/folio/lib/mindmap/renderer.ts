import { buildWatermarkSvgMarkup, type ResolvedFolioWatermark } from "../watermark.js";
import { getCodeBlockPalette } from "./code-tokens.js";
import { mmText } from "./i18n.js";
import { sanitizeHref, sanitizeImageSrc, sanitizeMathMl } from "./sanitize.js";
import type {
  BoundaryLayout,
  CollapseAnchor,
  EdgePath,
  LayoutBounds,
  LayoutResult,
  MindMapThemeTokens,
  NodeBox,
  NodeShape,
  RelationLayout,
  SpineDecoration,
  SummaryLayout,
} from "./types.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const ICON_SIZE = 18;
const ICON_GAP = 4;
const BADGE_SIZE = 16;
const BADGE_GAP = 4;

const BODY_FONT_STACK =
  'system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const MONO_FONT_STACK =
  '"Folio Maple Mono", "Maple Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

export interface MindMapIconUrls {
  copy: string;
  external: string;
  note: string;
}

export interface MindMapRenderState {
  selectedIds?: Set<string> | string[];
  editingNodeId?: string | null;
  hoveredNodeId?: string | null;
  nestedZooms?: Map<string, number>;
}

export interface MindMapRendererOptions {
  showGrid?: boolean;
  inlineIcons?: boolean;
  iconUrls?: MindMapIconUrls;
  resolveImageUrl?: (src: string) => Promise<string | null> | string | null;
  resolvedImages?: Map<string, string>;
}

export interface StandaloneSvgOptions {
  padding?: number;
  background?: boolean;
  showGrid?: boolean;
  title?: string;
  resolvedImages?: Map<string, string>;
  inlineIcons?: boolean;
  iconUrls?: MindMapIconUrls;
  collapseAnchorMode?: "all" | "collapsed-only" | "none";
  minWidth?: number;
  minHeight?: number;
  /** Embedded `<style>` rules (MathML styling + Base64 `@font-face`). */
  extraCss?: string;
  /** Optional unified Folio watermark rendered into the standalone SVG. */
  watermark?: ResolvedFolioWatermark | null;
  /** Render formulas as pure SVG `<text>` instead of `<foreignObject>` (Safari canvas fallback). */
  formulaAsPlainText?: boolean;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmt(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function safeIdSlug(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function toSelectedSet(ids?: Set<string> | string[]): Set<string> {
  if (!ids) return new Set();
  return ids instanceof Set ? ids : new Set(ids);
}

function collectRelationColors(layout: LayoutResult, colors: Set<string>): void {
  for (const r of layout.relations) {
    colors.add(r.stroke);
  }
  for (const n of layout.nodes) {
    if (n.measured.nestedBox?.layout) {
      collectRelationColors(n.measured.nestedBox.layout, colors);
    }
  }
}

function collectCodeClipDefs(
  layout: LayoutResult,
  prefix: string,
  out: string[],
  nestDepth = 0
): void {
  for (const box of layout.nodes) {
    const cb = box.measured.codeBox;
    if (box.node.code?.code && cb) {
      const padX =
        box.depth === 0 && !box.isFloating ? 22 : box.depth === 1 && !box.isFloating ? 16 : 12;
      const cx = fmt(box.x + Math.max(padX, (box.width - cb.width) / 2));
      const cy = fmt(box.y + cb.y);
      const bodyY = fmt(cy + cb.headerHeight);
      const bodyH = fmt(Math.max(1, cb.height - cb.headerHeight));
      const clipId = `${prefix}-code-clip-${nestDepth}-${safeIdSlug(box.node.id)}`;
      out.push(
        `<clipPath id="${clipId}"><rect x="${fmt(cx + 4)}" y="${bodyY}" width="${fmt(Math.max(1, cb.width - 8))}" height="${bodyH}" /></clipPath>`
      );
    }
    if (box.measured.nestedBox?.layout && nestDepth < 2) {
      collectCodeClipDefs(box.measured.nestedBox.layout, prefix, out, nestDepth + 1);
    }
  }
}

function renderDefsMarkup(
  theme: MindMapThemeTokens,
  markerPrefix: string,
  layout: LayoutResult,
  inlineIcons = false,
  extraCss?: string
): string {
  const parts: string[] = [];
  if (extraCss && extraCss.trim()) {
    const safeCss = extraCss.replace(/]]>/g, "]]&gt;");
    parts.push(`<style><![CDATA[\n${safeCss}\n]]></style>`);
  }

  parts.push(
    `<pattern id="${markerPrefix}-grid" width="24" height="24" patternUnits="userSpaceOnUse">`,
    `<circle cx="12" cy="12" r="1" fill="${escapeXml(theme.gridColor)}" opacity="0.65" />`,
    `</pattern>`
  );

  if (inlineIcons) {
    parts.push(
      `<symbol id="${markerPrefix}-icon-external" viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>`,
      `<symbol id="${markerPrefix}-icon-note" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></g></symbol>`,
      `<symbol id="${markerPrefix}-icon-copy" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></g></symbol>`
    );
  }

  const colors = new Set<string>([theme.relationColor]);
  collectRelationColors(layout, colors);
  for (const color of colors) {
    const id = `${markerPrefix}-arrow-${color.replace(/[^a-zA-Z0-9]/g, "_")}`;
    parts.push(
      `<marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">`,
      `<path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="${escapeXml(color)}" />`,
      `</marker>`
    );
  }

  collectCodeClipDefs(layout, markerPrefix, parts, 0);
  return parts.join("");
}

function markerIdForColor(prefix: string, color: string): string {
  return `${prefix}-arrow-${color.replace(/[^a-zA-Z0-9]/g, "_")}`;
}

function renderBoundariesMarkup(boundaries: BoundaryLayout[]): string {
  return boundaries
    .map(b => {
      const dashAttr = b.dash ? ` stroke-dasharray="6 4"` : "";
      const label = b.boundary.label
        ? `<text x="${b.labelX}" y="${b.labelY}" font-size="12" font-weight="600" fill="${escapeXml(b.labelColor)}">${escapeXml(b.boundary.label)}</text>`
        : "";
      return [
        `<g data-mm-boundary="${escapeXml(b.boundary.id)}">`,
        `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="12" ry="12" fill="${escapeXml(b.fill)}" stroke="${escapeXml(b.stroke)}" stroke-width="1.5"${dashAttr} />`,
        label,
        `</g>`,
      ].join("");
    })
    .join("");
}

function renderDecorationsMarkup(decorations: SpineDecoration[]): string {
  return decorations
    .map(dec => {
      const fill = dec.fill ? escapeXml(dec.fill) : "none";
      const sw = dec.kind === "fishbone-spine" ? "2.6" : "2.2";
      return `<path data-mm-decoration="${dec.kind}" d="${escapeXml(dec.d)}" stroke="${escapeXml(dec.stroke)}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" fill="${fill}" />`;
    })
    .join("");
}

function renderEdgesMarkup(edges: EdgePath[], theme: MindMapThemeTokens): string {
  return edges
    .map(e => {
      const dash = e.dash
        ? ` stroke-dasharray="${escapeXml(e.dash)}"`
        : theme.sketch && !e.isMain
          ? ` stroke-dasharray="6 1.5"`
          : "";
      return `<path data-mm-edge="${escapeXml(e.id)}" data-from="${escapeXml(e.fromId)}" data-to="${escapeXml(e.toId)}" d="${escapeXml(e.d)}" fill="none" stroke="${escapeXml(e.color)}" stroke-width="${e.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${dash} />`;
    })
    .join("");
}

function renderSummariesMarkup(summaries: SummaryLayout[]): string {
  return summaries
    .map(s =>
      [
        `<g data-mm-summary="${escapeXml(s.summary.id)}">`,
        `<path d="${escapeXml(s.d)}" fill="none" stroke="${escapeXml(s.color)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />`,
        `<text x="${s.labelX}" y="${s.labelY}" text-anchor="${s.textAnchor}" dominant-baseline="central" font-size="13" font-weight="600" fill="${escapeXml(s.color)}">${escapeXml(s.summary.label)}</text>`,
        `</g>`,
      ].join("")
    )
    .join("");
}

function renderSingleIcon(token: string, x: number, y: number, theme: MindMapThemeTokens): string {
  const cx = fmt(x + ICON_SIZE / 2);
  const cy = fmt(y + ICON_SIZE / 2);

  if (token.startsWith("priority:")) {
    const level = token.slice("priority:".length);
    const palette: Record<string, string> = {
      "1": "#ef4444",
      "2": "#f97316",
      "3": "#eab308",
      "4": "#3b82f6",
      "5": "#64748b",
    };
    const fill = palette[level] ?? theme.accentColor;
    return [
      `<g data-mm-icon="${escapeXml(token)}">`,
      `<circle cx="${cx}" cy="${cy}" r="8" fill="${fill}" />`,
      `<text x="${cx}" y="${fmt(cy + 3.5)}" text-anchor="middle" font-size="10" font-weight="700" fill="#ffffff">${escapeXml(`P${level}`)}</text>`,
      `</g>`,
    ].join("");
  }

  if (token.startsWith("progress:")) {
    const raw = Number.parseFloat(token.slice("progress:".length));
    const pct = Math.max(0, Math.min(100, Number.isFinite(raw) ? raw : 0));
    const r = 6;
    const circ = 2 * Math.PI * r;
    const filled = fmt((pct / 100) * circ);
    const stroke = pct >= 100 ? "#22c55e" : theme.accentColor;
    return [
      `<g data-mm-icon="${escapeXml(token)}">`,
      `<circle cx="${cx}" cy="${cy}" r="7.5" fill="none" stroke="${escapeXml(theme.nodeBorder)}" stroke-width="1.2" />`,
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="3.5" stroke-dasharray="${filled} ${fmt(circ)}" transform="rotate(-90 ${cx} ${cy})" />`,
      `</g>`,
    ].join("");
  }

  if (token.startsWith("flag:")) {
    const color = token.slice("flag:".length) || theme.accentColor;
    return [
      `<g data-mm-icon="${escapeXml(token)}">`,
      `<line x1="${fmt(x + 4)}" y1="${fmt(y + 3)}" x2="${fmt(x + 4)}" y2="${fmt(y + 15)}" stroke="${escapeXml(color)}" stroke-width="1.8" stroke-linecap="round" />`,
      `<polygon points="${fmt(x + 5)},${fmt(y + 3)} ${fmt(x + 15)},${fmt(y + 6.5)} ${fmt(x + 5)},${fmt(y + 10)}" fill="${escapeXml(color)}" />`,
      `</g>`,
    ].join("");
  }

  if (token.startsWith("star:")) {
    const color = token.slice("star:".length) || "#eab308";
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? 7.5 : 3.3;
      const angle = (i * Math.PI) / 5 - Math.PI / 2;
      pts.push(`${fmt(cx + Math.cos(angle) * rad)},${fmt(cy + Math.sin(angle) * rad)}`);
    }
    return `<polygon data-mm-icon="${escapeXml(token)}" points="${pts.join(" ")}" fill="${escapeXml(color)}" />`;
  }

  const emoji = token.startsWith("emoji:") ? token.slice("emoji:".length) : token;
  return `<text data-mm-icon="${escapeXml(token)}" x="${cx}" y="${fmt(cy + 4.8)}" text-anchor="middle" font-size="14">${escapeXml(emoji)}</text>`;
}

function estimateRelationLabelWidth(label: string): number {
  let units = 0;
  for (const ch of label) {
    const cp = ch.codePointAt(0) ?? 0;
    units += cp >= 0x2e80 ? 12 : 6.8;
  }
  return Math.max(36, Math.ceil(units) + 14);
}

function renderFormulaMarkup(
  box: NodeBox,
  theme: MindMapThemeTokens,
  fg: string,
  formulaAsPlainText = false
): string {
  const { node, measured, x, y, width } = box;
  const fb = measured.formulaBox;
  if (!node.formula?.tex || !fb) return "";

  const padX =
    box.depth === 0 && !box.isFloating ? 22 : box.depth === 1 && !box.isFloating ? 16 : 12;
  const fx = fmt(x + Math.max(padX, (width - fb.width) / 2));
  const fy = fmt(y + fb.y);
  const bg = theme.mode === "dark" ? "rgba(255, 255, 255, 0.06)" : "rgba(30, 29, 26, 0.035)";
  const border = theme.mode === "dark" ? "rgba(255, 255, 255, 0.14)" : "rgba(30, 29, 26, 0.12)";

  if (formulaAsPlainText) {
    return [
      `<g data-mm-formula="${escapeXml(node.id)}">`,
      `<rect x="${fx}" y="${fy}" width="${fb.width}" height="${fb.height}" rx="6" ry="6" fill="${bg}" stroke="${border}" stroke-width="1" />`,
      `<text x="${fmt(fx + fb.width / 2)}" y="${fmt(fy + fb.height / 2 + fb.fontSize * 0.34)}" text-anchor="middle" font-family="'Latin Modern Math','STIX Two Math','Times New Roman',serif" font-style="italic" font-size="${fb.fontSize}" fill="${escapeXml(fg)}">${escapeXml(node.formula.tex)}</text>`,
      `</g>`,
    ].join("");
  }

  const safeMath = node.formula.mathml ? sanitizeMathMl(node.formula.mathml) : "";
  const mathContent = safeMath
    ? safeMath
    : `<span style="font-family:'Latin Modern Math','STIX Two Math','Times New Roman',serif;font-style:italic">${escapeXml(node.formula.tex)}</span>`;

  return [
    `<g data-mm-formula="${escapeXml(node.id)}">`,
    `<rect x="${fx}" y="${fy}" width="${fb.width}" height="${fb.height}" rx="6" ry="6" fill="${bg}" stroke="${border}" stroke-width="1" />`,
    `<foreignObject x="${fx}" y="${fy}" width="${fb.width}" height="${fb.height}">`,
    `<div xmlns="http://www.w3.org/1999/xhtml" class="folio-mm-formula-box" style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;box-sizing:border-box;padding:2px 6px;overflow:hidden;color:${escapeXml(fg)};font-size:${fb.fontSize}px;line-height:1.25;">${mathContent}</div>`,
    `</foreignObject>`,
    `</g>`,
  ].join("");
}

function renderCodeBlockMarkup(
  box: NodeBox,
  theme: MindMapThemeTokens,
  interactive: boolean,
  inlineIconPrefix: string | undefined,
  iconUrls: MindMapIconUrls | undefined,
  markerPrefix: string,
  nestDepth: number
): string {
  const { node, measured, x, y, width } = box;
  const cb = measured.codeBox;
  if (!node.code?.code || !cb) return "";

  const pal = getCodeBlockPalette(theme.mode);
  const padX =
    box.depth === 0 && !box.isFloating ? 22 : box.depth === 1 && !box.isFloating ? 16 : 12;
  const cx = fmt(x + Math.max(padX, (width - cb.width) / 2));
  const cy = fmt(y + cb.y);
  const langLabel = (node.code.title || node.code.lang || "Code").trim();
  const bodyY = cy + cb.headerHeight;
  const codeStartX = cx + 8 + (cb.showLineNumbers ? cb.gutterWidth : 0);
  const clipId = `${markerPrefix}-code-clip-${nestDepth}-${safeIdSlug(node.id)}`;

  const linesSvg = cb.lines
    .map((tokens, idx) => {
      const ly = fmt(bodyY + 7 + idx * cb.lineHeight + 10.5);
      const lnMarkup = cb.showLineNumbers
        ? `<text x="${fmt(cx + cb.gutterWidth)}" y="${ly}" text-anchor="end" font-family="${escapeXml(MONO_FONT_STACK)}" font-size="10.5" fill="${pal.muted}">${idx + 1}</text>`
        : "";
      const tspans = tokens
        .map(tok => {
          const tokColor =
            theme.mode === "dark" ? tok.darkColor || tok.color || pal.fg : tok.color || pal.fg;
          const fsAttr =
            tok.fontStyle === "italic"
              ? ` font-style="italic"`
              : tok.fontStyle === "bold"
                ? ` font-weight="700"`
                : "";
          return `<tspan fill="${escapeXml(tokColor)}"${fsAttr}>${escapeXml(tok.text)}</tspan>`;
        })
        .join("");
      return `${lnMarkup}<text x="${fmt(codeStartX)}" y="${ly}" xml:space="preserve" font-family="${escapeXml(MONO_FONT_STACK)}" font-size="11.5" fill="${pal.fg}">${tspans}</text>`;
    })
    .join("");

  const copyIconHref = inlineIconPrefix ? `#${inlineIconPrefix}-icon-copy` : iconUrls?.copy;

  const copySvgInner = copyIconHref
    ? `<use href="${escapeXml(copyIconHref)}" />`
    : `<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>`;

  const copyBtnMarkup = interactive
    ? `<g data-mm-copy-code="${escapeXml(node.id)}" role="button" tabindex="-1" style="cursor:pointer"><rect x="${fmt(cx + cb.width - 24)}" y="${fmt(cy + 3)}" width="20" height="18" rx="4" fill="transparent" /><svg x="${fmt(cx + cb.width - 20)}" y="${fmt(cy + 5)}" width="13" height="13" viewBox="0 0 24 24" fill="none" color="${pal.muted}" stroke="${pal.muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${copySvgInner}</svg></g>`
    : "";

  return [
    `<g data-mm-code="${escapeXml(node.id)}">`,
    `<rect x="${cx}" y="${cy}" width="${cb.width}" height="${cb.height}" rx="6" ry="6" fill="${pal.bg}" stroke="${pal.border}" stroke-width="1" />`,
    `<path d="M ${cx} ${fmt(cy + 6)} Q ${cx} ${cy} ${fmt(cx + 6)} ${cy} L ${fmt(cx + cb.width - 6)} ${cy} Q ${fmt(cx + cb.width)} ${cy} ${fmt(cx + cb.width)} ${fmt(cy + 6)} L ${fmt(cx + cb.width)} ${fmt(bodyY)} L ${cx} ${fmt(bodyY)} Z" fill="${pal.headerBg}" />`,
    `<line x1="${cx}" y1="${fmt(bodyY)}" x2="${fmt(cx + cb.width)}" y2="${fmt(bodyY)}" stroke="${pal.border}" stroke-width="1" />`,
    `<text x="${fmt(cx + 10)}" y="${fmt(cy + 15.5)}" font-family="${escapeXml(MONO_FONT_STACK)}" font-size="11" font-weight="600" fill="${pal.accent}">${escapeXml(langLabel)}</text>`,
    copyBtnMarkup,
    `<g clip-path="url(#${clipId})">${linesSvg}</g>`,
    `</g>`,
  ].join("");
}

function renderNestedLayoutLayers(
  layout: LayoutResult,
  theme: MindMapThemeTokens,
  prefix: string,
  resolvedImages?: Map<string, string>,
  inlineIconPrefix?: string,
  iconUrls?: MindMapIconUrls,
  interactive = true,
  nestedZooms?: Map<string, number>,
  nestDepth = 1,
  formulaAsPlainText = false
): string {
  const regularNodes = layout.nodes.filter(n => !n.isFloating);
  const floatingNodes = layout.nodes.filter(n => n.isFloating);
  return [
    `<g data-mm-layer="boundaries">${renderBoundariesMarkup(layout.boundaries)}</g>`,
    `<g data-mm-layer="decorations">${renderDecorationsMarkup(layout.decorations)}</g>`,
    `<g data-mm-layer="edges">${renderEdgesMarkup(layout.edges, theme)}</g>`,
    `<g data-mm-layer="summaries">${renderSummariesMarkup(layout.summaries)}</g>`,
    `<g data-mm-layer="nodes">${regularNodes.map(n => renderNodeBoxMarkup(n, theme, false, false, resolvedImages, inlineIconPrefix, iconUrls, interactive, nestedZooms, nestDepth, prefix, formulaAsPlainText)).join("")}</g>`,
    `<g data-mm-layer="floating">${floatingNodes.map(n => renderNodeBoxMarkup(n, theme, false, false, resolvedImages, inlineIconPrefix, iconUrls, interactive, nestedZooms, nestDepth, prefix, formulaAsPlainText)).join("")}</g>`,
    `<g data-mm-layer="relations">${renderRelationsMarkup(layout.relations, prefix, theme)}</g>`,
  ].join("");
}

function renderNestedMapMarkup(
  box: NodeBox,
  theme: MindMapThemeTokens,
  resolvedImages?: Map<string, string>,
  inlineIconPrefix?: string,
  iconUrls?: MindMapIconUrls,
  interactive = true,
  nestedZooms?: Map<string, number>,
  nestDepth = 0,
  markerPrefix = "mm-exp",
  formulaAsPlainText = false
): string {
  const { node, measured, x, y, width } = box;
  const nb = measured.nestedBox;
  if (!nb) return "";

  const padX =
    box.depth === 0 && !box.isFloating ? 22 : box.depth === 1 && !box.isFloating ? 16 : 12;
  const nx = fmt(x + Math.max(padX, (width - nb.width) / 2));
  const ny = fmt(y + nb.y);
  const headerBg = theme.mode === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(30, 29, 26, 0.05)";
  const border = box.branchColor || theme.accentColor;

  if (!nb.expanded || !nb.layout) {
    const collapsedLabel = mmText(
      `子导图（${nb.nodeCount} 节点）· 点击展开`,
      `Sub-map (${nb.nodeCount} nodes) · Click to expand`
    );
    return [
      `<g data-mm-nested="${escapeXml(node.id)}" data-mm-nested-toggle="${escapeXml(node.id)}" role="button" tabindex="-1" style="cursor:pointer">`,
      `<rect x="${nx}" y="${ny}" width="${nb.width}" height="${nb.height}" rx="6" ry="6" fill="${headerBg}" stroke="${escapeXml(border)}" stroke-width="1.2" stroke-dasharray="4 3" />`,
      `<text x="${fmt(nx + 10)}" y="${fmt(ny + 19)}" font-size="11.5" font-weight="600" fill="${escapeXml(border)}">${escapeXml(collapsedLabel)}</text>`,
      `</g>`,
    ].join("");
  }

  const innerX = fmt(nx + 4);
  const innerY = fmt(ny + nb.headerHeight + 2);
  const innerW = fmt(Math.max(40, nb.width - 8));
  const innerH = fmt(Math.max(40, nb.height - nb.headerHeight - 6));
  const b = nb.layout.bounds;
  const pad = 16;
  const zoomFactor = Math.max(0.4, Math.min(3, nestedZooms?.get(node.id) ?? 1));
  const rawVbW = b.width + pad * 2;
  const rawVbH = b.height + pad * 2;
  const vbW = fmt(rawVbW / zoomFactor);
  const vbH = fmt(rawVbH / zoomFactor);
  const vbX = fmt(b.minX - pad + (rawVbW - vbW) / 2);
  const vbY = fmt(b.minY - pad + (rawVbH - vbH) / 2);

  const collapseText = mmText("收起", "Fold");
  const controlsMarkup = interactive
    ? [
        `<g data-mm-nested-zoom="${escapeXml(node.id)}" data-zoom-act="out" role="button" tabindex="-1" style="cursor:pointer"><rect x="${fmt(nx + nb.width - 78)}" y="${fmt(ny + 4)}" width="18" height="18" rx="4" fill="${escapeXml(theme.panelBackground)}" stroke="${escapeXml(theme.panelBorder)}" stroke-width="1" /><text x="${fmt(nx + nb.width - 69)}" y="${fmt(ny + 16.5)}" text-anchor="middle" font-size="12" font-weight="700" fill="${escapeXml(theme.panelColor)}">−</text></g>`,
        `<g data-mm-nested-zoom="${escapeXml(node.id)}" data-zoom-act="in" role="button" tabindex="-1" style="cursor:pointer"><rect x="${fmt(nx + nb.width - 56)}" y="${fmt(ny + 4)}" width="18" height="18" rx="4" fill="${escapeXml(theme.panelBackground)}" stroke="${escapeXml(theme.panelBorder)}" stroke-width="1" /><text x="${fmt(nx + nb.width - 47)}" y="${fmt(ny + 16.5)}" text-anchor="middle" font-size="12" font-weight="700" fill="${escapeXml(theme.panelColor)}">+</text></g>`,
        `<g data-mm-nested-toggle="${escapeXml(node.id)}" role="button" tabindex="-1" style="cursor:pointer"><rect x="${fmt(nx + nb.width - 34)}" y="${fmt(ny + 4)}" width="28" height="18" rx="4" fill="${escapeXml(theme.panelBackground)}" stroke="${escapeXml(theme.panelBorder)}" stroke-width="1" /><text x="${fmt(nx + nb.width - 20)}" y="${fmt(ny + 16)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${escapeXml(theme.panelColor)}">${escapeXml(collapseText)}</text></g>`,
      ].join("")
    : "";

  const nestedContent =
    nestDepth < 2
      ? renderNestedLayoutLayers(
          nb.layout,
          theme,
          markerPrefix,
          resolvedImages,
          inlineIconPrefix,
          iconUrls,
          interactive,
          nestedZooms,
          nestDepth + 1,
          formulaAsPlainText
        )
      : "";

  const headerTitle = mmText(`嵌套导图 · ${nb.nodeCount} 节点`, `Sub-map · ${nb.nodeCount} nodes`);

  return [
    `<g data-mm-nested="${escapeXml(node.id)}">`,
    `<rect x="${nx}" y="${ny}" width="${nb.width}" height="${nb.height}" rx="8" ry="8" fill="${escapeXml(theme.background)}" stroke="${escapeXml(border)}" stroke-width="1.3" />`,
    `<rect x="${nx}" y="${ny}" width="${nb.width}" height="${nb.headerHeight}" rx="8" ry="8" fill="${headerBg}" />`,
    `<line x1="${nx}" y1="${fmt(ny + nb.headerHeight)}" x2="${fmt(nx + nb.width)}" y2="${fmt(ny + nb.headerHeight)}" stroke="${escapeXml(theme.panelBorder)}" stroke-width="1" />`,
    `<text x="${fmt(nx + 10)}" y="${fmt(ny + 16.5)}" font-size="11" font-weight="600" fill="${escapeXml(border)}">${escapeXml(headerTitle)}</text>`,
    controlsMarkup,
    `<svg data-mm-nested-svg="${escapeXml(node.id)}" x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" preserveAspectRatio="xMidYMid meet">`,
    nestedContent,
    `</svg>`,
    `</g>`,
  ].join("");
}

function renderNodeBoxMarkup(
  box: NodeBox,
  theme: MindMapThemeTokens,
  isSelected: boolean,
  isEditing: boolean,
  resolvedImages?: Map<string, string>,
  inlineIconPrefix?: string,
  iconUrls?: MindMapIconUrls,
  interactive = true,
  nestedZooms?: Map<string, number>,
  nestDepth = 0,
  markerPrefix = "mm-exp",
  formulaAsPlainText = false
): string {
  const { node, measured, depth, x, y, width, height } = box;
  const isRoot = depth === 0 && !box.isFloating;
  const isMain = depth === 1 && !box.isFloating;

  const shape: NodeShape = node.style?.shape ?? "rounded";
  const defaultBg = isRoot
    ? theme.rootBackground
    : isMain
      ? theme.mainBackground
      : theme.nodeBackground;
  const defaultFg = isRoot ? theme.rootColor : isMain ? theme.mainColor : theme.nodeColor;
  const defaultBorder = isRoot ? theme.rootBorder : isMain ? box.branchColor : theme.nodeBorder;

  const bg = node.style?.background ?? defaultBg;
  const fg = node.style?.color ?? defaultFg;
  const border = node.style?.borderColor ?? defaultBorder;
  const borderStyle = node.style?.borderStyle ?? "solid";
  const dashAttr =
    borderStyle === "dashed"
      ? ` stroke-dasharray="5 3"`
      : borderStyle === "dotted"
        ? ` stroke-dasharray="2 3"`
        : theme.sketch && (isRoot || isMain)
          ? ` stroke-dasharray="10 1.5"`
          : "";

  const strokeWidth = isRoot ? 2 : isMain ? 1.8 : 1.2;

  let shapeMarkup = "";
  if (shape === "rounded") {
    const rx = isRoot ? 12 : isMain ? 8 : 6;
    shapeMarkup = `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" ry="${rx}" fill="${escapeXml(bg)}" stroke="${escapeXml(border)}" stroke-width="${strokeWidth}"${dashAttr} />`;
  } else if (shape === "rect") {
    shapeMarkup = `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="2" ry="2" fill="${escapeXml(bg)}" stroke="${escapeXml(border)}" stroke-width="${strokeWidth}"${dashAttr} />`;
  } else if (shape === "pill") {
    const rx = fmt(height / 2);
    shapeMarkup = `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" ry="${rx}" fill="${escapeXml(bg)}" stroke="${escapeXml(border)}" stroke-width="${strokeWidth}"${dashAttr} />`;
  } else if (shape === "underline") {
    shapeMarkup = [
      `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="transparent" />`,
      `<line x1="${x}" y1="${fmt(y + height - 1)}" x2="${fmt(x + width)}" y2="${fmt(y + height - 1)}" stroke="${escapeXml(box.branchColor)}" stroke-width="2"${dashAttr} />`,
    ].join("");
  } else {
    shapeMarkup = `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="transparent" />`;
  }

  const padY = isRoot ? 12 : isMain ? 9 : 7;

  // Image: ALWAYS prefer resolved data URLs from `resolvedImages` (including external URLs!)
  let imageMarkup = "";
  if (node.image?.src && measured.imageBox) {
    const safeRaw = sanitizeImageSrc(node.image.src);
    if (safeRaw) {
      const imgW = measured.imageBox.width;
      const imgH = measured.imageBox.height;
      const imgX = fmt(x + (width - imgW) / 2);
      const imgY = fmt(y + padY);
      const resolved = resolvedImages?.get(safeRaw) ?? resolvedImages?.get(node.image.src);
      const href = resolved ?? (safeRaw.startsWith("idb://") ? "" : safeRaw);
      imageMarkup = [
        `<rect x="${imgX}" y="${imgY}" width="${imgW}" height="${imgH}" rx="4" ry="4" fill="${escapeXml(theme.panelBackground)}" stroke="${escapeXml(theme.panelBorder)}" stroke-width="1" />`,
        `<image data-mm-image-src="${escapeXml(safeRaw)}" x="${imgX}" y="${imgY}" width="${imgW}" height="${imgH}" preserveAspectRatio="xMidYMid meet"${href ? ` href="${escapeXml(href)}"` : ""} />`,
      ].join("");
    }
  }

  const hasStackedBlocks = Boolean(
    measured.imageBox || measured.formulaBox || measured.codeBox || measured.nestedBox
  );
  const textBlockHeight = measured.lines.length * measured.lineHeight;
  const textBlockTop = hasStackedBlocks ? y + measured.textY : y + (height - textBlockHeight) / 2;

  let iconsMarkup = "";
  if (node.icons && node.icons.length > 0) {
    const padX = isRoot ? 22 : isMain ? 16 : 12;
    const iconY = fmt(textBlockTop + (measured.lineHeight - ICON_SIZE) / 2);
    iconsMarkup = node.icons
      .map((token, idx) =>
        renderSingleIcon(token, x + padX + idx * (ICON_SIZE + ICON_GAP), iconY, theme)
      )
      .join("");
  }

  let textMarkup = "";
  if (!isEditing && measured.lines.length > 0) {
    const textX = fmt(x + measured.textX);
    const firstBaselineY = fmt(textBlockTop + measured.lineHeight / 2 + measured.fontSize * 0.35);
    const td =
      node.style?.textDecoration === "line-through" ? ` text-decoration="line-through"` : "";
    const tspans = measured.lines
      .map((line, idx) => {
        const dy = idx === 0 ? 0 : measured.lineHeight;
        const safeLine = line === "" ? " " : line;
        return `<tspan x="${textX}" dy="${dy}">${escapeXml(safeLine)}</tspan>`;
      })
      .join("");
    textMarkup = `<text x="${textX}" y="${firstBaselineY}" font-size="${measured.fontSize}" font-weight="${measured.fontWeight}" font-style="${measured.fontStyle}" fill="${escapeXml(fg)}"${td}>${tspans}</text>`;
  }

  const formulaMarkup = renderFormulaMarkup(box, theme, fg, formulaAsPlainText);
  const codeMarkup = renderCodeBlockMarkup(
    box,
    theme,
    interactive,
    inlineIconPrefix,
    iconUrls,
    markerPrefix,
    nestDepth
  );
  const nestedMarkup = renderNestedMapMarkup(
    box,
    theme,
    resolvedImages,
    inlineIconPrefix,
    iconUrls,
    interactive,
    nestedZooms,
    nestDepth,
    markerPrefix,
    formulaAsPlainText
  );

  let badgesMarkup = "";
  const safeHyperlink = sanitizeHref(node.hyperlink);
  if (node.note || safeHyperlink) {
    const padX = isRoot ? 22 : isMain ? 16 : 12;
    const badgeY = fmt(textBlockTop + (measured.lineHeight - BADGE_SIZE) / 2);
    let cursorX = x + width - padX;
    const items: string[] = [];
    const extHref = inlineIconPrefix ? `#${inlineIconPrefix}-icon-external` : iconUrls?.external;
    const noteHref = inlineIconPrefix ? `#${inlineIconPrefix}-icon-note` : iconUrls?.note;

    if (safeHyperlink) {
      cursorX -= BADGE_SIZE;
      const extInner = extHref
        ? `<use href="${escapeXml(extHref)}" />`
        : `<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>`;
      items.push(
        `<g data-mm-link="${escapeXml(node.id)}" data-href="${escapeXml(safeHyperlink)}" role="button" tabindex="-1" style="cursor:pointer">`,
        `<rect x="${fmt(cursorX)}" y="${badgeY}" width="${BADGE_SIZE}" height="${BADGE_SIZE}" rx="4" fill="transparent" />`,
        `<svg x="${fmt(cursorX + 1)}" y="${fmt(badgeY + 1)}" width="14" height="14" viewBox="0 0 24 24" fill="none" color="${escapeXml(fg)}" stroke="${escapeXml(fg)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.82">${extInner}</svg>`,
        `</g>`
      );
      cursorX -= BADGE_GAP;
    }

    if (node.note) {
      cursorX -= BADGE_SIZE;
      const noteInner = noteHref
        ? `<use href="${escapeXml(noteHref)}" />`
        : `<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>`;
      items.push(
        `<g data-mm-note="${escapeXml(node.id)}" role="button" tabindex="-1" style="cursor:pointer">`,
        `<rect x="${fmt(cursorX)}" y="${badgeY}" width="${BADGE_SIZE}" height="${BADGE_SIZE}" rx="4" fill="transparent" />`,
        `<svg x="${fmt(cursorX + 1)}" y="${fmt(badgeY + 1)}" width="14" height="14" viewBox="0 0 24 24" fill="none" color="${escapeXml(fg)}" stroke="${escapeXml(fg)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.82">${noteInner}</svg>`,
        `</g>`
      );
    }

    badgesMarkup = items.join("");
  }

  const floatingAttr = box.isFloating ? ` data-mm-floating="1"` : "";
  const selectedAttr = isSelected ? ` data-mm-selected="1"` : "";
  return [
    `<g data-mm-node-id="${escapeXml(node.id)}" data-mm-depth="${depth}"${floatingAttr}${selectedAttr}>`,
    shapeMarkup,
    imageMarkup,
    iconsMarkup,
    textMarkup,
    formulaMarkup,
    codeMarkup,
    nestedMarkup,
    badgesMarkup,
    `</g>`,
  ].join("");
}

function renderRelationsMarkup(
  relations: RelationLayout[],
  markerPrefix: string,
  theme: MindMapThemeTokens
): string {
  return relations
    .map(r => {
      const endMarker = ` marker-end="url(#${escapeXml(markerIdForColor(markerPrefix, r.stroke))})"`;
      const startMarker = r.bidirectional
        ? ` marker-start="url(#${escapeXml(markerIdForColor(markerPrefix, r.stroke))})"`
        : "";
      const dash = r.strokeDasharray ? ` stroke-dasharray="${escapeXml(r.strokeDasharray)}"` : "";
      const pillW = r.relation.label ? estimateRelationLabelWidth(r.relation.label) : 0;
      const label = r.relation.label
        ? [
            `<rect x="${fmt(r.labelX - pillW / 2)}" y="${fmt(r.labelY - 10)}" width="${pillW}" height="20" rx="5" fill="${escapeXml(theme.background)}" stroke="${escapeXml(r.stroke)}" stroke-opacity="0.32" stroke-width="1" opacity="0.96" />`,
            `<text x="${r.labelX}" y="${fmt(r.labelY + 3.5)}" text-anchor="middle" font-size="11.5" font-weight="600" fill="${escapeXml(r.labelColor)}">${escapeXml(r.relation.label)}</text>`,
          ].join("")
        : "";
      return [
        `<g data-mm-relation="${escapeXml(r.relation.id)}">`,
        `<path d="${escapeXml(r.d)}" fill="none" stroke="${escapeXml(r.stroke)}" stroke-width="${r.strokeWidth}"${dash}${startMarker}${endMarker} />`,
        label,
        `</g>`,
      ].join("");
    })
    .join("");
}

function renderCollapseAnchorsMarkup(
  anchors: CollapseAnchor[],
  theme: MindMapThemeTokens,
  hoveredNodeId: string | null = null
): string {
  return anchors
    .map(a => {
      const label = a.expanded ? "−" : `+${a.hiddenCount}`;
      const r = a.expanded ? 8 : Math.max(9, 7 + label.length * 2.4);
      const fill = a.expanded ? theme.nodeBackground : a.color;
      const textFill = a.expanded ? a.color : "#ffffff";
      const expandedAttr = a.expanded ? "1" : "0";
      const hoverAttr = a.expanded && hoveredNodeId === a.nodeId ? ' data-mm-hover="1"' : "";
      return [
        `<g data-mm-collapse="${escapeXml(a.nodeId)}" data-expanded="${expandedAttr}"${hoverAttr} role="button" tabindex="-1" style="cursor:pointer">`,
        `<circle cx="${a.x}" cy="${a.y}" r="14" fill="transparent" />`,
        `<circle cx="${a.x}" cy="${a.y}" r="${fmt(r)}" fill="${escapeXml(fill)}" stroke="${escapeXml(a.color)}" stroke-width="1.5" />`,
        `<text x="${a.x}" y="${fmt(a.y + 3.5)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${escapeXml(textFill)}">${escapeXml(label)}</text>`,
        `</g>`,
      ].join("");
    })
    .join("");
}

function renderSelectionOverlayMarkup(
  layout: LayoutResult,
  selectedIds: Set<string>,
  theme: MindMapThemeTokens
): string {
  const rings: string[] = [];
  for (const id of selectedIds) {
    const box = layout.nodeMap.get(id);
    if (!box) continue;
    rings.push(
      `<rect data-mm-selection-ring="${escapeXml(id)}" x="${fmt(box.x - 3)}" y="${fmt(box.y - 3)}" width="${fmt(box.width + 6)}" height="${fmt(box.height + 6)}" rx="9" ry="9" fill="none" stroke="${escapeXml(theme.selectionColor)}" stroke-width="2" pointer-events="none" />`
    );
  }
  return rings.join("");
}

function parseSvgChildren(markup: string): Element[] {
  if (!markup) return [];
  const tpl = document.createElement("template");
  tpl.innerHTML = `<svg xmlns="${SVG_NS}">${markup}</svg>`;
  const wrapper = tpl.content.firstElementChild;
  if (!wrapper) return [];
  return Array.from(wrapper.children);
}

function setLayerMarkup(layer: SVGGElement, markup: string): void {
  layer.replaceChildren(...parseSvgChildren(markup));
}

export class MindMapSvgRenderer {
  private readonly svg: SVGSVGElement;
  private readonly options: MindMapRendererOptions;
  private readonly markerPrefix: string;

  private defsEl: SVGDefsElement | null = null;
  private gridBgLayer: SVGGElement | null = null;
  private viewportEl: SVGGElement | null = null;
  private layers: Record<
    | "boundaries"
    | "decorations"
    | "edges"
    | "summaries"
    | "nodes"
    | "floating"
    | "relations"
    | "overlay",
    SVGGElement | null
  > = {
    boundaries: null,
    decorations: null,
    edges: null,
    summaries: null,
    nodes: null,
    floating: null,
    relations: null,
    overlay: null,
  };

  private lastLayout: LayoutResult | null = null;
  private lastTheme: MindMapThemeTokens | null = null;
  private renderGen = 0;
  private hoveredCollapseId: string | null = null;
  private hoverClearTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly onSvgPointerOver = (e: Event): void => {
    const target = e.target as Element | null;
    if (!target) return;
    const owner =
      target.closest<Element>("[data-mm-collapse]")?.getAttribute("data-mm-collapse") ??
      target.closest<Element>("[data-mm-node-id]")?.getAttribute("data-mm-node-id") ??
      null;
    if (owner) {
      if (this.hoverClearTimer) {
        clearTimeout(this.hoverClearTimer);
        this.hoverClearTimer = null;
      }
      this.setHoveredCollapse(owner);
    }
  };

  private readonly onSvgPointerOut = (e: Event): void => {
    const pe = e as PointerEvent;
    const related = pe.relatedTarget as Element | null;
    const nextOwner = related
      ? (related.closest<Element>("[data-mm-collapse]")?.getAttribute("data-mm-collapse") ??
        related.closest<Element>("[data-mm-node-id]")?.getAttribute("data-mm-node-id") ??
        null)
      : null;
    if (nextOwner && nextOwner === this.hoveredCollapseId) return;
    if (this.hoverClearTimer) clearTimeout(this.hoverClearTimer);
    this.hoverClearTimer = setTimeout(() => {
      this.hoverClearTimer = null;
      this.setHoveredCollapse(nextOwner);
    }, 140);
  };

  constructor(svg: SVGSVGElement, options: MindMapRendererOptions = {}) {
    this.svg = svg;
    this.options = options;
    this.markerPrefix = `mm-${Math.random().toString(36).slice(2, 8)}`;
    this.ensureStructure();
    this.svg.addEventListener("pointerover", this.onSvgPointerOver);
    this.svg.addEventListener("pointerout", this.onSvgPointerOut);
  }

  private setHoveredCollapse(nodeId: string | null): void {
    if (this.hoveredCollapseId === nodeId) return;
    this.hoveredCollapseId = nodeId;
    const anchors = this.svg.querySelectorAll<SVGGElement>("g[data-mm-collapse]");
    anchors.forEach(el => {
      const id = el.getAttribute("data-mm-collapse");
      if (id && id === nodeId) {
        el.setAttribute("data-mm-hover", "1");
      } else {
        el.removeAttribute("data-mm-hover");
      }
    });
  }

  private ensureStructure(): void {
    this.svg.setAttribute("xmlns", SVG_NS);
    this.svg.style.fontFamily = `var(--sl-font, ${BODY_FONT_STACK})`;

    let defs = this.svg.querySelector<SVGDefsElement>(":scope > defs");
    if (!defs) {
      defs = document.createElementNS(SVG_NS, "defs");
      this.svg.appendChild(defs);
    }
    this.defsEl = defs;

    let gridLayer = this.svg.querySelector<SVGGElement>(':scope > g[data-mm-layer="grid-bg"]');
    if (!gridLayer) {
      gridLayer = document.createElementNS(SVG_NS, "g");
      gridLayer.setAttribute("data-mm-layer", "grid-bg");
      this.svg.appendChild(gridLayer);
    }
    this.gridBgLayer = gridLayer;

    let viewport = this.svg.querySelector<SVGGElement>(":scope > g[data-mm-viewport]");
    if (!viewport) {
      viewport = document.createElementNS(SVG_NS, "g");
      viewport.setAttribute("data-mm-viewport", "");
      this.svg.appendChild(viewport);
    }
    this.viewportEl = viewport;

    const layerOrder = [
      "boundaries",
      "decorations",
      "edges",
      "summaries",
      "nodes",
      "floating",
      "relations",
      "overlay",
    ] as const;

    for (const name of layerOrder) {
      let g = viewport.querySelector<SVGGElement>(`:scope > g[data-mm-layer="${name}"]`);
      if (!g) {
        g = document.createElementNS(SVG_NS, "g");
        g.setAttribute("data-mm-layer", name);
        viewport.appendChild(g);
      }
      this.layers[name] = g;
    }
  }

  getViewportGroup(): SVGGElement {
    this.ensureStructure();
    return this.viewportEl as SVGGElement;
  }

  render(layout: LayoutResult, theme: MindMapThemeTokens, state: MindMapRenderState = {}): void {
    this.ensureStructure();
    this.renderGen += 1;
    const gen = this.renderGen;
    this.lastLayout = layout;
    this.lastTheme = theme;

    const selected = toSelectedSet(state.selectedIds);
    const editingId = state.editingNodeId ?? null;
    const showGrid = this.options.showGrid ?? true;

    if (this.defsEl) {
      this.defsEl.replaceChildren(
        ...parseSvgChildren(
          renderDefsMarkup(theme, this.markerPrefix, layout, Boolean(this.options.inlineIcons))
        )
      );
    }

    if (this.gridBgLayer) {
      const bgFill = `<rect x="0" y="0" width="100%" height="100%" fill="${escapeXml(theme.background)}" />`;
      const gridFill = showGrid
        ? `<rect x="0" y="0" width="100%" height="100%" fill="url(#${this.markerPrefix}-grid)" />`
        : "";
      setLayerMarkup(this.gridBgLayer, bgFill + gridFill);
    }

    if (this.layers.boundaries) {
      setLayerMarkup(this.layers.boundaries, renderBoundariesMarkup(layout.boundaries));
    }
    if (this.layers.decorations) {
      setLayerMarkup(this.layers.decorations, renderDecorationsMarkup(layout.decorations));
    }
    if (this.layers.edges) {
      setLayerMarkup(this.layers.edges, renderEdgesMarkup(layout.edges, theme));
    }
    if (this.layers.summaries) {
      setLayerMarkup(this.layers.summaries, renderSummariesMarkup(layout.summaries));
    }

    const regularNodes = layout.nodes.filter(n => !n.isFloating);
    const floatingNodes = layout.nodes.filter(n => n.isFloating);
    const iconPrefix = this.options.inlineIcons ? this.markerPrefix : undefined;

    if (this.layers.nodes) {
      setLayerMarkup(
        this.layers.nodes,
        regularNodes
          .map(n =>
            renderNodeBoxMarkup(
              n,
              theme,
              selected.has(n.id),
              editingId === n.id,
              this.options.resolvedImages,
              iconPrefix,
              this.options.iconUrls,
              true,
              state.nestedZooms,
              0,
              this.markerPrefix
            )
          )
          .join("")
      );
    }

    if (this.layers.floating) {
      setLayerMarkup(
        this.layers.floating,
        floatingNodes
          .map(n =>
            renderNodeBoxMarkup(
              n,
              theme,
              selected.has(n.id),
              editingId === n.id,
              this.options.resolvedImages,
              iconPrefix,
              this.options.iconUrls,
              true,
              state.nestedZooms,
              0,
              this.markerPrefix
            )
          )
          .join("")
      );
    }

    if (this.layers.relations) {
      setLayerMarkup(
        this.layers.relations,
        renderRelationsMarkup(layout.relations, this.markerPrefix, theme)
      );
    }

    if (this.layers.overlay) {
      const anchorsMarkup = renderCollapseAnchorsMarkup(
        layout.collapseAnchors,
        theme,
        this.hoveredCollapseId
      );
      const selectionMarkup = renderSelectionOverlayMarkup(layout, selected, theme);
      setLayerMarkup(this.layers.overlay, anchorsMarkup + selectionMarkup);
    }

    this.resolvePendingImages(gen);
  }

  private resolvePendingImages(gen: number): void {
    const resolver = this.options.resolveImageUrl;
    if (!resolver) return;
    const imgs = this.svg.querySelectorAll<SVGImageElement>("image[data-mm-image-src]");
    imgs.forEach(imgEl => {
      const src = imgEl.getAttribute("data-mm-image-src");
      if (!src || !src.startsWith("idb://")) return;
      const result = resolver(src);
      if (result instanceof Promise) {
        void result.then(url => {
          if (gen !== this.renderGen || !url) return;
          imgEl.setAttribute("href", url);
        });
      } else if (result) {
        imgEl.setAttribute("href", result);
      }
    });
  }

  updateSelection(selectedIds: Set<string> | string[]): void {
    if (!this.lastLayout || !this.lastTheme || !this.layers.overlay) return;
    const selected = toSelectedSet(selectedIds);
    const nodeEls = this.svg.querySelectorAll<SVGGElement>("g[data-mm-node-id]");
    nodeEls.forEach(el => {
      const id = el.getAttribute("data-mm-node-id");
      if (id && selected.has(id)) {
        el.setAttribute("data-mm-selected", "1");
      } else {
        el.removeAttribute("data-mm-selected");
      }
    });

    const anchorsMarkup = renderCollapseAnchorsMarkup(
      this.lastLayout.collapseAnchors,
      this.lastTheme
    );
    const selectionMarkup = renderSelectionOverlayMarkup(this.lastLayout, selected, this.lastTheme);
    setLayerMarkup(this.layers.overlay, anchorsMarkup + selectionMarkup);
  }

  dispose(): void {
    this.renderGen += 1;
    this.lastLayout = null;
    this.lastTheme = null;
    if (this.hoverClearTimer) {
      clearTimeout(this.hoverClearTimer);
      this.hoverClearTimer = null;
    }
    this.svg.removeEventListener("pointerover", this.onSvgPointerOver);
    this.svg.removeEventListener("pointerout", this.onSvgPointerOut);
    this.svg.replaceChildren();
  }
}

export function buildStandaloneSvg(
  layout: LayoutResult,
  theme: MindMapThemeTokens,
  options: StandaloneSvgOptions = {}
): string {
  const padding = options.padding ?? 32;
  const includeBg = options.background ?? true;
  const showGrid = options.showGrid ?? false;
  const inlineIcons = options.inlineIcons ?? false;
  const collapseAnchorMode = options.collapseAnchorMode ?? "all";
  const minWidth = options.minWidth ?? 120;
  const minHeight = options.minHeight ?? 80;
  const formulaAsPlainText = options.formulaAsPlainText ?? false;
  const bounds: LayoutBounds = layout.bounds;
  const vx = fmt(bounds.minX - padding);
  const vy = fmt(bounds.minY - padding);
  const vw = fmt(Math.max(minWidth, bounds.width + padding * 2));
  const vh = fmt(Math.max(minHeight, bounds.height + padding * 2));
  const prefix = "mm-exp";
  const iconPrefix = inlineIcons ? prefix : undefined;

  const defs = renderDefsMarkup(theme, prefix, layout, inlineIcons, options.extraCss);
  const gridBg = includeBg
    ? [
        `<g data-mm-layer="grid-bg">`,
        `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${escapeXml(theme.background)}" />`,
        showGrid
          ? `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="url(#${prefix}-grid)" />`
          : "",
        `</g>`,
      ].join("")
    : "";

  const regularNodes = layout.nodes.filter(n => !n.isFloating);
  const floatingNodes = layout.nodes.filter(n => n.isFloating);
  const visibleAnchors =
    collapseAnchorMode === "none"
      ? []
      : collapseAnchorMode === "collapsed-only"
        ? layout.collapseAnchors.filter(a => !a.expanded && a.hiddenCount > 0)
        : layout.collapseAnchors;
  const titleTag = options.title ? `<title>${escapeXml(options.title)}</title>` : "";

  const wmMarkup =
    options.watermark && options.watermark.targets.mindmapExport
      ? buildWatermarkSvgMarkup(
          { minX: vx, minY: vy, width: vw, height: vh },
          options.watermark,
          theme.mode
        )
      : "";

  return [
    `<svg xmlns="${SVG_NS}" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}" style="font-family: ${escapeXml(BODY_FONT_STACK)}">`,
    titleTag,
    `<defs>${defs}</defs>`,
    gridBg,
    `<g data-mm-viewport="">`,
    `<g data-mm-layer="boundaries">${renderBoundariesMarkup(layout.boundaries)}</g>`,
    `<g data-mm-layer="decorations">${renderDecorationsMarkup(layout.decorations)}</g>`,
    `<g data-mm-layer="edges">${renderEdgesMarkup(layout.edges, theme)}</g>`,
    `<g data-mm-layer="summaries">${renderSummariesMarkup(layout.summaries)}</g>`,
    `<g data-mm-layer="nodes">${regularNodes.map(n => renderNodeBoxMarkup(n, theme, false, false, options.resolvedImages, iconPrefix, options.iconUrls, false, undefined, 0, prefix, formulaAsPlainText)).join("")}</g>`,
    `<g data-mm-layer="floating">${floatingNodes.map(n => renderNodeBoxMarkup(n, theme, false, false, options.resolvedImages, iconPrefix, options.iconUrls, false, undefined, 0, prefix, formulaAsPlainText)).join("")}</g>`,
    `<g data-mm-layer="relations">${renderRelationsMarkup(layout.relations, prefix, theme)}</g>`,
    `<g data-mm-layer="overlay">${renderCollapseAnchorsMarkup(visibleAnchors, theme)}</g>`,
    `</g>`,
    wmMarkup,
    `</svg>`,
  ].join("");
}
