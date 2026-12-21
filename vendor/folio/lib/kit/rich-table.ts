/**
 * Shared style mapping & attribute utilities for Folio RichTable, Row, Cell,
 * Columns/Column, Callout, Card, Markdown ` ```table ` DSL, and native `<table data-*>`.
 *
 * Isolates table cell tint (`--folio-cell-bg`) from block surface tint (`--folio-surface-bg`)
 * so nested `<Card>`, `<Callout>`, or `<Column>` inside a colored `<Cell>` never inherit
 * the outer table cell's background tint.
 */

export type TableBorderMode = "all" | "horizontal" | "outer" | "none";
export type TableLayoutMode = "auto" | "fit" | "fixed" | "full" | "scroll";
export type TableDensity = "compact" | "normal" | "comfortable";
export type AlignMode = "left" | "center" | "right" | "start" | "end";
export type VAlignMode = "top" | "middle" | "bottom";
export type BorderStyleMode = "solid" | "dashed" | "dotted";
export type ColorTargetKind = "cell" | "surface";

export const SEMANTIC_CELL_COLORS = new Set([
  "muted",
  "accent",
  "blue",
  "green",
  "orange",
  "purple",
  "red",
  "yellow",
  "cyan",
]);

export type BorderSidesInput =
  | boolean
  | string
  | {
      top?: boolean;
      right?: boolean;
      bottom?: boolean;
      left?: boolean;
    };

export interface CellBorderInput {
  border?: BorderSidesInput;
  borderTop?: boolean;
  borderRight?: boolean;
  borderBottom?: boolean;
  borderLeft?: boolean;
  borderColor?: string;
  borderStyle?: BorderStyleMode;
}

export function normalizeAlign(align?: string): "start" | "center" | "end" | undefined {
  if (!align) return undefined;
  const v = align.trim().toLowerCase();
  if (v === "left" || v === "start") return "start";
  if (v === "center") return "center";
  if (v === "right" || v === "end") return "end";
  return undefined;
}

export function normalizeVAlign(valign?: string): VAlignMode | undefined {
  if (!valign) return undefined;
  const v = valign.trim().toLowerCase();
  if (v === "top" || v === "middle" || v === "bottom") return v;
  return undefined;
}

export interface ResolvedColSpec {
  width?: string;
  isAuto?: boolean;
}

export interface ResolvedColLayout {
  cols: ResolvedColSpec[];
  colMode?: "adaptive" | "fixed";
}

function formatPct(value: number): string {
  return `${Number(value.toFixed(4))}%`;
}

function tokenizeCols(cols?: string | Array<string | number>): string[] {
  if (!cols) return [];
  const rawList = Array.isArray(cols)
    ? cols.map(v => String(v).trim()).filter(Boolean)
    : String(cols)
        .split(/[,\s]+/)
        .map(s => s.trim())
        .filter(Boolean);
  if (rawList.length === 1 && /^\d+(?:\.\d+)?(?::\d+(?:\.\d+)?)+$/.test(rawList[0])) {
    return rawList[0].split(":").map(part => `${part}fr`);
  }
  return rawList;
}

/**
 * Resolves RichTable column width expressions:
 * - Ratios: `cols="1:4"`, `"1fr 4fr"`, `[1, 4]`, `[22, 26, 52]`
 * - Adaptive + flex: `cols="auto 1fr"`, `"auto 1fr auto"`, `"fit 1fr"`
 * - Mixed fixed + flex: `cols="7rem 1fr"`, `"120px 1fr 2fr"`
 * - Standard percentages/lengths: `cols="18% 82%"`, `"200px auto"`
 */
