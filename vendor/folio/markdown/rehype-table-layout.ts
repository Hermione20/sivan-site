/**
 * Rehype plugin: wraps prose Markdown tables in `.folio-table-wrap`, runs build-time
 * height-minimizing column width allocation with `<wbr>` punctuation hints, supports
 * `.folio-prose-slot` container re-entry, and upgrades native HTML/MDX `<table data-*>`
 * elements into `.folio-rich-table-wrap > table.folio-rich-table`.
 *
 * Must run AFTER `rehypeFigureMath` and BEFORE `rehypeKatex` so inline TeX spans can be
 * estimated cleanly without injecting `<wbr>` inside rendered math DOM.
 */

import {
  getCodeLangLabel,
  highlightCodeHastLines,
  highlightCodeLinesHtml,
  normalizeCodeLang,
} from "../lib/code-highlight.js";
import {
  decodeSlotToCode,
  escapeHtmlAttr,
  normalizeAlign,
  normalizeVAlign,
  resolveCellBorderStyle,
  resolveColLayout,
  resolveColorAttrs,
  resolveTextColorStyle,
  type BorderStyleMode,
  type TableLayoutMode,
} from "../lib/kit/rich-table.js";

type MdxAttr = {
  type?: string;
  name?: string;
  value?: unknown;
};

type HastNode = {
  type?: string;
  tagName?: string;
  name?: string;
  value?: string;
  attributes?: MdxAttr[];
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

const TARGET_BUDGET_EM = 50;
const BREAK_SENTINEL = "\u0000";

function getClassList(node: HastNode): string[] {
  let raw = node.properties?.className ?? node.properties?.class;
  if (raw === undefined && Array.isArray(node.attributes)) {
    const attr = node.attributes.find(a => a.name === "class" || a.name === "className");
    if (attr && typeof attr.value === "string") raw = attr.value;
  }
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") return raw.split(/\s+/).filter(Boolean);
  return [];
}

function hasClass(node: HastNode, cls: string): boolean {
  return getClassList(node).includes(cls);
}

/** Visual width estimation: full-width CJK ~1.0em, ASCII (Maple Mono) ~0.60em. */
function strWidthUnits(txt: string): number {
  let u = 0;
  for (let i = 0; i < txt.length; i += 1) {
    const ch = txt.charCodeAt(i);
    u += ch > 127 ? 1.0 : 0.6;
  }
  return u;
}

/** Rough visual character width approximation for inline LaTeX before KaTeX rendering. */
function mathDisplayApprox(tex: string): string {
  return tex
    .replace(/\\(?:left|right|big|Big|displaystyle|text|mathrm|mathbf|boldsymbol)\b/g, "")
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, a: string, b: string) =>
      a.length >= b.length ? a : b
    )
    .replace(/\\[a-zA-Z]+/g, "x")
    .replace(/[{}^_]/g, "");
}

type CellSegment = {
  text: string;
  codeCount: number;
  bold: boolean;
  nowrap: boolean;
};

type CellMetrics = {
  parts: number[];
  maxU: number;
  minTok: number;
  nowrapMax: number;
};

function extractPlainText(node: HastNode): string {
  if (
    (node.type === "mdxFlowExpression" || node.type === "mdxTextExpression") &&
    typeof node.value === "string"
  ) {
    const raw = node.value.trim();
    if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
      return raw.slice(1, -1);
    }
    return raw;
  }
  if (typeof node.value === "string") return node.value;
  if (!Array.isArray(node.children)) return "";
  return node.children.map(extractPlainText).join("");
}

