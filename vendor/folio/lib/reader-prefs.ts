/**
 * Reader preferences single source of truth.
 *
 * State attributes written to <html>:
 *   data-theme               gray | green | cream | dark
 *   data-mode                light | dark
 *   data-folio-layout        all | no-toc | no-nav | clean (omitted for all)
 *   data-folio-header        hide-title | hide-cover | hide-both (omitted for show-all)
 *   data-folio-table         full | scroll (omitted for wrap)
 *   data-folio-width         wide | full (omitted for default or narrow viewports)
 *   data-folio-columns       "left right" | "left" | "right" | ""
 *   data-folio-ghost         "left right" | "left" | "right" | ""
 *   data-folio-drawer        "yes" | omitted
 *   data-folio-width-control "show" | omitted
 *   data-folio-font-cjk      font id
 *   data-folio-font-latin    font id
 *
 * CSS custom properties written to <html>:
 *   --folio-w-wide, --folio-w-full, --folio-doc-font-size, --folio-doc-block-gap
 *
 * localStorage keys (public contract shared with Head bootstrap and print shell):
 *   folio-theme, folio-reader-layout, folio-reader-header, folio-reader-width,
 *   folio-reader-font, folio-reader-gap, folio-font-cjk, folio-font-latin,
 *   folio-answers-default, folio-print-auto-mcq, folio-print-table-pairs
 */

import {
  CODE_THEME_KEY,
  DEFAULT_CODE_THEME,
  isFolioCodeTheme,
  type FolioCodeThemeId,
} from "./code-themes.js";
import { FONT_CJK_KEY, FONT_LATIN_KEY } from "./fonts.js";

export const FONT_PRESETS = [
  "8pt",
  "9pt",
  "10pt",
  "11pt",
  "12pt",
  "13pt",
  "14pt",
  "16pt",
  "18pt",
  "20pt",
] as const;

export const GAP_PRESETS = [
  "0.25em",
  "0.35em",
  "0.45em",
  "0.65em",
  "0.85em",
  "1.3em",
  "1.4em",
  "1.75em",
  "2.1em",
  "2.5em",
] as const;

export const DEFAULT_FONT_IDX = 4; // 12pt
export const DEFAULT_GAP_IDX = 5; // 1.3em

export const presetTickLabel = (v: string): string => v.replace(/(pt|em)$/, "");

export const THEME_KEY = "folio-theme";
export const LAYOUT_KEY = "folio-reader-layout";
export const HEADER_KEY = "folio-reader-header";
export const TABLE_MODE_KEY = "folio-table-mode";
export const WIDTH_KEY = "folio-reader-width";
export const FONT_IDX_KEY = "folio-reader-font";
export const GAP_IDX_KEY = "folio-reader-gap";
export const ANSWERS_DEFAULT_KEY = "folio-answers-default";
export const PRINT_AUTO_MCQ_KEY = "folio-print-auto-mcq";
export const PRINT_TABLE_PAIRS_KEY = "folio-print-table-pairs";
export const PRINT_IMG_SIZE_KEY = "folio-print-img-size";
export { CODE_THEME_KEY, FONT_CJK_KEY, FONT_LATIN_KEY };

export const PREFS_EVENT = "folio:prefs-changed";
export type PrefKind =
  | "theme"
  | "codeTheme"
  | "layout"
  | "header"
  | "table"
  | "width"
  | "font"
  | "gap"
  | "fontCjk"
  | "fontLatin"
  | "answers"
  | "printAutoMcq"
  | "printPairs"
  | "reset";

export type PrefsChangeDetail = { kind: PrefKind; value: string };

export type ResolvedTheme = "gray" | "green" | "cream" | "dark";
export type ThemeChoice = "system" | ResolvedTheme;
export type LayoutMode = "all" | "no-toc" | "no-nav" | "clean";
export type HeaderMode = "show-all" | "hide-title" | "hide-cover" | "hide-both";
export type TableMode = "wrap" | "full" | "scroll";
export type WidthMode = "default" | "wide" | "full";
export type AnswerMode = "expanded" | "collapsed" | "end" | "hidden";

export const DEFAULT_THEME_CHOICE: ThemeChoice = "system";
export const DEFAULT_LAYOUT: LayoutMode = "all";
export const DEFAULT_HEADER: HeaderMode = "show-all";
export const DEFAULT_TABLE_MODE: TableMode = "wrap";
export const DEFAULT_WIDTH: WidthMode = "default";
export const DEFAULT_ANSWERS: AnswerMode = "collapsed";
export const DEFAULT_PRINT_PAIRS = 3;
export const DEFAULT_FONT_CJK = "hei";
export const DEFAULT_FONT_LATIN = "mono";

export const THEME_COLORS: Record<ResolvedTheme, string> = {
  gray: "#edf0f2",
  green: "#ebf2e9",
  cream: "#f3f1ec",
  dark: "#1d1c18",
};

