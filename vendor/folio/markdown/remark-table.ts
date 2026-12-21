/**
 * Remark plugin: compiles fenced ` ```table ` DSL blocks into the exact same DOM structure
 * as `<RichTable>` (`.folio-rich-table-wrap > table.folio-rich-table`).
 *
 * Emits pure mdast/HAST nodes (no raw `{ type: "html" }` strings) and parses cell content
 * through the active unified `this.parse(...)` processor so it works identically in both
 * `.md` and `.mdx` while preserving all downstream remark/rehype plugins (`remarkMath`,
 * `remarkMarker`, `remarkAbbreviations`, `remarkMermaid`, `rehypeKatex`, `rehypeTableLayout`).
 *
 * Example:
 * ```table border="all" cols="18%, 42%, 20%, 20%" layout="full" striped
 * @row header color="red"
 * @th Distribution
 * @th PMF
 * @th Mean
 * @th Variance
 *
 * @row
 * @cell [color="muted" nowrap] Binomial $X \sim B(n, p)$
 * @cell $P(X=k) = \binom{n}{k} p^k (1-p)^{n-k}$
 * @cell [align="center"] $np$
 * @cell [align="center"] $np(1-p)$
 * ```
 */

import { h, s, type Child, type Properties } from "hastscript";
import {
  getCodeLangLabel,
  highlightCodeHastLines,
  normalizeCodeLang,
} from "../lib/code-highlight.js";
import {
  normalizeAlign,
  normalizeVAlign,
  resolveCellBorderStyle,
  resolveColLayout,
  resolveColorAttrs,
  resolveTextColorStyle,
  type BorderStyleMode,
  type TableLayoutMode,
} from "../lib/kit/rich-table.js";

type AttrValue = string | boolean | number;
type AttrMap = Record<string, AttrValue>;

interface MdastNode {
  type: string;
  lang?: string | null;
  meta?: string | null;
  value?: string;
  children?: MdastNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, unknown>;
    hChildren?: unknown[];
  };
}

interface UnifiedProcessorLike {
  parse?: (doc: string) => MdastNode;
}

const TABLE_LANG = "table";