function collectCellMetrics(cell: HastNode, isHeader: boolean): CellMetrics {
  const segments: CellSegment[] = [];
  let curText = "";
  let curCode = 0;
  let curBold = isHeader;
  let curNowrap = false;
  let rawNowrapDepth = 0;
  let rawBoldDepth = 0;
  let rawCodeDepth = 0;

  const flushBreak = () => {
    segments.push({ text: curText, codeCount: curCode, bold: curBold, nowrap: curNowrap });
    curText = "";
    curCode = 0;
    curBold = isHeader || rawBoldDepth > 0;
    curNowrap = rawNowrapDepth > 0;
  };

  function walk(node: HastNode, inBold: boolean, inNowrap: boolean, inCode: boolean): void {
    if (node.type === "text" && typeof node.value === "string") {
      curText += node.value;
      if (inBold || rawBoldDepth > 0) curBold = true;
      if (inNowrap || rawNowrapDepth > 0) curNowrap = true;
      return;
    }
    if (node.type === "raw" && typeof node.value === "string") {
      const tokens = node.value.split(/(<[^>]+>)/g);
      for (const tok of tokens) {
        if (!tok) continue;
        if (!tok.startsWith("<")) {
          curText += tok;
          if (inBold || rawBoldDepth > 0) curBold = true;
          if (inNowrap || rawNowrapDepth > 0) curNowrap = true;
          continue;
        }
        if (/^<br\b/i.test(tok)) {
          flushBreak();
        } else if (/^<span\b[^>]*white-space\s*:\s*nowrap/i.test(tok)) {
          rawNowrapDepth += 1;
          curNowrap = true;
        } else if (/^<\/span>/i.test(tok) && rawNowrapDepth > 0) {
          rawNowrapDepth -= 1;
        } else if (/^<(?:strong|b)\b/i.test(tok)) {
          rawBoldDepth += 1;
          curBold = true;
        } else if (/^<\/(?:strong|b)>/i.test(tok) && rawBoldDepth > 0) {
          rawBoldDepth -= 1;
        } else if (/^<code\b/i.test(tok)) {
          if (!inCode && rawCodeDepth === 0) curCode += 1;
          rawCodeDepth += 1;
        } else if (/^<\/code>/i.test(tok) && rawCodeDepth > 0) {
          rawCodeDepth -= 1;
        }
      }
      return;
    }

    const tag =
      node.type === "element"
        ? node.tagName
        : node.type === "mdxJsxTextElement" || node.type === "mdxJsxFlowElement"
          ? node.name
          : undefined;
    if (tag === "br") {
      flushBreak();
      return;
    }

    const classes = getClassList(node);
    if (classes.includes("math-inline") || classes.includes("language-math")) {
      const rawTex = extractPlainText(node);
      curText += mathDisplayApprox(rawTex);
      return;
    }

    const styleStr = String(node.properties?.style ?? "");
    const nextNowrap = inNowrap || /white-space\s*:\s*nowrap/i.test(styleStr);
    const nextBold = inBold || tag === "strong" || tag === "b";
    const isCodeEl = tag === "code" && !inCode;
    if (isCodeEl) curCode += 1;
    if (nextNowrap) curNowrap = true;

    if (Array.isArray(node.children)) {
      for (const ch of node.children) {
        walk(ch, nextBold, nextNowrap, inCode || isCodeEl);
      }
    }

    if ((tag === "p" || tag === "div" || tag === "li") && curText.length > 0) {
      curText += BREAK_SENTINEL;
    }
  }

  walk(cell, isHeader, false, false);
  flushBreak();

  const parts: number[] = [];
  let maxU = 0;
  let minTok = 0;
  let nowrapMax = 0;

  for (const seg of segments) {
    const lines = seg.text.split(BREAK_SENTINEL);
    for (let li = 0; li < lines.length; li += 1) {
      const txt = lines[li].trim();
      let u = strWidthUnits(txt) + (li === 0 ? seg.codeCount * 0.75 : 0);
      if (seg.bold) u *= 1.04;
      const lineU = Math.max(u, 0.5);
      parts.push(lineU);
      if (lineU > maxU) maxU = lineU;

      if (seg.nowrap) {
        if (lineU > nowrapMax) nowrapMax = lineU;
        if (lineU > minTok) minTok = lineU;
      } else {
        for (const tok of txt.split(/[\s/]+/)) {
          if (!tok) continue;
          const asciiRuns = tok.match(/[A-Za-z0-9._:%+-]+/g);
          if (!asciiRuns) continue;
          for (const run of asciiRuns) {
            for (const piece of run.split("-")) {
              const tu = strWidthUnits(piece);
              if (tu > minTok) minTok = tu;
            }
          }
        }
      }
    }
  }

  return {
    parts: parts.length ? parts : [0.5],
    maxU: Math.max(maxU, 0.5),
    minTok: nowrapMax > 0 ? Math.max(nowrapMax, Math.min(minTok, 14)) : Math.min(minTok, 14),
    nowrapMax,
  };
}

function collectTableRows(table: HastNode): { rows: HastNode[][]; hasSpan: boolean } {
  const rows: HastNode[][] = [];
  let hasSpan = false;

  function scanSection(node: HastNode): void {
    if (node.type !== "element") return;
    if (node.tagName === "tr") {
      const cells: HastNode[] = [];
      for (const ch of node.children ?? []) {
        if (ch.type === "element" && (ch.tagName === "th" || ch.tagName === "td")) {
          const cs = Number(ch.properties?.colSpan ?? ch.properties?.colspan ?? 1);
          const rs = Number(ch.properties?.rowSpan ?? ch.properties?.rowspan ?? 1);
          if ((Number.isFinite(cs) && cs > 1) || (Number.isFinite(rs) && rs > 1)) {
            hasSpan = true;
          }
          cells.push(ch);
        }
      }
      if (cells.length > 0) rows.push(cells);
      return;
    }
    if (node.tagName === "thead" || node.tagName === "tbody" || node.tagName === "tfoot") {
      for (const ch of node.children ?? []) scanSection(ch);
    }
  }

  for (const ch of table.children ?? []) {
    if (ch.type === "element" && ch.tagName === "colgroup") {
      hasSpan = true;
    }
    scanSection(ch);
  }

  return { rows, hasSpan };
}

function cellLinesAt(parts: readonly number[], colW: number): number {
  const eff = colW > 0.95 ? colW - 0.15 : 0.8;
  let total = 0;
  for (let i = 0; i < parts.length; i += 1) {
    total += Math.max(1, Math.ceil(parts[i] / eff));
  }
  return total;
}

function cellContAt(parts: readonly number[], colW: number): number {
  const eff = colW > 0.95 ? colW - 0.15 : 0.8;
  let total = 0;
  for (let i = 0; i < parts.length; i += 1) {
    total += Math.max(1, parts[i] / eff);
  }
  return total;
}

type OptimizationResult =
  | { mode: "fit"; dense: boolean }
  | { mode: "fixed"; dense: boolean; pcts: number[] };