const isResolvedTheme = (v: string | null): v is ResolvedTheme => !!v && v in THEME_COLORS;
const isThemeChoice = (v: string | null): v is ThemeChoice => v === "system" || isResolvedTheme(v);
const isLayout = (v: string | null): v is LayoutMode =>
  v === "all" || v === "no-toc" || v === "no-nav" || v === "clean";
const isHeader = (v: string | null): v is HeaderMode =>
  v === "show-all" || v === "hide-title" || v === "hide-cover" || v === "hide-both";
const isTableMode = (v: string | null): v is TableMode =>
  v === "wrap" || v === "full" || v === "scroll";
const isWidth = (v: string | null): v is WidthMode =>
  v === "default" || v === "wide" || v === "full";
const isAnswer = (v: string | null): v is AnswerMode =>
  v === "expanded" || v === "collapsed" || v === "end" || v === "hidden";

export const hidesSidebar = (l: LayoutMode): boolean => l === "no-nav" || l === "clean";
export const hidesToc = (l: LayoutMode): boolean => l === "no-toc" || l === "clean";
export const themeMode = (t: ResolvedTheme): "light" | "dark" => (t === "dark" ? "dark" : "light");

export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  if (choice !== "system") return choice;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "gray";
  }
  return "gray";
}

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function put(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore private-mode storage errors.
  }
}

const clamp = (n: number, len: number, fallback: number): number =>
  Number.isFinite(n) ? Math.max(0, Math.min(len - 1, Math.round(n))) : fallback;

const clampPairs = (v: string): number => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.max(1, Math.min(5, n)) : DEFAULT_PRINT_PAIRS;
};

const readIdx = (key: string, len: number, fallback: number): number => {
  const raw = get(key);
  return raw === null ? fallback : clamp(Number.parseInt(raw, 10), len, fallback);
};

export const readThemeChoice = (): ThemeChoice => {
  const v = get(THEME_KEY);
  return isThemeChoice(v) ? v : DEFAULT_THEME_CHOICE;
};

export const readTheme = (): ResolvedTheme => resolveTheme(readThemeChoice());

export const readCodeTheme = (): FolioCodeThemeId => {
  const v = get(CODE_THEME_KEY);
  return isFolioCodeTheme(v) ? v : DEFAULT_CODE_THEME;
};

export const readLayout = (): LayoutMode => {
  const v = get(LAYOUT_KEY);
  return isLayout(v) ? v : DEFAULT_LAYOUT;
};

export const readHeader = (): HeaderMode => {
  const v = get(HEADER_KEY);
  return isHeader(v) ? v : DEFAULT_HEADER;
};

export const readTableMode = (): TableMode => {
  const v = get(TABLE_MODE_KEY);
  return isTableMode(v) ? v : DEFAULT_TABLE_MODE;
};

export const readWidth = (): WidthMode => {
  const v = get(WIDTH_KEY);
  return isWidth(v) ? v : DEFAULT_WIDTH;
};

export const readFontIdx = (): number =>
  readIdx(FONT_IDX_KEY, FONT_PRESETS.length, DEFAULT_FONT_IDX);

export const readGapIdx = (): number => readIdx(GAP_IDX_KEY, GAP_PRESETS.length, DEFAULT_GAP_IDX);

function validFontList(attr: string): string[] | null {
  if (typeof document === "undefined") return null;
  const raw = document.documentElement.getAttribute(attr);
  if (!raw) return null;
  const parts = raw.split(",").filter(Boolean);
  return parts.length > 0 ? parts : null;
}

export const readFontCjk = (fallback = DEFAULT_FONT_CJK): string => {
  const value = get(FONT_CJK_KEY);
  if (!value) return fallback;
  const allowed = validFontList("data-folio-valid-cjk");
  return !allowed || allowed.includes(value) ? value : fallback;
};

export const readFontLatin = (fallback = DEFAULT_FONT_LATIN): string => {
  const value = get(FONT_LATIN_KEY);
  if (!value) return fallback;
  const allowed = validFontList("data-folio-valid-latin");
  return !allowed || allowed.includes(value) ? value : fallback;
};

export const readAnswers = (): AnswerMode => {
  const v = get(ANSWERS_DEFAULT_KEY);
  return isAnswer(v) ? v : DEFAULT_ANSWERS;
};

export const readPrintAutoMcq = (): boolean => get(PRINT_AUTO_MCQ_KEY) === "1";

export const readPrintPairs = (): number => {
  const v = get(PRINT_TABLE_PAIRS_KEY);
  return v === null ? DEFAULT_PRINT_PAIRS : clampPairs(v);
};

export const DESKTOP_REM = 72;
export const TABLET_REM = 50;
export type ViewportKind = "desktop" | "tablet" | "mobile";