function parseAttrs(raw: string): AttrMap {
  const attrs: AttrMap = {};
  const re = /([A-Za-z][A-Za-z0-9_-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const key = m[1];
    if (m[2] !== undefined) {
      attrs[key] = m[2];
    } else if (m[3] !== undefined) {
      attrs[key] = m[3];
    } else if (m[4] !== undefined) {
      const val = m[4];
      if (val === "true") attrs[key] = true;
      else if (val === "false") attrs[key] = false;
      else if (/^-?\d+(?:\.\d+)?$/.test(val)) attrs[key] = Number(val);
      else attrs[key] = val;
    } else {
      attrs[key] = true;
    }
  }
  return attrs;
}

function getStr(attrs: AttrMap, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = attrs[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number") return String(v);
  }
  return undefined;
}

function getBool(attrs: AttrMap, ...keys: string[]): boolean | undefined {
  for (const k of keys) {
    const v = attrs[k];
    if (typeof v === "boolean") return v;
    if (typeof v === "string") {
      if (v === "true" || v === "1") return true;
      if (v === "false" || v === "0") return false;
    }
  }
  return undefined;
}

function getNum(attrs: AttrMap, ...keys: string[]): number | undefined {
  for (const k of keys) {
    const v = attrs[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && /^\d+$/.test(v.trim())) return Number(v.trim());
  }
  return undefined;
}

interface ParsedCell {
  header: boolean;
  attrs: AttrMap;
  lines: string[];
}

interface ParsedRow {
  header: boolean;
  attrs: AttrMap;
  cells: ParsedCell[];
}

interface ParsedTable {
  attrs: AttrMap;
  rows: ParsedRow[];
}

function splitBracketHeader(rest: string): { attrs: AttrMap; inlineText: string } {
  const trimmed = rest.trimStart();
  if (!trimmed.startsWith("[")) {
    return { attrs: {}, inlineText: trimmed };
  }
  let inQuote: string | null = null;
  for (let i = 1; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (inQuote) {
      if (ch === "\\" && i + 1 < trimmed.length) {
        i += 1;
        continue;
      }
      if (ch === inQuote) inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      continue;
    }
    if (ch === "]") {
      const attrPart = trimmed.slice(1, i);
      const inlineText = trimmed.slice(i + 1).replace(/^\s+/, "");
      return { attrs: parseAttrs(attrPart), inlineText };
    }
  }
  return { attrs: {}, inlineText: trimmed };
}

function parseTableDsl(meta: string, body: string): ParsedTable {
  const tableAttrs = parseAttrs(meta);
  const rows: ParsedRow[] = [];
  let currentRow: ParsedRow | null = null;
  let currentCell: ParsedCell | null = null;

  const lines = body.replace(/\r\n/g, "\n").split("\n");
  let insideInnerFence = false;

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (trimmedStart.startsWith("```") || trimmedStart.startsWith("~~~")) {
      insideInnerFence = !insideInnerFence;
    }

    if (!insideInnerFence) {
      if (!currentRow) {
        const colsMatch = /^@cols\s+(.+)$/.exec(trimmedStart);
        if (colsMatch) {
          tableAttrs.cols = colsMatch[1].trim();
          continue;
        }
        const captionMatch = /^@caption\s+(.+)$/.exec(trimmedStart);
        if (captionMatch) {
          tableAttrs.caption = captionMatch[1].trim();
          continue;
        }
      }

      const rowMatch = /^@(row|header)(?:\s+(.*))?$/.exec(trimmedStart);
      if (rowMatch) {
        const isHeader = rowMatch[1] === "header";
        const rest = (rowMatch[2] ?? "").trim();
        const bracket = rest.startsWith("[") ? splitBracketHeader(rest).attrs : parseAttrs(rest);
        currentRow = {
          header: isHeader || getBool(bracket, "header") === true,
          attrs: bracket,
          cells: [],
        };
        rows.push(currentRow);
        currentCell = null;
        continue;
      }

      const cellMatch = /^@(cell|th|td)(?:\s+(.*))?$/.exec(trimmedStart);
      if (cellMatch) {
        if (!currentRow) {
          currentRow = { header: false, attrs: {}, cells: [] };
          rows.push(currentRow);
        }
        const isTh = cellMatch[1] === "th";
        const rest = cellMatch[2] ?? "";
        const { attrs, inlineText } = splitBracketHeader(rest);
        currentCell = {
          header: isTh || currentRow.header || getBool(attrs, "header") === true,
          attrs,
          lines: inlineText ? [inlineText] : [],
        };
        currentRow.cells.push(currentCell);
        continue;
      }
    }

    if (currentCell) {
      currentCell.lines.push(line.startsWith("\\@") ? line.slice(1) : line);
    }
  }

  return { attrs: tableAttrs, rows };
}

function stripOptionalOuterFence(raw: string): string {
  const trimmed = raw.trim();
  const m = /^(?:```|~~~)[A-Za-z0-9_+-]*\n([\s\S]*?)\n(?:```|~~~)$/.exec(trimmed);
  return m ? m[1] : trimmed;
}