export function resolveColLayout(
  cols?: string | Array<string | number>,
  layout?: TableLayoutMode
): ResolvedColLayout {
  const tokens = tokenizeCols(cols);
  if (tokens.length === 0) {
    if (layout === "auto" || layout === "fit") return { cols: [], colMode: "adaptive" };
    if (layout === "fixed") return { cols: [], colMode: "fixed" };
    return { cols: [] };
  }

  type TokenKind =
    | { kind: "auto" }
    | { kind: "fr"; weight: number }
    | { kind: "fixed"; css: string };

  const parsed: TokenKind[] = tokens.map(tok => {
    const lower = tok.toLowerCase();
    if (lower === "auto" || lower === "fit" || lower === "fit-content") {
      return { kind: "auto" };
    }
    const frMatch = /^(\d+(?:\.\d+)?)fr$/i.exec(tok);
    if (frMatch) {
      return { kind: "fr", weight: Math.max(0.01, Number(frMatch[1])) };
    }
    if (/^\d+(?:\.\d+)?$/.test(tok)) {
      return { kind: "fr", weight: Math.max(0.01, Number(tok)) };
    }
    return { kind: "fixed", css: tok };
  });

  const hasAuto = parsed.some(t => t.kind === "auto");
  const totalFr = parsed.reduce((sum, t) => sum + (t.kind === "fr" ? t.weight : 0), 0);
  const frCount = parsed.filter(t => t.kind === "fr").length;
  const fixedItems = parsed.filter((t): t is { kind: "fixed"; css: string } => t.kind === "fixed");

  // With `auto` columns and non-fixed layout, shrink `auto` columns via 1% under `table-layout: auto`
  if (hasAuto && layout !== "fixed") {
    const resolved: ResolvedColSpec[] = parsed.map(t => {
      if (t.kind === "auto") return { width: "1%", isAuto: true };
      if (t.kind === "fixed") return { width: t.css };
      if (frCount === 1) return { width: "auto" };
      const pct = totalFr > 0 ? (t.weight / totalFr) * 100 : 100 / Math.max(1, frCount);
      return { width: fixedItems.length === 0 ? formatPct(pct * 0.85) : formatPct(pct * 0.7) };
    });
    return { cols: resolved, colMode: "adaptive" };
  }

  // Without `auto` columns: convert ratios/fixed mixes to CSS widths under `table-layout: fixed`
  const fixedSumExpr = fixedItems.map(f => f.css).join(" + ");
  const resolved: ResolvedColSpec[] = parsed.map(t => {
    if (t.kind === "auto") return { width: "auto" };
    if (t.kind === "fixed") return { width: t.css };
    if (fixedItems.length === 0) {
      return { width: formatPct((t.weight / totalFr) * 100) };
    }
    if (frCount === 1) {
      return { width: "auto" };
    }
    const share = Number((t.weight / totalFr).toFixed(6));
    return { width: `calc((100% - (${fixedSumExpr})) * ${share})` };
  });

  const colMode = layout === "auto" || layout === "fit" ? "adaptive" : "fixed";
  return { cols: resolved, colMode };
}

export function normalizeCols(cols?: string | Array<string | number>): string[] {
  return resolveColLayout(cols).cols.map(c => c.width ?? "auto");
}

/**
 * Resolves background color attributes:
 * - Semantic name (`green`/`red`/`blue`/...) -> `semantic` attribute (auto-adapts to all 4 themes + print)
 * - Custom color (`"#eaf2de"`, `"light:#eaf2de dark:#23311b"`, or `{ light, dark }`) -> CSS vars
 *
 * Uses `--folio-cell-bg*` for table cells/rows and `--folio-surface-bg*` for `<Card>`/`<Column>`/`<Callout>`.
 */
export function resolveColorAttrs(
  color?: string | { light?: string; dark?: string },
  target: ColorTargetKind = "cell"
): {
  semantic?: string;
  styleParts: string[];
} {
  if (!color) return { styleParts: [] };
  const varName = target === "surface" ? "--folio-surface-bg" : "--folio-cell-bg";
  if (typeof color === "object") {
    const parts: string[] = [];
    if (color.light) parts.push(`${varName}:${color.light}`);
    if (color.dark) parts.push(`${varName}-dark:${color.dark}`);
    return { styleParts: parts };
  }
  const trimmed = color.trim();
  if (!trimmed) return { styleParts: [] };
  const lower = trimmed.toLowerCase();
  if (SEMANTIC_CELL_COLORS.has(lower)) {
    return { semantic: lower, styleParts: [] };
  }
  const lightMatch = /(?:^|\s)light:(\S+)/i.exec(trimmed);
  const darkMatch = /(?:^|\s)dark:(\S+)/i.exec(trimmed);
  if (lightMatch || darkMatch) {
    const parts: string[] = [];
    if (lightMatch) parts.push(`${varName}:${lightMatch[1]}`);
    if (darkMatch) parts.push(`${varName}-dark:${darkMatch[1]}`);
    return { styleParts: parts };
  }
  return { styleParts: [`${varName}:${trimmed}`] };
}

export function resolveTextColorStyle(
  textColor?: string | { light?: string; dark?: string }
): string[] {
  if (!textColor) return [];
  if (typeof textColor === "object") {
    const parts: string[] = [];
    if (textColor.light) parts.push(`--folio-cell-fg:${textColor.light}`);
    if (textColor.dark) parts.push(`--folio-cell-fg-dark:${textColor.dark}`);
    return parts;
  }
  const trimmed = textColor.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();
  if (SEMANTIC_CELL_COLORS.has(lower)) {
    if (lower === "muted") return ["--folio-cell-fg:var(--sl-color-gray-3)"];
    if (lower === "accent") return ["--folio-cell-fg:var(--sl-color-text-accent)"];
    if (lower === "yellow") return ["--folio-cell-fg:var(--sl-color-orange-high, #8a4805)"];
    if (lower === "cyan") return ["--folio-cell-fg:var(--sl-color-blue-high, #115370)"];
    return [`--folio-cell-fg:var(--sl-color-${lower}-high, var(--sl-color-${lower}))`];
  }
  const lightMatch = /(?:^|\s)light:(\S+)/i.exec(trimmed);
  const darkMatch = /(?:^|\s)dark:(\S+)/i.exec(trimmed);
  if (lightMatch || darkMatch) {
    const parts: string[] = [];
    if (lightMatch) parts.push(`--folio-cell-fg:${lightMatch[1]}`);
    if (darkMatch) parts.push(`--folio-cell-fg-dark:${darkMatch[1]}`);
    return parts;
  }
  return [`--folio-cell-fg:${trimmed}`];
}