export function viewportKind(innerWidth: number, remPx = 16): ViewportKind {
  if (innerWidth >= DESKTOP_REM * remPx) return "desktop";
  if (innerWidth >= TABLET_REM * remPx) return "tablet";
  return "mobile";
}

export function widthControlVisible(layout: LayoutMode, kind: ViewportKind): boolean {
  if (layout === "all" || kind === "mobile") return false;
  return kind === "desktop" || layout === "clean";
}

export function computeColumns(
  layout: LayoutMode,
  width: WidthMode,
  kind: ViewportKind
): { columns: string; ghost: string } {
  const reclaim = width !== "default" && widthControlVisible(layout, kind);

  if (kind === "mobile") return { columns: "", ghost: "" };

  if (kind === "desktop") {
    if (layout === "all") return { columns: "left right", ghost: "" };
    if (layout === "no-toc")
      return reclaim ? { columns: "left", ghost: "" } : { columns: "left", ghost: "right" };
    if (layout === "no-nav")
      return reclaim ? { columns: "right", ghost: "" } : { columns: "right", ghost: "left" };
    return reclaim ? { columns: "", ghost: "" } : { columns: "", ghost: "left right" };
  }

  if (layout === "no-nav") return { columns: "right", ghost: "" };
  if (layout === "clean")
    return reclaim ? { columns: "", ghost: "" } : { columns: "", ghost: "left" };
  return { columns: "left", ghost: "" };
}

export function computeWidths(
  layout: LayoutMode,
  width: WidthMode,
  kind: ViewportKind,
  viewportPx: number,
  remPx = 16
): { wide: number; full: number } {
  const sidebar = 20 * remPx;
  const toc = (kind === "tablet" ? 15 : 17.5) * remPx;
  const gap = 2 * remPx;
  const { columns } = computeColumns(layout, width, kind);

  const leftPad = columns.includes("left") ? sidebar : 0;
  const tocW = columns.includes("right") ? toc : 0;
  const native = Math.min(viewportPx - sidebar - (kind === "tablet" ? 0 : toc) - gap, 73.5 * remPx);
  const full = Math.max(native, viewportPx - leftPad - tocW);
  return { wide: Math.round(native + (full - native) / 2), full: Math.round(full) };
}

export function viewportWidth(innerWidth: number): number {
  const client = document.documentElement.clientWidth;
  if (client) return client;
  return Math.max(320, innerWidth - Math.max(0, window.innerWidth - client));
}

function setAttr(doc: Document, name: string, value: string): void {
  if (value) doc.documentElement.setAttribute(name, value);
  else doc.documentElement.removeAttribute(name);
}

export function applyCodeThemeOnly(doc: Document): FolioCodeThemeId {
  const codeTheme = readCodeTheme();
  setAttr(doc, "data-folio-code-theme", codeTheme === DEFAULT_CODE_THEME ? "" : codeTheme);
  return codeTheme;
}

export function applyThemeOnly(doc: Document): ResolvedTheme {
  const root = doc.documentElement;
  const resolved = readTheme();
  const mode = themeMode(resolved);
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-mode", mode);
  root.dataset.theme = resolved;
  root.dataset.mode = mode;
  applyCodeThemeOnly(doc);
  doc.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[resolved]);
  return resolved;
}

export function applyAll(
  doc: Document,
  innerWidth: number,
  remPx = 16,
  applyAnswersClass = true,
  fontDefaults: { cjk?: string; latin?: string } = {}
): void {
  const root = doc.documentElement;
  applyThemeOnly(doc);

  const layout = readLayout();
  const header = readHeader();
  const width = readWidth();
  const kind = viewportKind(innerWidth, remPx);
  const usableWidth = widthControlVisible(layout, kind) ? width : "default";

  setAttr(doc, "data-folio-layout", layout === "all" ? "" : layout);
  setAttr(doc, "data-folio-header", header === "show-all" ? "" : header);
  const tableMode = readTableMode();
  setAttr(doc, "data-folio-table", tableMode === DEFAULT_TABLE_MODE ? "" : tableMode);
  setAttr(doc, "data-folio-width", usableWidth === "default" ? "" : usableWidth);

  const { columns, ghost } = computeColumns(layout, usableWidth, kind);
  setAttr(doc, "data-folio-columns", columns);
  setAttr(doc, "data-folio-ghost", ghost);
  setAttr(
    doc,
    "data-folio-drawer",
    doc.documentElement.hasAttribute("data-has-sidebar") &&
      kind !== "mobile" &&
      !columns.includes("left")
      ? "yes"
      : ""
  );
  setAttr(doc, "data-folio-width-control", widthControlVisible(layout, kind) ? "show" : "");

  const { wide, full } = computeWidths(layout, usableWidth, kind, viewportWidth(innerWidth), remPx);
  root.style.setProperty("--folio-w-wide", `${wide}px`);
  root.style.setProperty("--folio-w-full", `${full}px`);

  root.style.setProperty("--folio-doc-font-size", FONT_PRESETS[readFontIdx()]);
  root.style.setProperty("--folio-doc-block-gap", GAP_PRESETS[readGapIdx()]);

  const cjkFallback =
    fontDefaults.cjk || root.getAttribute("data-folio-default-cjk") || DEFAULT_FONT_CJK;
  const latinFallback =
    fontDefaults.latin || root.getAttribute("data-folio-default-latin") || DEFAULT_FONT_LATIN;
  setAttr(doc, "data-folio-font-cjk", readFontCjk(cjkFallback));
  setAttr(doc, "data-folio-font-latin", readFontLatin(latinFallback));

  if (applyAnswersClass) {
    const mode = readAnswers();
    root.classList.toggle("answers-hidden", mode === "hidden" || mode === "end");
  }
}