function optimizeRegularTable(rows: HastNode[][]): OptimizationResult | null {
  const cols = rows[0]?.length ?? 0;
  if (rows.length < 2 || cols < 2) return null;
  for (let r = 1; r < rows.length; r += 1) {
    if (rows[r].length !== cols) return null;
  }

  const R = rows.length;
  const dense = cols >= 7;
  const padEm = dense ? 0.96 : 1.24;
  const safety = 0.45;
  const shortLimit = cols >= 6 ? 5.5 : 8.0;

  const cellParts: number[][][] = new Array(R);
  const maxC = new Float64Array(cols);
  const minTok = new Float64Array(cols);
  const nowrapC = new Float64Array(cols);
  const bodyMax = new Float64Array(cols);
  const headMax = new Float64Array(cols);

  for (let r = 0; r < R; r += 1) {
    const isH = r === 0;
    const rowArr: number[][] = new Array(cols);
    for (let j = 0; j < cols; j += 1) {
      const m = collectCellMetrics(rows[r][j], isH);
      rowArr[j] = m.parts;
      if (m.maxU > maxC[j]) maxC[j] = m.maxU;
      if (m.minTok > minTok[j]) minTok[j] = m.minTok;
      if (m.nowrapMax > nowrapC[j]) nowrapC[j] = m.nowrapMax;
      if (isH) {
        if (m.maxU > headMax[j]) headMax[j] = m.maxU;
      } else if (m.maxU > bodyMax[j]) {
        bodyMax[j] = m.maxU;
      }
    }
    cellParts[r] = rowArr;
  }

  let totalNatural = 0;
  for (let j = 0; j < cols; j += 1) {
    totalNatural += maxC[j] + safety + padEm;
  }
  if (totalNatural <= TARGET_BUDGET_EM) {
    return { mode: "fit", dense };
  }

  const floor = new Float64Array(cols);
  for (let j = 0; j < cols; j += 1) {
    const nowrapFloor = nowrapC[j] > 0 ? nowrapC[j] + 0.65 : 0;
    if (maxC[j] <= shortLimit) {
      if (cols >= 8 && headMax[j] > Math.max(bodyMax[j], 3.2)) {
        floor[j] = Math.max(
          minTok[j],
          nowrapFloor,
          bodyMax[j] + safety,
          Math.min(headMax[j] + safety, Math.max(headMax[j] * 0.6, 2.7))
        );
      } else {
        floor[j] = Math.max(minTok[j], nowrapFloor, maxC[j] + safety);
      }
    } else {
      const baseFloor = cols >= 8 ? 5.5 : cols >= 5 ? 6.2 : 7.5;
      const hProt = headMax[j] <= 5.5 ? headMax[j] + safety : 0;
      floor[j] = Math.min(
        Math.max(maxC[j] + safety, nowrapFloor),
        Math.max(minTok[j], nowrapFloor, baseFloor, hProt)
      );
    }
    if (floor[j] < 2.4) floor[j] = 2.4;
  }

  let minTableEm = 0;
  for (let j = 0; j < cols; j += 1) minTableEm += floor[j] + padEm;

  const effectiveTotalEm = Math.max(TARGET_BUDGET_EM, minTableEm);
  const textBudget = effectiveTotalEm - cols * padEm;
  const w = Float64Array.from(floor);

  const curCellL: number[][] = Array.from({ length: R }, (_, r) =>
    Array.from({ length: cols }, (__, j) => cellLinesAt(cellParts[r][j], w[j]))
  );
  const curRowH = new Int32Array(R);
  for (let r = 0; r < R; r += 1) {
    let m = 1;
    for (let j = 0; j < cols; j += 1) if (curCellL[r][j] > m) m = curCellL[r][j];
    curRowH[r] = m;
  }

  const step = 0.4;
  for (let iter = 0; iter < 250; iter += 1) {
    let used = 0;
    for (let j = 0; j < cols; j += 1) used += w[j];
    if (used >= textBudget - 1e-6) break;

    const inc = Math.min(step, textBudget - used);
    let bestJ = -1;
    let bestGain = -1;

    for (let j = 0; j < cols; j += 1) {
      const cap = maxC[j] + safety;
      if (w[j] >= cap - 1e-6) continue;
      const wTry = Math.min(cap, w[j] + inc);
      const actualInc = wTry - w[j];
      if (actualInc <= 1e-6) continue;

      let lineDrop = 0;
      let smoothGain = 0;
      for (let r = 0; r < R; r += 1) {
        const oldC = curCellL[r][j];
        if (oldC === curRowH[r]) {
          const newC = cellLinesAt(cellParts[r][j], wTry);
          let otherMax = 1;
          for (let k = 0; k < cols; k += 1) {
            if (k !== j && curCellL[r][k] > otherMax) otherMax = curCellL[r][k];
          }
          const newRowH = newC > otherMax ? newC : otherMax;
          const weight = r === 0 ? 1.6 : 1.0;
          lineDrop += weight * (curRowH[r] - newRowH);
          smoothGain +=
            weight * (cellContAt(cellParts[r][j], w[j]) - cellContAt(cellParts[r][j], wTry));
        } else if (r === 0 && oldC > 1) {
          smoothGain +=
            0.35 * (cellContAt(cellParts[r][j], w[j]) - cellContAt(cellParts[r][j], wTry));
        }
      }

      const score = (lineDrop * 100 + smoothGain) / actualInc;
      if (score > bestGain) {
        bestGain = score;
        bestJ = j;
      }
    }

    if (bestJ === -1 || bestGain <= 0) {
      let maxRem = 0;
      for (let j = 0; j < cols; j += 1) {
        const rem = maxC[j] + safety - w[j];
        if (rem > 1e-6 && rem > maxRem) {
          maxRem = rem;
          bestJ = j;
        }
      }
      if (bestJ === -1) break;
    }

    w[bestJ] = Math.min(maxC[bestJ] + safety, w[bestJ] + inc);
    for (let r = 0; r < R; r += 1) {
      curCellL[r][bestJ] = cellLinesAt(cellParts[r][bestJ], w[bestJ]);
      let m = 1;
      for (let k = 0; k < cols; k += 1) if (curCellL[r][k] > m) m = curCellL[r][k];
      curRowH[r] = m;
    }
  }

  let sumTotal = 0;
  const colTotal = new Array<number>(cols);
  for (let j = 0; j < cols; j += 1) {
    colTotal[j] = w[j] + padEm;
    sumTotal += colTotal[j];
  }
  const pcts = new Array<number>(cols);
  let pctSum = 0;
  for (let j = 0; j < cols - 1; j += 1) {
    pcts[j] = Math.round((colTotal[j] * 10000) / sumTotal) / 100;
    pctSum += pcts[j];
  }
  pcts[cols - 1] = Math.round((100 - pctSum) * 100) / 100;

  return {
    mode: "fixed",
    dense,
    pcts,
  };
}