function resolveSemanticBorderColor(borderColor: string): string {
  const trimmed = borderColor.trim();
  const lower = trimmed.toLowerCase();
  if (!SEMANTIC_CELL_COLORS.has(lower)) return trimmed;
  if (lower === "muted") return "var(--sl-color-gray-4)";
  if (lower === "accent") return "var(--sl-color-accent)";
  if (lower === "yellow") return "var(--sl-color-orange, #d99b1e)";
  if (lower === "cyan") return "var(--sl-color-blue, #3d9ac2)";
  return `var(--sl-color-${lower})`;
}

/**
 * Resolves per-side border overrides.
 * Uses `border-style: hidden` to suppress shared borders under `border-collapse: collapse`,
 * and explicit `1px <style>` to draw borders on selected sides.
 */
export function resolveCellBorderStyle(input: CellBorderInput): string[] {
  const sides: {
    top?: boolean;
    right?: boolean;
    bottom?: boolean;
    left?: boolean;
  } = {};

  const { border, borderTop, borderRight, borderBottom, borderLeft, borderColor, borderStyle } =
    input;
  if (typeof border === "boolean") {
    sides.top = border;
    sides.right = border;
    sides.bottom = border;
    sides.left = border;
  } else if (typeof border === "object" && border !== null) {
    if (border.top !== undefined) sides.top = border.top;
    if (border.right !== undefined) sides.right = border.right;
    if (border.bottom !== undefined) sides.bottom = border.bottom;
    if (border.left !== undefined) sides.left = border.left;
  } else if (typeof border === "string" && border.trim()) {
    const tokens = border
      .trim()
      .toLowerCase()
      .split(/[\s,]+/);
    for (const tok of tokens) {
      if (tok === "none" || tok === "0" || tok === "false") {
        sides.top = sides.right = sides.bottom = sides.left = false;
      } else if (tok === "all" || tok === "true") {
        sides.top = sides.right = sides.bottom = sides.left = true;
      } else if (tok === "horizontal" || tok === "y") {
        sides.top = sides.bottom = true;
        sides.right = sides.left = false;
      } else if (tok === "vertical" || tok === "x") {
        sides.left = sides.right = true;
        sides.top = sides.bottom = false;
      } else if (tok === "top" || tok === "+top") {
        sides.top = true;
      } else if (tok === "right" || tok === "+right") {
        sides.right = true;
      } else if (tok === "bottom" || tok === "+bottom") {
        sides.bottom = true;
      } else if (tok === "left" || tok === "+left") {
        sides.left = true;
      } else if (tok === "-top" || tok === "no-top") {
        sides.top = false;
      } else if (tok === "-right" || tok === "no-right") {
        sides.right = false;
      } else if (tok === "-bottom" || tok === "no-bottom") {
        sides.bottom = false;
      } else if (tok === "-left" || tok === "no-left") {
        sides.left = false;
      }
    }
  }

  if (borderTop !== undefined) sides.top = borderTop;
  if (borderRight !== undefined) sides.right = borderRight;
  if (borderBottom !== undefined) sides.bottom = borderBottom;
  if (borderLeft !== undefined) sides.left = borderLeft;

  const activeStyle = borderStyle ?? "solid";
  const parts: string[] = [];
  if (borderColor && borderColor.trim()) {
    parts.push(`--folio-cell-bcolor:${resolveSemanticBorderColor(borderColor)}`);
  }

  const emitSide = (prop: string, val: boolean | undefined) => {
    if (val === undefined) return;
    if (val) {
      parts.push(
        `border-${prop}:1px ${activeStyle} var(--folio-cell-bcolor, var(--folio-rt-border))`
      );
    } else {
      parts.push(`border-${prop}-style:hidden`);
    }
  };
  emitSide("top", sides.top);
  emitSide("right", sides.right);
  emitSide("bottom", sides.bottom);
  emitSide("left", sides.left);

  if (
    borderStyle &&
    sides.top === undefined &&
    sides.right === undefined &&
    sides.bottom === undefined &&
    sides.left === undefined
  ) {
    parts.push(`border-style:${borderStyle}`);
  }
  return parts;
}

export function decodeSlotToCode(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|pre)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/^\n+|\n+$/g, "");
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