export function applyViewport(doc: Document, innerWidth: number, remPx = 16): void {
  const layout = readLayout();
  const width = readWidth();
  const kind = viewportKind(innerWidth, remPx);
  const usableWidth = widthControlVisible(layout, kind) ? width : "default";
  setAttr(doc, "data-folio-width", usableWidth === "default" ? "" : usableWidth);
  const { columns, ghost } = computeColumns(layout, usableWidth, kind);
  setAttr(doc, "data-folio-columns", columns);
  setAttr(doc, "data-folio-ghost", ghost);
  setAttr(
    doc,
    "data-folio-drawer",
    doc.documentElement.hasAttribute("data-has-sidebar") &&
      kind !== "mobile" &&
      !columns.includes("left")
      ? "yes"
      : ""
  );
  setAttr(doc, "data-folio-width-control", widthControlVisible(layout, kind) ? "show" : "");
  const { wide, full } = computeWidths(layout, usableWidth, kind, viewportWidth(innerWidth), remPx);
  doc.documentElement.style.setProperty("--folio-w-wide", `${wide}px`);
  doc.documentElement.style.setProperty("--folio-w-full", `${full}px`);
}

const KEY_BY_KIND: Record<Exclude<PrefKind, "font" | "gap" | "reset">, string> = {
  theme: THEME_KEY,
  codeTheme: CODE_THEME_KEY,
  layout: LAYOUT_KEY,
  header: HEADER_KEY,
  table: TABLE_MODE_KEY,
  width: WIDTH_KEY,
  fontCjk: FONT_CJK_KEY,
  fontLatin: FONT_LATIN_KEY,
  answers: ANSWERS_DEFAULT_KEY,
  printAutoMcq: PRINT_AUTO_MCQ_KEY,
  printPairs: PRINT_TABLE_PAIRS_KEY,
};

export function setPref(kind: PrefKind, value: string, innerWidth = window.innerWidth): void {
  if (kind === "reset") {
    resetAll(innerWidth);
    return;
  }
  if (kind === "font")
    put(FONT_IDX_KEY, String(clamp(Number(value), FONT_PRESETS.length, DEFAULT_FONT_IDX)));
  else if (kind === "gap")
    put(GAP_IDX_KEY, String(clamp(Number(value), GAP_PRESETS.length, DEFAULT_GAP_IDX)));
  else if (kind === "printAutoMcq")
    put(PRINT_AUTO_MCQ_KEY, value === "1" || value === "true" ? "1" : "0");
  else if (kind === "printPairs") put(PRINT_TABLE_PAIRS_KEY, String(clampPairs(value)));
  else put(KEY_BY_KIND[kind], value);

  applyAll(document, innerWidth, 16, kind === "answers");
  document.dispatchEvent(
    new CustomEvent<PrefsChangeDetail>(PREFS_EVENT, { detail: { kind, value } })
  );
}

export function resetAll(innerWidth = window.innerWidth): void {
  for (const key of [
    CODE_THEME_KEY,
    LAYOUT_KEY,
    HEADER_KEY,
    TABLE_MODE_KEY,
    WIDTH_KEY,
    FONT_IDX_KEY,
    GAP_IDX_KEY,
    FONT_CJK_KEY,
    FONT_LATIN_KEY,
    ANSWERS_DEFAULT_KEY,
    PRINT_AUTO_MCQ_KEY,
    PRINT_TABLE_PAIRS_KEY,
  ]) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage errors.
    }
  }
  applyAll(document, innerWidth);
  document.dispatchEvent(
    new CustomEvent<PrefsChangeDetail>(PREFS_EVENT, { detail: { kind: "reset", value: "all" } })
  );
  document.dispatchEvent(
    new CustomEvent<PrefsChangeDetail>(PREFS_EVENT, {
      detail: { kind: "answers", value: readAnswers() },
    })
  );
}