const PUNCT_BREAK_RE =
  /([^\s（【「『《(“‘])([（【「『《(“‘])|([、，。；：！？·／）］】」』》”’),;_]|:(?![/\d]))(?=[^\s）］】」』》”’”、，。；：！？),;])|([A-Za-z0-9\u4e00-\u9fff][/-])(?=[A-Za-z\u4e00-\u9fff])|([.])(?=[A-Za-z]{2,})/g;

function splitTextWithWbr(text: string): HastNode[] | null {
  if (!text || text.length < 4) return null;
  const out: HastNode[] = [];
  let last = 0;
  let changed = false;
  PUNCT_BREAK_RE.lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = PUNCT_BREAK_RE.exec(text)) !== null) {
    if (m[2]) {
      const breakPos = m.index + m[1].length;
      if (breakPos > last) {
        out.push({ type: "text", value: text.slice(last, breakPos) });
      }
      out.push({ type: "element", tagName: "wbr", properties: {}, children: [] });
      last = breakPos;
      changed = true;
      PUNCT_BREAK_RE.lastIndex = breakPos + m[2].length;
    } else {
      const token = m[3] ?? m[4] ?? m[5] ?? "";
      const endPos = m.index + token.length;
      if (endPos > last) {
        out.push({ type: "text", value: text.slice(last, endPos) });
      }
      out.push({ type: "element", tagName: "wbr", properties: {}, children: [] });
      last = endPos;
      changed = true;
    }
  }

  if (!changed) return null;
  if (last < text.length) {
    out.push({ type: "text", value: text.slice(last) });
  }
  return out;
}

function injectCellBreakOpportunities(cell: HastNode): void {
  function walk(node: HastNode): void {
    if (!Array.isArray(node.children)) return;
    const nextChildren: HastNode[] = [];

    for (const ch of node.children) {
      if (ch.type === "text" && typeof ch.value === "string") {
        const split = splitTextWithWbr(ch.value);
        if (split) {
          nextChildren.push(...split);
          continue;
        }
        nextChildren.push(ch);
        continue;
      }

      const classes = getClassList(ch);
      if (classes.includes("math-inline") || classes.includes("language-math")) {
        nextChildren.push(ch);
        continue;
      }
      walk(ch);
      nextChildren.push(ch);
    }

    node.children = nextChildren;
  }

  walk(cell);
}

function markLongHeaderCells(headerRow: HastNode[]): void {
  for (const cell of headerRow) {
    if (cell.tagName !== "th") continue;
    if (collectCellMetrics(cell, true).maxU > 24) {
      const props = (cell.properties ??= {});
      const cls = getClassList(cell);
      if (!cls.includes("folio-th--wrap")) props.className = [...cls, "folio-th--wrap"];
    }
  }
}

function decorateTable(table: HastNode): void {
  const { rows, hasSpan } = collectTableRows(table);
  const props = (table.properties ??= {});
  const classes = getClassList(table);
  if (rows.length > 0) markLongHeaderCells(rows[0]);

  if (hasSpan) {
    if (!classes.includes("folio-table--fit")) {
      props.className = [...classes, "folio-table--fit"];
    }
    for (const row of rows) for (const cell of row) injectCellBreakOpportunities(cell);
    return;
  }

  const opt = optimizeRegularTable(rows);
  for (const row of rows) for (const cell of row) injectCellBreakOpportunities(cell);
  if (!opt) return;

  if (opt.mode === "fit") {
    props.className = [
      ...classes,
      "folio-table--fit",
      ...(opt.dense ? ["folio-table--dense"] : []),
    ];
    return;
  }

  props.className = [
    ...classes,
    "folio-table--fixed",
    ...(opt.dense ? ["folio-table--dense"] : []),
  ];

  const colgroup: HastNode = {
    type: "element",
    tagName: "colgroup",
    properties: {},
    children: opt.pcts.map(pct => ({
      type: "element",
      tagName: "col",
      properties: { style: `width:${pct}%` },
      children: [],
    })),
  };
  table.children = [colgroup, ...(table.children ?? [])];
}

/* ============================================================
 * Native HTML / MDX `<table data-*>` RichTable auto-upgrade
 * ============================================================ */

const RICH_TABLE_ATTR_RE =
  /\bdata-(?:border|border-top|border-right|border-bottom|border-left|border-color|border-style|cols|striped|density|layout|nowrap|align|valign|color|text-color|pad|code|highlight|sticky|rounded|caption)\b/i;

const COPY_CELL_HTML_BTN =
  '<button class="folio-code-toolbtn folio-cell-code-copy" type="button" data-folio-cell-copy="" aria-label="Copy cell code" title="Copy cell code">' +
  '<span class="folio-code-icon-copy" aria-hidden="true"><svg class="folio-code-toolbtn-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg></span>' +
  '<span class="folio-code-icon-check" aria-hidden="true"><svg class="folio-code-toolbtn-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>' +
  "</button>";