function copySvg() {
  return s(
    "svg",
    {
      className: ["folio-code-toolbtn-icon"],
      viewBox: "0 0 24 24",
      width: 16,
      height: 16,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    [
      s("rect", { width: 14, height: 14, x: 8, y: 8, rx: 2, ry: 2 }),
      s("path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }),
    ]
  );
}

function checkSvg() {
  return s(
    "svg",
    {
      className: ["folio-code-toolbtn-icon"],
      viewBox: "0 0 24 24",
      width: 16,
      height: 16,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    [s("path", { d: "M20 6 9 17l-5-5" })]
  );
}

function parseCellMarkdown(rawBody: string, processor: UnifiedProcessorLike): MdastNode[] {
  if (!rawBody) return [];
  if (typeof processor.parse === "function") {
    try {
      const root = processor.parse(rawBody);
      if (Array.isArray(root?.children)) return root.children;
    } catch {
      // Fallback to plain paragraph if cell contains malformed MDX syntax
    }
  }
  return [{ type: "paragraph", children: [{ type: "text", value: rawBody }] }];
}

async function buildCellNode(
  cell: ParsedCell,
  processor: UnifiedProcessorLike
): Promise<MdastNode> {
  const rawBody = cell.lines.join("\n").trim();
  const codeAttr = cell.attrs.code;
  const isCodeCell = codeAttr !== undefined && codeAttr !== false;

  const { semantic: semanticBg, styleParts: bgParts } = resolveColorAttrs(
    getStr(cell.attrs, "color", "bg"),
    "cell"
  );
  const fgParts = resolveTextColorStyle(getStr(cell.attrs, "textColor", "text-color", "fg"));
  const borderParts = resolveCellBorderStyle({
    border: cell.attrs.border as string | boolean | undefined,
    borderTop: getBool(cell.attrs, "borderTop", "border-top"),
    borderRight: getBool(cell.attrs, "borderRight", "border-right"),
    borderBottom: getBool(cell.attrs, "borderBottom", "border-bottom"),
    borderLeft: getBool(cell.attrs, "borderLeft", "border-left"),
    borderColor: getStr(cell.attrs, "borderColor", "border-color"),
    borderStyle: getStr(cell.attrs, "borderStyle", "border-style") as BorderStyleMode | undefined,
  });

  const sizeParts: string[] = [];
  const width = getStr(cell.attrs, "width");
  const minWidth = getStr(cell.attrs, "minWidth", "min-width");
  const maxWidth = getStr(cell.attrs, "maxWidth", "max-width");
  if (width) sizeParts.push(`width:${width}`);
  if (minWidth) sizeParts.push(`min-width:${minWidth}`);
  if (maxWidth) sizeParts.push(`max-width:${maxWidth}`);

  const styleStr = [...bgParts, ...fgParts, ...borderParts, ...sizeParts].join(";");
  const align = normalizeAlign(getStr(cell.attrs, "align"));
  const valign = normalizeVAlign(getStr(cell.attrs, "valign"));
  const nowrap = getBool(cell.attrs, "nowrap") === true;
  const highlight = getBool(cell.attrs, "highlight", "hl") === true;
  const padding = getStr(cell.attrs, "padding", "pad") ?? (isCodeCell ? "none" : undefined);
  const colspan = getNum(cell.attrs, "colspan");
  const rowspan = getNum(cell.attrs, "rowspan");

  const cellProps: Record<string, unknown> = {};
  if (colspan && colspan > 1) cellProps.colSpan = colspan;
  if (rowspan && rowspan > 1) cellProps.rowSpan = rowspan;
  if (semanticBg) cellProps["data-folio-cell-color"] = semanticBg;
  if (highlight) cellProps["data-folio-cell-hl"] = "1";
  if (align) cellProps["data-folio-align"] = align;
  if (valign) cellProps["data-folio-valign"] = valign;
  if (nowrap) cellProps["data-folio-nowrap"] = "1";
  if (padding) cellProps["data-folio-pad"] = padding;
  if (isCodeCell) cellProps["data-folio-cell-kind"] = "code";
  if (styleStr) cellProps.style = styleStr;

  const tag = cell.header ? "th" : "td";

  if (isCodeCell) {
    const rawLang = typeof codeAttr === "string" ? codeAttr : "plaintext";
    const codeLang = normalizeCodeLang(rawLang);
    const codeLangLabel = getCodeLangLabel(rawLang);
    const codeTitle = getStr(cell.attrs, "codeTitle", "code-title", "title");
    const lineNumbers = getBool(cell.attrs, "lineNumbers", "line-numbers") === true;
    const copyable = getBool(cell.attrs, "copyable") !== false;
    const codeSource = stripOptionalOuterFence(rawBody);
    const lineNodes = await highlightCodeHastLines(codeSource, codeLang);

    const codeBoxChildren: Child[] = [];
    if (codeTitle || copyable) {
      const barChildren: Child[] = [];
      if (codeTitle) {
        barChildren.push(h("span", { className: ["folio-cell-code-title"] }, codeTitle));
        if (codeLang !== "plaintext") {
          barChildren.push(h("span", { className: ["folio-cell-code-lang"] }, codeLangLabel));
        }
      }
      if (copyable) {
        barChildren.push(
          h(
            "button",
            {
              className: ["folio-code-toolbtn", "folio-cell-code-copy"],
              type: "button",
              "data-folio-cell-copy": "",
              "aria-label": "Copy cell code",
              title: "Copy cell code",
            },
            [
              h("span", { className: ["folio-code-icon-copy"], "aria-hidden": "true" }, [
                copySvg(),
              ]),
              h("span", { className: ["folio-code-icon-check"], "aria-hidden": "true" }, [
                checkSvg(),
              ]),
            ]
          )
        );
      }
      codeBoxChildren.push(
        h(
          "div",
          { className: ["folio-cell-code-bar", ...(codeTitle ? [] : ["is-floating"])] },
          ...barChildren
        )
      );
    }

    codeBoxChildren.push(
      h("pre", { className: ["folio-cell-code-pre"], "data-folio-copy-text": codeSource }, [
        h("code", { className: [`language-${codeLang}`] }, ...(lineNodes as unknown as Child[])),
      ])
    );

    const codeBox = h(
      "div",
      {
        className: [
          "folio-cell-code",
          "not-content",
          ...(lineNumbers ? ["folio-code-linenumbers"] : []),
        ],
        "data-folio-cell-code": "",
      },
      ...codeBoxChildren
    );

    return {
      type: "folioRichTableCell",
      data: {
        hName: tag,
        hProperties: cellProps,
        hChildren: [codeBox],
      },
      children: [],
    };
  }

  const parsedChildren = parseCellMarkdown(rawBody, processor);
  const transformedChildren = await Promise.all(
    parsedChildren.map(child => transformNode(child, processor))
  );

  return {
    type: "folioRichTableCell",
    data: {
      hName: tag,
      hProperties: cellProps,
    },
    children: [
      {
        type: "folioProseSlot",
        data: {
          hName: "div",
          hProperties: { className: ["folio-prose-slot"] },
        },
        children: transformedChildren,
      },
    ],
  };
}

async function buildTableNode(
  meta: string,
  body: string,
  processor: UnifiedProcessorLike
): Promise<MdastNode> {
  const parsed = parseTableDsl(meta, body);
  const { attrs, rows } = parsed;
  const border = getStr(attrs, "border") ?? "all";
  const layout = getStr(attrs, "layout") as TableLayoutMode | undefined;
  const colLayout = resolveColLayout(getStr(attrs, "cols"), layout);
  const colList = colLayout.cols;
  const density = getStr(attrs, "density") ?? "normal";
  const striped = getBool(attrs, "striped") === true;
  const nowrap = getBool(attrs, "nowrap") === true;
  const align = normalizeAlign(getStr(attrs, "align"));
  const valign = normalizeVAlign(getStr(attrs, "valign"));
  const caption = getStr(attrs, "caption");
  const sticky = getBool(attrs, "stickyHeader", "sticky-header", "sticky") === true;
  const rounded = getBool(attrs, "rounded") ?? border !== "none";
  const hasExplicitLayout = layout !== undefined || colList.length > 0 || nowrap;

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

  const tableChildren: MdastNode[] = [];

  if (caption) {
    tableChildren.push({
      type: "folioRichTableCaption",
      data: {
        hName: "caption",
        hProperties: { className: ["folio-rich-table-caption"] },
        hChildren: [{ type: "text", value: caption }],
      },
      children: [],
    });
  }

  if (colList.length > 0) {
    const colElements = colList.map(c => {
      const colProps: Properties = {};
      if (c.isAuto) colProps["data-folio-col-auto"] = "1";
      if (c.width) colProps.style = `width:${c.width}`;
      return h("col", colProps);
    });
    tableChildren.push({
      type: "folioRichTableColgroup",
      data: {
        hName: "colgroup",
        hProperties: {},
        hChildren: colElements,
      },
      children: [],
    });
  }

  const headRows: MdastNode[] = [];
  const bodyRows: MdastNode[] = [];
  let splitHeaderDone = false;

  for (const row of rows) {
    const rowProps: Record<string, unknown> = {};
    if (row.header) rowProps["data-folio-row-header"] = "1";
    const { semantic: rowBg, styleParts: rowBgParts } = resolveColorAttrs(
      getStr(row.attrs, "color", "bg"),
      "cell"
    );
    const rowFgParts = resolveTextColorStyle(getStr(row.attrs, "textColor", "text-color", "fg"));
    const rowBorderParts = resolveCellBorderStyle({
      border: row.attrs.border as string | boolean | undefined,
      borderTop: getBool(row.attrs, "borderTop", "border-top"),
      borderRight: getBool(row.attrs, "borderRight", "border-right"),
      borderBottom: getBool(row.attrs, "borderBottom", "border-bottom"),
      borderLeft: getBool(row.attrs, "borderLeft", "border-left"),
      borderColor: getStr(row.attrs, "borderColor", "border-color"),
      borderStyle: getStr(row.attrs, "borderStyle", "border-style") as BorderStyleMode | undefined,
    });
    const rowAlign = normalizeAlign(getStr(row.attrs, "align"));
    const rowVAlign = normalizeVAlign(getStr(row.attrs, "valign"));
    if (rowBg) rowProps["data-folio-cell-color"] = rowBg;
    if (rowAlign) rowProps["data-folio-align"] = rowAlign;
    if (rowVAlign) rowProps["data-folio-valign"] = rowVAlign;
    const rowStyle = [...rowBgParts, ...rowFgParts, ...rowBorderParts].join(";");
    if (rowStyle) rowProps.style = rowStyle;

    const cellNodes = await Promise.all(row.cells.map(cell => buildCellNode(cell, processor)));
    const trNode: MdastNode = {
      type: "folioRichTableRow",
      data: {
        hName: "tr",
        hProperties: rowProps,
      },
      children: cellNodes,
    };

    if (!splitHeaderDone && row.header && bodyRows.length === 0) {
      headRows.push(trNode);
    } else {
      splitHeaderDone = true;
      bodyRows.push(trNode);
    }
  }

  if (headRows.length > 0) {
    tableChildren.push({
      type: "folioRichTableHead",
      data: { hName: "thead", hProperties: {} },
      children: headRows,
    });
  }
  if (bodyRows.length > 0) {
    tableChildren.push({
      type: "folioRichTableBody",
      data: { hName: "tbody", hProperties: {} },
      children: bodyRows,
    });
  }

  return {
    type: "folioRichTable",
    data: {
      hName: "div",
      hProperties: wrapProps,
    },
    children: [
      {
        type: "folioRichTableElement",
        data: {
          hName: "table",
          hProperties: { className: ["folio-rich-table"] },
        },
        children: tableChildren,
      },
    ],
  };
}

async function transformNode(node: MdastNode, processor: UnifiedProcessorLike): Promise<MdastNode> {
  if (!node || typeof node !== "object") return node;
  if (node.type === "code" && String(node.lang ?? "").toLowerCase() === TABLE_LANG) {
    return buildTableNode(String(node.meta ?? ""), String(node.value ?? ""), processor);
  }
  if (Array.isArray(node.children)) {
    node.children = await Promise.all(node.children.map(child => transformNode(child, processor)));
  }
  return node;
}

export function remarkTable(this: UnifiedProcessorLike | void) {
  const processor: UnifiedProcessorLike =
    this && (typeof this === "object" || typeof this === "function")
      ? (this as UnifiedProcessorLike)
      : {};
  return async function transform(tree: MdastNode) {
    await transformNode(tree, processor);
  };
}

export default remarkTable;