function buildCopyCellButtonHast(): HastNode {
  return {
    type: "element",
    tagName: "button",
    properties: {
      className: ["folio-code-toolbtn", "folio-cell-code-copy"],
      type: "button",
      "data-folio-cell-copy": "",
      "aria-label": "Copy cell code",
      title: "Copy cell code",
    },
    children: [
      {
        type: "element",
        tagName: "span",
        properties: { className: ["folio-code-icon-copy"], "aria-hidden": "true" },
        children: [
          {
            type: "element",
            tagName: "svg",
            properties: {
              className: ["folio-code-toolbtn-icon"],
              viewBox: "0 0 24 24",
              width: "16",
              height: "16",
              fill: "none",
              stroke: "currentColor",
              strokeWidth: "2",
              strokeLinecap: "round",
              strokeLinejoin: "round",
            },
            children: [
              {
                type: "element",
                tagName: "rect",
                properties: { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" },
                children: [],
              },
              {
                type: "element",
                tagName: "path",
                properties: { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" },
                children: [],
              },
            ],
          },
        ],
      },
      {
        type: "element",
        tagName: "span",
        properties: { className: ["folio-code-icon-check"], "aria-hidden": "true" },
        children: [
          {
            type: "element",
            tagName: "svg",
            properties: {
              className: ["folio-code-toolbtn-icon"],
              viewBox: "0 0 24 24",
              width: "16",
              height: "16",
              fill: "none",
              stroke: "currentColor",
              strokeWidth: "2",
              strokeLinecap: "round",
              strokeLinejoin: "round",
            },
            children: [
              {
                type: "element",
                tagName: "path",
                properties: { d: "M20 6 9 17l-5-5" },
                children: [],
              },
            ],
          },
        ],
      },
    ],
  };
}

function readPropStr(props: Record<string, unknown>, key: string): string | undefined {
  const camel = key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  const val = props[key] ?? props[camel];
  if (val === undefined || val === null || val === false) return undefined;
  return val === true ? "true" : String(val).trim();
}

function readPropBool(props: Record<string, unknown>, key: string): boolean | undefined {
  const v = readPropStr(props, key);
  if (v === undefined) return undefined;
  if (v === "" || v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  return undefined;
}

function hasEnhancedTableAttrs(node: HastNode): boolean {
  const props = node.properties ?? {};
  for (const k of Object.keys(props)) {
    if (
      k.toLowerCase().startsWith("data") &&
      /^(?:data-?)?(?:border|cols|striped|density|layout|nowrap|color|textColor|code|pad|valign|sticky|rounded|caption|highlight)/i.test(
        k
      )
    ) {
      return true;
    }
  }
  for (const ch of node.children ?? []) {
    if (hasEnhancedTableAttrs(ch)) return true;
  }
  return false;
}

function appendStyle(props: Record<string, unknown>, extraParts: string[]): void {
  if (!extraParts.length) return;
  const prev = typeof props.style === "string" ? props.style.trim() : "";
  props.style = [prev, ...extraParts].filter(Boolean).join(";");
}

async function enhanceRichTableElement(table: HastNode): Promise<HastNode> {
  const tProps = (table.properties ??= {});
  const tCls = getClassList(table);
  if (!tCls.includes("folio-rich-table")) tProps.className = [...tCls, "folio-rich-table"];

  const border = readPropStr(tProps, "data-border") ?? "all";
  const layout = readPropStr(tProps, "data-layout") as TableLayoutMode | undefined;
  const colLayout = resolveColLayout(readPropStr(tProps, "data-cols"), layout);
  const colList = colLayout.cols;
  const density = readPropStr(tProps, "data-density") ?? "normal";
  const striped = readPropBool(tProps, "data-striped") === true;
  const nowrap = readPropBool(tProps, "data-nowrap") === true;
  const align = normalizeAlign(readPropStr(tProps, "data-align"));
  const valign = normalizeVAlign(readPropStr(tProps, "data-valign"));
  const sticky = readPropBool(tProps, "data-sticky") === true;
  const rounded = readPropBool(tProps, "data-rounded") ?? border !== "none";
  const caption = readPropStr(tProps, "data-caption");
  const hasExplicitLayout = layout !== undefined || colList.length > 0 || nowrap;

  if (caption) {
    table.children = [
      {
        type: "element",
        tagName: "caption",
        properties: { className: ["folio-rich-table-caption"] },
        children: [{ type: "text", value: caption }],
      },
      ...(table.children ?? []),
    ];
  }

  if (colList.length > 0 && !(table.children ?? []).some(c => c.tagName === "colgroup")) {
    table.children = [
      {
        type: "element",
        tagName: "colgroup",
        properties: {},
        children: colList.map(c => ({
          type: "element",
          tagName: "col",
          properties: {
            ...(c.isAuto ? { "data-folio-col-auto": "1" } : {}),
            ...(c.width ? { style: `width:${c.width}` } : {}),
          },
          children: [],
        })),
      },
      ...(table.children ?? []),
    ];
  }

  async function processNodes(nodes: HastNode[]): Promise<void> {
    for (const node of nodes) {
      if (
        node.type === "element" &&
        (node.tagName === "tr" || node.tagName === "th" || node.tagName === "td")
      ) {
        const p = (node.properties ??= {});
        const { semantic: bgSem, styleParts: bgParts } = resolveColorAttrs(
          readPropStr(p, "data-color"),
          "cell"
        );
        const fgParts = resolveTextColorStyle(readPropStr(p, "data-text-color"));
        const borderParts = resolveCellBorderStyle({
          border: readPropStr(p, "data-border"),
          borderTop: readPropBool(p, "data-border-top"),
          borderRight: readPropBool(p, "data-border-right"),
          borderBottom: readPropBool(p, "data-border-bottom"),
          borderLeft: readPropBool(p, "data-border-left"),
          borderColor: readPropStr(p, "data-border-color"),
          borderStyle: readPropStr(p, "data-border-style") as BorderStyleMode | undefined,
        });
        const cellAlign = normalizeAlign(readPropStr(p, "data-align"));
        const cellVAlign = normalizeVAlign(readPropStr(p, "data-valign"));
        const cellNowrap = readPropBool(p, "data-nowrap") === true;
        const cellHl = readPropBool(p, "data-highlight") === true;
        const cellPad = readPropStr(p, "data-pad");
        const cellWidth = readPropStr(p, "data-width");
        const cellMinW = readPropStr(p, "data-min-width");
        const cellMaxW = readPropStr(p, "data-max-width");
        const sizeParts: string[] = [];
        if (cellWidth) sizeParts.push(`width:${cellWidth}`);
        if (cellMinW) sizeParts.push(`min-width:${cellMinW}`);
        if (cellMaxW) sizeParts.push(`max-width:${cellMaxW}`);

        if (bgSem) p["data-folio-cell-color"] = bgSem;
        if (cellHl) p["data-folio-cell-hl"] = "1";
        if (cellAlign) p["data-folio-align"] = cellAlign;
        if (cellVAlign) p["data-folio-valign"] = cellVAlign;
        if (cellNowrap) p["data-folio-nowrap"] = "1";
        if (cellPad) p["data-folio-pad"] = cellPad;
        appendStyle(p, [...bgParts, ...fgParts, ...borderParts, ...sizeParts]);

        const codeAttr = readPropStr(p, "data-code");
        if ((node.tagName === "th" || node.tagName === "td") && codeAttr !== undefined) {
          const codeLang = normalizeCodeLang(codeAttr === "true" ? "plaintext" : codeAttr);
          const codeLabel = getCodeLangLabel(codeLang);
          const codeTitle = readPropStr(p, "data-code-title");
          const plain = extractPlainText(node).trim();
          const lineNodes = (await highlightCodeHastLines(
            plain,
            codeLang
          )) as unknown as HastNode[];
          p["data-folio-cell-kind"] = "code";
          if (!cellPad) p["data-folio-pad"] = "none";

          const barChildren: HastNode[] = [];
          if (codeTitle) {
            barChildren.push({
              type: "element",
              tagName: "span",
              properties: { className: ["folio-cell-code-title"] },
              children: [{ type: "text", value: codeTitle }],
            });
            if (codeLang !== "plaintext") {
              barChildren.push({
                type: "element",
                tagName: "span",
                properties: { className: ["folio-cell-code-lang"] },
                children: [{ type: "text", value: codeLabel }],
              });
            }
          }
          barChildren.push(buildCopyCellButtonHast());

          node.children = [
            {
              type: "element",
              tagName: "div",
              properties: {
                className: ["folio-cell-code", "not-content"],
                "data-folio-cell-code": "",
              },
              children: [
                {
                  type: "element",
                  tagName: "div",
                  properties: {
                    className: ["folio-cell-code-bar", ...(codeTitle ? [] : ["is-floating"])],
                  },
                  children: barChildren,
                },
                {
                  type: "element",
                  tagName: "pre",
                  properties: {
                    className: ["folio-cell-code-pre"],
                    "data-folio-copy-text": plain,
                  },
                  children: [
                    {
                      type: "element",
                      tagName: "code",
                      properties: { className: [`language-${codeLang}`] },
                      children: lineNodes,
                    },
                  ],
                },
              ],
            },
          ];
          continue;
        }

        // Wrap non-code cell contents in `.folio-prose-slot` if not already wrapped
        if (
          (node.tagName === "th" || node.tagName === "td") &&
          Array.isArray(node.children) &&
          node.children.length > 0 &&
          !(
            node.children.length === 1 &&
            node.children[0].type === "element" &&
            hasClass(node.children[0], "folio-prose-slot")
          )
        ) {
          node.children = [
            {
              type: "element",
              tagName: "div",
              properties: { className: ["folio-prose-slot"] },
              children: node.children,
            },
          ];
          continue;
        }
      }
      if (Array.isArray(node.children) && node.children.length > 0) {
        await processNodes(node.children);
      }
    }
  }

  if (Array.isArray(table.children)) await processNodes(table.children);

  const wrapProps: Record<string, unknown> = {
    className: ["folio-rich-table-wrap", "not-content", ...(rounded ? ["is-rounded"] : [])],
    "data-folio-rich-table": "",
    "data-folio-border": border,
    "data-folio-density": density,
  };
  if (layout) wrapProps["data-folio-layout"] = layout;
  if (colLayout.colMode) wrapProps["data-folio-col-mode"] = colLayout.colMode;
  if (hasExplicitLayout) wrapProps["data-folio-layout-locked"] = "1";
  if (striped) wrapProps["data-folio-striped"] = "1";
  if (nowrap) wrapProps["data-folio-nowrap"] = "1";
  if (align) wrapProps["data-folio-align"] = align;
  if (valign) wrapProps["data-folio-valign"] = valign;
  if (sticky) wrapProps["data-folio-sticky"] = "1";

  return {
    type: "element",
    tagName: "div",
    properties: wrapProps,
    children: [table],
  };
}

function parseRawHtmlAttrs(attrStr: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z][A-Za-z0-9_-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "true";
  }
  return out;
}

async function replaceAsync(
  str: string,
  re: RegExp,
  fn: (...args: string[]) => Promise<string>
): Promise<string> {
  const matches: Array<{ start: number; end: number; replacement: Promise<string> }> = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(str)) !== null) {
    matches.push({
      start: m.index,
      end: m.index + m[0].length,
      replacement: fn(...m),
    });
  }
  if (matches.length === 0) return str;
  const resolved = await Promise.all(matches.map(item => item.replacement));
  let out = "";
  let cursor = 0;
  for (let i = 0; i < matches.length; i += 1) {
    out += str.slice(cursor, matches[i].start) + resolved[i];
    cursor = matches[i].end;
  }
  out += str.slice(cursor);
  return out;
}

async function enhanceRawTableHtml(raw: string): Promise<string> {
  return replaceAsync(
    raw,
    /<table([^>]*)>([\s\S]*?)<\/table>/g,
    async (_full: string, tableAttrStr: string, innerHtml: string) => {
      const tProps = parseRawHtmlAttrs(tableAttrStr);
      const border = tProps["data-border"] ?? "all";
      const layout = tProps["data-layout"] as TableLayoutMode | undefined;
      const colLayout = resolveColLayout(tProps["data-cols"], layout);
      const colList = colLayout.cols;
      const density = tProps["data-density"] ?? "normal";
      const striped = tProps["data-striped"] === "true" || tProps["data-striped"] === "1";
      const nowrap = tProps["data-nowrap"] === "true" || tProps["data-nowrap"] === "1";
      const align = normalizeAlign(tProps["data-align"]);
      const valign = normalizeVAlign(tProps["data-valign"]);
      const sticky = tProps["data-sticky"] === "true" || tProps["data-sticky"] === "1";
      const rounded =
        tProps["data-rounded"] !== undefined
          ? tProps["data-rounded"] !== "false" && tProps["data-rounded"] !== "0"
          : border !== "none";
      const hasExplicitLayout = layout !== undefined || colList.length > 0 || nowrap;

      let enhancedInner = innerHtml.replace(
        /<(tr|th|td)\b([^>]*)>/gi,
        (_tagFull, tagName: string, cellAttrStr: string) => {
          if (!RICH_TABLE_ATTR_RE.test(cellAttrStr)) return _tagFull;
          const p = parseRawHtmlAttrs(cellAttrStr);
          const { semantic: bgSem, styleParts: bgParts } = resolveColorAttrs(
            p["data-color"],
            "cell"
          );
          const fgParts = resolveTextColorStyle(p["data-text-color"]);
          const bBool = (k: string) =>
            p[k] === undefined ? undefined : p[k] !== "false" && p[k] !== "0";
          const borderParts = resolveCellBorderStyle({
            border: p["data-border"],
            borderTop: bBool("data-border-top"),
            borderRight: bBool("data-border-right"),
            borderBottom: bBool("data-border-bottom"),
            borderLeft: bBool("data-border-left"),
            borderColor: p["data-border-color"],
            borderStyle: p["data-border-style"] as BorderStyleMode | undefined,
          });
          const extraAttrs: string[] = [];
          if (bgSem) extraAttrs.push(`data-folio-cell-color="${escapeHtmlAttr(bgSem)}"`);
          if (p["data-highlight"] === "true" || p["data-highlight"] === "1") {
            extraAttrs.push('data-folio-cell-hl="1"');
          }
          const ca = normalizeAlign(p["data-align"]);
          const cv = normalizeVAlign(p["data-valign"]);
          if (ca) extraAttrs.push(`data-folio-align="${ca}"`);
          if (cv) extraAttrs.push(`data-folio-valign="${cv}"`);
          if (p["data-nowrap"] === "true" || p["data-nowrap"] === "1") {
            extraAttrs.push('data-folio-nowrap="1"');
          }
          if (p["data-pad"]) extraAttrs.push(`data-folio-pad="${escapeHtmlAttr(p["data-pad"])}"`);

          const sizeParts: string[] = [];
          if (p["data-width"]) sizeParts.push(`width:${p["data-width"]}`);
          if (p["data-min-width"]) sizeParts.push(`min-width:${p["data-min-width"]}`);
          if (p["data-max-width"]) sizeParts.push(`max-width:${p["data-max-width"]}`);
          const extraStyle = [...bgParts, ...fgParts, ...borderParts, ...sizeParts].join(";");
          let nextAttrs = cellAttrStr;
          if (extraStyle) {
            if (/\bstyle="([^"]*)"/i.test(nextAttrs)) {
              nextAttrs = nextAttrs.replace(
                /\bstyle="([^"]*)"/i,
                (_m, cur: string) => `style="${cur ? `${cur};` : ""}${escapeHtmlAttr(extraStyle)}"`
              );
            } else {
              nextAttrs += ` style="${escapeHtmlAttr(extraStyle)}"`;
            }
          }
          if (extraAttrs.length) nextAttrs += ` ${extraAttrs.join(" ")}`;
          return `<${tagName}${nextAttrs}>`;
        }
      );

      enhancedInner = await replaceAsync(
        enhancedInner,
        /<(th|td)\b([^>]*\bdata-code(?:="([^"]*)")?[^>]*)>([\s\S]*?)<\/\1>/gi,
        async (
          _m,
          tagName: string,
          cellAttrs: string,
          rawCodeLang: string | undefined,
          cellBody: string
        ) => {
          const p = parseRawHtmlAttrs(cellAttrs);
          const langAttr = rawCodeLang ?? p["data-code"] ?? "plaintext";
          const codeLang = normalizeCodeLang(langAttr === "true" ? "plaintext" : langAttr);
          const codeLabel = getCodeLangLabel(codeLang);
          const codeTitle = p["data-code-title"];
          const plain = decodeSlotToCode(cellBody);
          const linesHtml = await highlightCodeLinesHtml(plain, codeLang);
          const barHtml = `<div class="folio-cell-code-bar${codeTitle ? "" : " is-floating"}">${
            codeTitle
              ? `<span class="folio-cell-code-title">${escapeHtmlAttr(codeTitle)}</span>`
              : ""
          }${
            codeTitle && codeLang !== "plaintext"
              ? `<span class="folio-cell-code-lang">${escapeHtmlAttr(codeLabel)}</span>`
              : ""
          }${COPY_CELL_HTML_BTN}</div>`;
          const extraPad = /data-folio-pad=/i.test(cellAttrs) ? "" : ' data-folio-pad="none"';
          return `<${tagName}${cellAttrs} data-folio-cell-kind="code"${extraPad}><div class="folio-cell-code not-content" data-folio-cell-code="">${barHtml}<pre class="folio-cell-code-pre" data-folio-copy-text="${escapeHtmlAttr(
            plain
          )}"><code class="language-${escapeHtmlAttr(codeLang)}">${linesHtml}</code></pre></div></${tagName}>`;
        }
      );

      const colgroupHtml =
        colList.length > 0 && !/<colgroup\b/i.test(enhancedInner)
          ? `<colgroup>${colList
              .map(
                c =>
                  `<col${c.isAuto ? ' data-folio-col-auto="1"' : ""}${
                    c.width ? ` style="width:${escapeHtmlAttr(c.width)}"` : ""
                  }>`
              )
              .join("")}</colgroup>`
          : "";
      const captionHtml = tProps["data-caption"]
        ? `<caption class="folio-rich-table-caption">${escapeHtmlAttr(tProps["data-caption"])}</caption>`
        : "";

      const wrapAttrs: string[] = [
        `class="folio-rich-table-wrap not-content${rounded ? " is-rounded" : ""}"`,
        'data-folio-rich-table=""',
        `data-folio-border="${escapeHtmlAttr(border)}"`,
        `data-folio-density="${escapeHtmlAttr(density)}"`,
      ];
      if (layout) wrapAttrs.push(`data-folio-layout="${escapeHtmlAttr(layout)}"`);
      if (colLayout.colMode) wrapAttrs.push(`data-folio-col-mode="${colLayout.colMode}"`);
      if (hasExplicitLayout) wrapAttrs.push('data-folio-layout-locked="1"');
      if (striped) wrapAttrs.push('data-folio-striped="1"');
      if (nowrap) wrapAttrs.push('data-folio-nowrap="1"');
      if (align) wrapAttrs.push(`data-folio-align="${escapeHtmlAttr(align)}"`);
      if (valign) wrapAttrs.push(`data-folio-valign="${escapeHtmlAttr(valign)}"`);
      if (sticky) wrapAttrs.push('data-folio-sticky="1"');

      return `<div ${wrapAttrs.join(" ")}><table class="folio-rich-table"${tableAttrStr}>${captionHtml}${colgroupHtml}${enhancedInner}</table></div>`;
    }
  );
}

const MDX_HTML_TABLE_TAGS = new Set([
  "table",
  "caption",
  "colgroup",
  "col",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "br",
  "code",
  "span",
  "strong",
  "em",
  "b",
  "i",
  "p",
]);

function mdxJsxToHtmlElement(node: HastNode): HastNode {
  if (
    (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") &&
    typeof node.name === "string" &&
    MDX_HTML_TABLE_TAGS.has(node.name)
  ) {
    const props: Record<string, unknown> = {};
    for (const attr of node.attributes ?? []) {
      if (attr.type !== "mdxJsxAttribute" || !attr.name) continue;
      const val = attr.value === null ? true : attr.value;
      if (typeof val === "string" || typeof val === "boolean" || typeof val === "number") {
        if (attr.name === "class") props.className = val.toString().split(/\s+/).filter(Boolean);
        else props[attr.name] = val;
      }
    }
    return {
      type: "element",
      tagName: node.name,
      properties: props,
      children: (node.children ?? []).map(mdxJsxToHtmlElement),
    };
  }
  return node;
}

export function rehypeTableLayout() {
  return async function transform(tree: HastNode) {
    async function visit(node: HastNode, inIsolated: boolean): Promise<void> {
      if (node.type === "raw" && typeof node.value === "string") {
        if (
          !inIsolated &&
          node.value.includes("<table") &&
          !node.value.includes("folio-table-wrap") &&
          !node.value.includes("folio-rich-table-wrap")
        ) {
          if (RICH_TABLE_ATTR_RE.test(node.value)) {
            node.value = await enhanceRawTableHtml(node.value);
          } else {
            node.value = node.value.replace(
              /<table(?![^>]*\bclass=)([^>]*)>([\s\S]*?)<\/table>/g,
              '<div class="folio-table-wrap"><table class="folio-table--fit"$1>$2</table></div>'
            );
          }
        }
        return;
      }

      if (!Array.isArray(node.children) || node.children.length === 0) return;

      // `.folio-prose-slot` re-opens prose layout inside `.not-content` containers
      const nextIsolated = hasClass(node, "folio-prose-slot")
        ? false
        : inIsolated ||
          hasClass(node, "not-content") ||
          hasClass(node, "folio-table-wrap") ||
          hasClass(node, "folio-rich-table-wrap") ||
          (node.type === "element" && (node.tagName === "math" || node.tagName === "svg"));

      const nextChildren: HastNode[] = [];
      for (const rawChild of node.children) {
        const isMdxHtmlTable =
          !nextIsolated &&
          (rawChild.type === "mdxJsxFlowElement" || rawChild.type === "mdxJsxTextElement") &&
          rawChild.name === "table" &&
          !hasClass(rawChild, "folio-rich-table") &&
          getClassList(rawChild).length === 0;
        const child = isMdxHtmlTable ? mdxJsxToHtmlElement(rawChild) : rawChild;

        if (
          !nextIsolated &&
          child.type === "element" &&
          child.tagName === "table" &&
          !hasClass(child, "folio-rich-table") &&
          getClassList(child).length === 0
        ) {
          if (hasEnhancedTableAttrs(child)) {
            nextChildren.push(await enhanceRichTableElement(child));
          } else {
            decorateTable(child);
            nextChildren.push({
              type: "element",
              tagName: "div",
              properties: { className: ["folio-table-wrap"] },
              children: [child],
            });
          }
          continue;
        }
        await visit(child, nextIsolated);
        nextChildren.push(child);
      }
      node.children = nextChildren;
    }

    await visit(tree, false);
  };
}

export default rehypeTableLayout;
