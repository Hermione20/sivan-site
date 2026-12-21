import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

/**
 * Zero-dependency MDX-to-Markdown degradation module for Starlight Folio
 * (synced from BrushUp `4958f3b` and extended for all Folio Kit components + bilingual output).
 *
 * Consumers:
 * - `/raw/{docId}.md` (preserves YAML front matter and `<details data-answer>`, `unwrapDetails: false`)
 * - `llms-full.txt` / `llms/{category}.txt` / MCP `bodies.js` (`unwrapDetails: true`, `unwrapFigures: true`)
 *
 * Guarantees:
 * - Single-pass lexical scan skips fenced code blocks, inline code spans, and LaTeX math
 *   (`$...$` / `$$...$$`), never corrupting code examples or math inequalities like `$a < X$`.
 * - Replaces only MDX imports/exports, JSX comments, and JSX component ranges; plain Markdown prose
 *   passes through byte-for-byte untouched.
 */

export interface DegradeMdxOptions {
  /** Expand `<details>` and `<AccordionItem>` into flat Markdown (true for llms/MCP, false for /raw). */
  unwrapDetails?: boolean;
  /** Extract `<figure><figcaption>` captions and drop raw figure markup (true for llms/MCP). */
  unwrapFigures?: boolean;
  /** Absolute site origin used to resolve relative links (e.g. `https://folio.hxcn.dev`). */
  siteUrl?: string;
  /** Document language (`en`, `zh`, `zh-CN`, ...) for fallback labels. */
  lang?: string;
  /** Project root directory used to resolve `<MindMap src="..." />` JSON files. */
  rootDir?: string;
  /** Directory containing MindMap JSON sources (relative to `rootDir`, default `src/content/mindmaps`). */
  mindmapDataDir?: string;
}

interface DegradeContext {
  unwrapDetails: boolean;
  unwrapFigures: boolean;
  siteUrl: string;
  isZh: boolean;
  rootDir: string;
  mindmapDataDir: string;
}

type JsxProps = Record<string, unknown>;

interface ParsedOpeningTag {
  tagName: string;
  props: JsxProps;
  selfClosing: boolean;
  end: number;
}

interface ParsedChildElement {
  tagName: string;
  props: JsxProps;
  body: string;
}

const DEFAULT_SITE_URL = "https://example.com";

const CALLOUT_TYPE_MAP: Record<
  string,
  { directive: string; defaultTitleZh: string; defaultTitleEn: string }
> = {
  note: { directive: "note", defaultTitleZh: "", defaultTitleEn: "" },
  info: { directive: "note", defaultTitleZh: "说明", defaultTitleEn: "Info" },
  tip: { directive: "tip", defaultTitleZh: "", defaultTitleEn: "" },
  caution: { directive: "caution", defaultTitleZh: "", defaultTitleEn: "" },
  warning: { directive: "caution", defaultTitleZh: "易错", defaultTitleEn: "Warning" },
  danger: { directive: "danger", defaultTitleZh: "", defaultTitleEn: "" },
  memory: { directive: "note", defaultTitleZh: "记忆助背", defaultTitleEn: "Memory aid" },
  accent: { directive: "note", defaultTitleZh: "重点", defaultTitleEn: "Highlight" },
};

const KBD_TOKEN_ALIASES: Record<string, string> = {
  cmd: "Cmd",
  command: "Cmd",
  ctrl: "Ctrl",
  control: "Ctrl",
  alt: "Alt",
  option: "Alt",
  opt: "Alt",
  shift: "Shift",
  enter: "Enter",
  return: "Enter",
  esc: "Esc",
  escape: "Esc",
  space: "Space",
  tab: "Tab",
  backspace: "Backspace",
  del: "Delete",
  delete: "Delete",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
};

const BLOCK_COMPONENT_TAGS = new Set([
  "Aside",
  "Callout",
  "LinkCard",
  "Card",
  "CardGrid",
  "Tabs",
  "RichTable",
  "CodeBlock",
  "Steps",
  "Accordion",
  "Columns",
  "BilibiliCard",
  "BilibiliVideo",
  "GitHubCard",
  "YouTubeVideo",
  "MindMap",
  "Timeline",
  "PropsTable",
  "FileTree",
  "Preview",
  "EncryptedContent",
  "ReaderTip",
  "McpExample",
]);

/* -------------------------------- Base Helpers -------------------------------- */

function dedentBlock(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  while (lines.length && lines[0].trim() === "") lines.shift();
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
  let minIndent = Infinity;
  for (const line of lines) {
    if (line.trim() === "") continue;
    const m = /^[ \t]*/.exec(line);
    if (m && m[0].length < minIndent) minIndent = m[0].length;
  }
  if (!Number.isFinite(minIndent) || minIndent === 0) {
    return lines.join("\n");
  }
  const firstNonEmpty = lines.find(line => line.trim() !== "") ?? "";
  const prefix = firstNonEmpty.slice(0, minIndent);
  return lines
    .map(line => {
      if (line.trim() === "") return "";
      if (line.startsWith(prefix)) return line.slice(prefix.length);
      return line.replace(/^[ \t]+/, s => s.slice(Math.min(s.length, minIndent)));
    })
    .join("\n");
}

function collapseBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

function stripTags(html: unknown): string {
  return String(html ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function evalJsExpr(expr: unknown): unknown {
  const trimmed = String(expr ?? "").trim();
  if (!trimmed) return undefined;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  try {
    return vm.runInNewContext(`(${trimmed})`, { String }, { timeout: 50 });
  } catch {
    return trimmed;
  }
}

function strProp(props: JsxProps, key: string, fallback = ""): string {
  const val = props[key];
  if (val === undefined || val === null) return fallback;
  return String(val);
}

function skipQuotedString(src: string, startIdx: number): number {
  const quote = src[startIdx];
  let i = startIdx + 1;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === quote) return i + 1;
    i += 1;
  }
  return src.length;
}

function skipTemplateLiteral(src: string, startIdx: number): number {
  let i = startIdx + 1;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === "$" && src[i + 1] === "{") {
      i = skipBalancedBraces(src, i + 1);
      continue;
    }
    if (src[i] === "`") return i + 1;
    i += 1;
  }
  return src.length;
}

function skipBalancedBraces(src: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      i = skipQuotedString(src, i);
      continue;
    }
    if (ch === "`") {
      i = skipTemplateLiteral(src, i);
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i + 2);
      i = nl === -1 ? n : nl + 1;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return n;
}

/* ------------------------------ JSX Tag Parser ------------------------------ */

function unescapeAttrString(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseOpeningTag(src: string, start: number): ParsedOpeningTag | null {
  if (src[start] !== "<") return null;
  const head = /^<([A-Za-z][A-Za-z0-9._-]*)(?=[\s/>])/.exec(src.slice(start, start + 120));
  if (!head) return null;
  const tagName = head[1];
  let i = start + head[0].length;
  const props: JsxProps = {};
  const n = src.length;

  while (i < n) {
    while (i < n && /\s/.test(src[i])) i += 1;
    if (i >= n) return null;
    if (src[i] === "/" && src[i + 1] === ">") {
      return { tagName, props, selfClosing: true, end: i + 2 };
    }
    if (src[i] === ">") {
      return { tagName, props, selfClosing: false, end: i + 1 };
    }
    if (src[i] === "{") {
      i = skipBalancedBraces(src, i);
      continue;
    }
    const attrMatch = /^([A-Za-z_:][A-Za-z0-9_.:-]*)/.exec(src.slice(i, i + 100));
    if (!attrMatch) return null;
    const attrName = attrMatch[1];
    i += attrMatch[0].length;
    while (i < n && /[ \t\r\n]/.test(src[i])) i += 1;
    if (src[i] !== "=") {
      props[attrName] = true;
      continue;
    }
    i += 1;
    while (i < n && /[ \t\r\n]/.test(src[i])) i += 1;
    if (src[i] === '"' || src[i] === "'") {
      const end = skipQuotedString(src, i);
      props[attrName] = unescapeAttrString(src.slice(i + 1, end - 1));
      i = end;
    } else if (src[i] === "{") {
      const end = skipBalancedBraces(src, i);
      props[attrName] = evalJsExpr(src.slice(i + 1, end - 1));
      i = end;
    } else {
      const bare = /^[^\s/>]+/.exec(src.slice(i, i + 100));
      if (!bare) return null;
      props[attrName] = bare[0];
      i += bare[0].length;
    }
  }
  return null;
}

function findClosingTag(
  src: string,
  contentStart: number,
  tagName: string
): { contentEnd: number; tagEnd: number } | null {
  let depth = 1;
  let i = contentStart;
  const n = src.length;
  const closePrefix = `</${tagName}`;

  while (i < n) {
    if (i === 0 || src[i - 1] === "\n") {
      const fence = matchFenceStart(src, i);
      if (fence) {
        i = fence.end;
        continue;
      }
    }
    if (src[i] === "`") {
      const span = matchInlineCode(src, i);
      if (span) {
        i = span.end;
        continue;
      }
    }
    if (src[i] === "$") {
      const math = matchMathSpan(src, i);
      if (math) {
        i = math.end;
        continue;
      }
    }
    if (src.startsWith("{/*", i)) {
      const endComment = src.indexOf("*/}", i + 3);
      i = endComment === -1 ? n : endComment + 3;
      continue;
    }
    if (src.startsWith(closePrefix, i)) {
      const after = src[i + closePrefix.length];
      if (after === ">" || /\s/.test(after ?? "")) {
        const gt = src.indexOf(">", i + closePrefix.length);
        if (gt !== -1) {
          depth -= 1;
          if (depth === 0) {
            return { contentEnd: i, tagEnd: gt + 1 };
          }
          i = gt + 1;
          continue;
        }
      }
    }
    if (src[i] === "<" && /[A-Za-z]/.test(src[i + 1] ?? "")) {
      const parsed = parseOpeningTag(src, i);
      if (parsed) {
        if (parsed.tagName === tagName && !parsed.selfClosing) {
          depth += 1;
        }
        i = parsed.end;
        continue;
      }
    }
    i += 1;
  }
  return null;
}

function parseChildElements(inner: string, targetTagNames: string[]): ParsedChildElement[] {
  const set = new Set(targetTagNames);
  const items: ParsedChildElement[] = [];
  let i = 0;
  while (i < inner.length) {
    if (inner[i] === "<") {
      const open = parseOpeningTag(inner, i);
      if (open && set.has(open.tagName)) {
        if (open.selfClosing) {
          items.push({ tagName: open.tagName, props: open.props, body: "" });
          i = open.end;
          continue;
        }
        const close = findClosingTag(inner, open.end, open.tagName);
        if (close) {
          items.push({
            tagName: open.tagName,
            props: open.props,
            body: inner.slice(open.end, close.contentEnd),
          });
          i = close.tagEnd;
          continue;
        }
      }
    }
    i += 1;
  }
  return items;
}

/* --------------------- Code / Math / Module Recognition --------------------- */

function matchFenceStart(src: string, lineStart: number): { end: number } | null {
  const nl = src.indexOf("\n", lineStart);
  const line = nl === -1 ? src.slice(lineStart) : src.slice(lineStart, nl);
  const m = /^[ \t]*(`{3,}|~{3,})/.exec(line);
  if (!m) return null;
  const marker = m[1];
  const fenceChar = marker[0];
  const minLen = marker.length;
  if (fenceChar === "`" && line.slice(m[0].length).includes("`")) {
    return null;
  }
  const closeRe = new RegExp(`^[ \\t]*${fenceChar}{${minLen},}[ \\t]*$`);
  let pos = nl === -1 ? src.length : nl + 1;
  while (pos < src.length) {
    const nextNl = src.indexOf("\n", pos);
    const cur = nextNl === -1 ? src.slice(pos) : src.slice(pos, nextNl);
    const end = nextNl === -1 ? src.length : nextNl + 1;
    if (closeRe.test(cur)) {
      return { end };
    }
    pos = end;
  }
  return { end: src.length };
}

function matchInlineCode(src: string, start: number): { end: number } | null {
  if (src[start] !== "`") return null;
  let ticks = 0;
  while (src[start + ticks] === "`") ticks += 1;
  let i = start + ticks;
  while (i < src.length) {
    if (src[i] === "\n" && src[i + 1] === "\n") return null;
    if (src[i] === "`") {
      let run = 0;
      while (src[i + run] === "`") run += 1;
      if (run === ticks) {
        return { end: i + run };
      }
      i += run;
      continue;
    }
    i += 1;
  }
  return null;
}

function matchMathSpan(src: string, start: number): { end: number } | null {
  if (src[start] !== "$") return null;
  if (start > 0 && src[start - 1] === "\\") return null;
  if (src[start + 1] === "$") {
    let i = start + 2;
    while (i < src.length - 1) {
      if (src[i] === "\\") {
        i += 2;
        continue;
      }
      if (src[i] === "$" && src[i + 1] === "$") {
        return { end: i + 2 };
      }
      i += 1;
    }
    return null;
  }
  const next = src[start + 1];
  if (!next || next === "\n" || /[ \t]/.test(next)) return null;
  let i = start + 1;
  while (i < src.length && src[i] !== "\n") {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === "$" && src[i + 1] !== "$") {
      if (i > start + 1 && !/[ \t]/.test(src[i - 1])) {
        return { end: i + 1 };
      }
      return null;
    }
    i += 1;
  }
  return null;
}

function matchMdxModuleLine(src: string, lineStart: number): { end: number } | null {
  const head = src.slice(lineStart, lineStart + 64);
  if (!/^(?:import|export\s+(?:const|let|var|function|default))\b/.test(head)) {
    return null;
  }
  if (/^import\s+['"]/.test(head)) {
    const nl = src.indexOf("\n", lineStart);
    return { end: nl === -1 ? src.length : nl + 1 };
  }
  if (/^import\s+(?:type\s+)?[\w*{]/.test(head)) {
    const rest = src.slice(lineStart, lineStart + 4096);
    const m = /^import\s+(?:type\s+)?[\s\S]*?\sfrom\s+(['"])[^'"]+\1\s*;?[ \t]*(?:\r?\n|$)/.exec(
      rest
    );
    if (m) return { end: lineStart + m[0].length };
  }
  if (/^export\s+(?:const|let|var|function|default)\b/.test(head)) {
    const nl = src.indexOf("\n", lineStart);
    return { end: nl === -1 ? src.length : nl + 1 };
  }
  return null;
}

/* -------------------------- Component Degraders --------------------------- */

function formatCodeFence(code: unknown, lang = "", title = ""): string {
  const raw = String(code ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\n+$/, "");
  const longestRun = Math.max(2, ...[...raw.matchAll(/`{3,}/g)].map(m => m[0].length));
  const fence = "`".repeat(longestRun + 1);
  const safeLang = String(lang ?? "").trim();
  const header = title ? `**${title}**\n\n` : "";
  return `${header}${fence}${safeLang}\n${raw}\n${fence}`;
}

function degradeCallout(props: JsxProps, body: string, ctx: DegradeContext): string {
  const rawType = strProp(props, "type", "note").toLowerCase();
  const mapped = CALLOUT_TYPE_MAP[rawType] ?? CALLOUT_TYPE_MAP.note;
  let title = strProp(props, "title").trim();
  if (!title) {
    title = ctx.isZh ? mapped.defaultTitleZh : mapped.defaultTitleEn;
  }

  let content = dedentBlock(body);
  content = content.replace(/<Fragment\s+slot=["']title["']>([\s\S]*?)<\/Fragment>/g, (_, t) => {
    if (!title) title = stripTags(t).trim();
    return "";
  });
  const inner = degradeSegment(content, ctx).trim();
  const head = title ? `:::${mapped.directive}[${title}]` : `:::${mapped.directive}`;
  return inner ? `${head}\n${inner}\n:::` : `${head}\n:::`;
}

function degradeLinkCard(props: JsxProps): string {
  const title = stripTags(strProp(props, "title")).trim() || strProp(props, "href");
  const href = strProp(props, "href", "#").trim();
  const desc = stripTags(strProp(props, "description")).trim();
  return desc ? `- [${title}](${href}) — ${desc}` : `- [${title}](${href})`;
}

function degradeCard(props: JsxProps, body: string, ctx: DegradeContext): string {
  const title = stripTags(strProp(props, "title")).trim();
  const subtitle = stripTags(strProp(props, "subtitle")).trim();
  const href = strProp(props, "href").trim();
  const inner = degradeSegment(dedentBlock(body), ctx).trim();

  if (href && !inner) {
    return subtitle
      ? `- [${title || href}](${href}) — ${subtitle}`
      : `- [${title || href}](${href})`;
  }
  const parts: string[] = [];
  if (title) {
    parts.push(href ? `#### [${title}](${href})` : `#### ${title}`);
  }
  if (subtitle) parts.push(`*${subtitle}*`);
  if (inner) parts.push(inner);
  return parts.join("\n\n");
}

function degradeTabs(body: string, ctx: DegradeContext): string {
  const tabs = parseChildElements(body, ["TabItem"]);
  if (!tabs.length) return degradeSegment(dedentBlock(body), ctx).trim();
  const fallbackLabel = ctx.isZh ? "标签" : "Tab";
  return tabs
    .map(tab => {
      const label = strProp(tab.props, "label", fallbackLabel).trim();
      const inner = degradeSegment(dedentBlock(tab.body), ctx).trim();
      return inner ? `#### ${label}\n\n${inner}` : `#### ${label}`;
    })
    .join("\n\n");
}

function degradeAccordion(body: string, ctx: DegradeContext): string {
  const items = parseChildElements(body, ["AccordionItem"]);
  if (!items.length) return degradeSegment(dedentBlock(body), ctx).trim();
  const fallbackSummary = ctx.isZh ? "展开详情" : "Details";
  return items
    .map(item => {
      let title = strProp(item.props, "title").trim();
      let rawBody = dedentBlock(item.body);
      rawBody = rawBody.replace(
        /<Fragment\s+slot=["']title["']>([\s\S]*?)<\/Fragment>/g,
        (_, t) => {
          if (!title) title = stripTags(t).trim();
          return "";
        }
      );
      const inner = degradeSegment(rawBody, ctx).trim();
      if (ctx.unwrapDetails) {
        return [title ? `**${title}**` : "", inner].filter(Boolean).join("\n\n");
      }
      const openAttr = item.props.open ? " open" : "";
      return `<details${openAttr}>\n<summary>${title || fallbackSummary}</summary>\n\n${inner}\n\n</details>`;
    })
    .join("\n\n");
}

function escapePipeCell(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "`") {
      const span = matchInlineCode(text, i);
      if (span) {
        out += text.slice(i, span.end);
        i = span.end;
        continue;
      }
    }
    if (text[i] === "$") {
      const math = matchMathSpan(text, i);
      if (math) {
        out += text.slice(i, math.end);
        i = math.end;
        continue;
      }
    }
    if (text[i] === "|" && (i === 0 || text[i - 1] !== "\\")) {
      out += "\\|";
    } else {
      out += text[i];
    }
    i += 1;
  }
  return out;
}

function inlineMarkdownToHtml(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>");
}

type DegradedCell =
  | { isCode: true; lang: string; codeTitle: string; rawCode: string }
  | { isCode: false; text: string };

interface NormalizedTableRow {
  props: JsxProps;
  cells: Array<{ props: JsxProps; degraded: DegradedCell }>;
}

function unwrapJsxCodeBody(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const inner = trimmed.slice(1, -1).trim();
    const evaluated = evalJsExpr(inner);
    if (typeof evaluated === "string") return evaluated;
  }
  return raw;
}

function degradeRichTableCellContent(cell: ParsedChildElement, ctx: DegradeContext): DegradedCell {
  const codeProp = cell.props.code;
  const codeTextProp = cell.props.codeText;
  const codeTitle = strProp(cell.props, "codeTitle").trim();
  if (codeProp !== undefined && codeProp !== false) {
    const lang = typeof codeProp === "string" ? codeProp : "";
    const rawCode =
      codeTextProp !== undefined
        ? String(codeTextProp)
        : unwrapJsxCodeBody(stripTags(dedentBlock(cell.body)));
    return { isCode: true, lang, codeTitle, rawCode };
  }
  const inner = degradeSegment(dedentBlock(cell.body), ctx).trim();
  return { isCode: false, text: inner };
}

function normalizeRichTableRows(
  props: JsxProps,
  body: string,
  ctx: DegradeContext
): NormalizedTableRow[] {
  if (Array.isArray(props.rows)) {
    return props.rows.map(r => {
      const rowObj: JsxProps =
        typeof r === "object" && r !== null ? (r as JsxProps) : { cells: [] };
      const rawCells = Array.isArray(rowObj.cells) ? rowObj.cells : [];
      const cells = rawCells.map(c => {
        if (typeof c === "string") {
          return {
            props: {} as JsxProps,
            degraded: { isCode: false as const, text: degradeSegment(c, ctx).trim() },
          };
        }
        const cObj: JsxProps = typeof c === "object" && c !== null ? (c as JsxProps) : {};
        const degraded: DegradedCell =
          cObj.code !== undefined && cObj.code !== false
            ? {
                isCode: true,
                lang: typeof cObj.code === "string" ? cObj.code : "",
                codeTitle: strProp(cObj, "codeTitle"),
                rawCode: String(cObj.content ?? ""),
              }
            : {
                isCode: false,
                text: degradeSegment(String(cObj.content ?? ""), ctx).trim(),
              };
        return { props: { ...cObj }, degraded };
      });
      return { props: rowObj, cells };
    });
  }

  const rowEls = parseChildElements(body, ["Row"]);
  return rowEls.map(r => {
    const cellEls = parseChildElements(r.body, ["Cell"]);
    return {
      props: r.props,
      cells: cellEls.map(c => ({
        props: c.props,
        degraded: degradeRichTableCellContent(c, ctx),
      })),
    };
  });
}

function gfmAlignMarker(align: unknown): string {
  const a = String(align ?? "").toLowerCase();
  if (a === "center") return ":---:";
  if (a === "right") return "---:";
  if (a === "left") return ":---";
  return "---";
}

function degradeRichTable(props: JsxProps, body: string, ctx: DegradeContext): string {
  const rows = normalizeRichTableRows(props, body, ctx);
  if (!rows.length) return "";
  const caption = stripTags(strProp(props, "caption")).trim();
  const captionLine = caption ? `**${caption}**\n\n` : "";

  const hasSpan = rows.some(r =>
    r.cells.some(c => Number(c.props.colspan) > 1 || Number(c.props.rowspan) > 1)
  );
  const hasBlockCell = rows.some(r =>
    r.cells.some(c => {
      if (c.degraded.isCode) return true;
      return /\n{2,}|```|^(?:#{1,6}\s|[-*+]\s|\d+\.\s)|<table\b/m.test(c.degraded.text);
    })
  );

  if (!hasSpan && !hasBlockCell) {
    const colCount = Math.max(...rows.map(r => r.cells.length));
    if (colCount === 0) return "";
    const aligns = Array.from({ length: colCount }, (_, colIdx) => {
      const headerCell = rows[0]?.cells[colIdx];
      return gfmAlignMarker(headerCell?.props.align ?? rows[0]?.props.align ?? props.align);
    });
    const toPipeRow = (row: NormalizedTableRow) => {
      const cells = Array.from({ length: colCount }, (_, i) => {
        const entry = row.cells[i]?.degraded;
        const raw = entry && !entry.isCode ? entry.text : "";
        const singleLine = raw
          .replace(/\s*\n+\s*/g, "<br>")
          .replace(/<br\s*\/?>/gi, "<br>")
          .trim();
        return escapePipeCell(singleLine);
      });
      return `| ${cells.join(" | ")} |`;
    };
    const out = [toPipeRow(rows[0]), `| ${aligns.join(" | ")} |`];
    for (let i = 1; i < rows.length; i += 1) {
      out.push(toPipeRow(rows[i]));
    }
    return `${captionLine}${out.join("\n")}`;
  }

  const isHeaderRow = (row: NormalizedTableRow) =>
    Boolean(row.props.header) ||
    (row.cells.length > 0 && row.cells.every(c => Boolean(c.props.header)));

  let headEnd = 0;
  while (headEnd < rows.length && isHeaderRow(rows[headEnd])) headEnd += 1;

  const renderHtmlRow = (row: NormalizedTableRow, forceTh: boolean) => {
    const tds = row.cells.map(c => {
      const tag = forceTh || c.props.header ? "th" : "td";
      const attrs: string[] = [];
      const cs = Number(c.props.colspan);
      const rs = Number(c.props.rowspan);
      if (Number.isInteger(cs) && cs > 1) attrs.push(`colspan="${cs}"`);
      if (Number.isInteger(rs) && rs > 1) attrs.push(`rowspan="${rs}"`);
      const align = c.props.align ?? row.props.align;
      if (typeof align === "string" && align) attrs.push(`align="${align}"`);

      let innerHtml: string;
      if (c.degraded.isCode) {
        const cls = c.degraded.lang ? ` class="language-${c.degraded.lang}"` : "";
        const escaped = c.degraded.rawCode
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        const head = c.degraded.codeTitle
          ? `<div><strong>${c.degraded.codeTitle}</strong></div>`
          : "";
        innerHtml = `${head}<pre><code${cls}>${escaped}</code></pre>`;
      } else {
        innerHtml = inlineMarkdownToHtml(
          c.degraded.text.replace(/<br\s*\/?>/gi, "<br>").replace(/\n+/g, "<br>")
        );
      }
      const attrText = attrs.length ? ` ${attrs.join(" ")}` : "";
      return `      <${tag}${attrText}>${innerHtml}</${tag}>`;
    });
    return `    <tr>\n${tds.join("\n")}\n    </tr>`;
  };

  const sections: string[] = [];
  if (headEnd > 0) {
    sections.push(
      `  <thead>\n${rows
        .slice(0, headEnd)
        .map(r => renderHtmlRow(r, true))
        .join("\n")}\n  </thead>`
    );
  }
  const bodyRows = rows.slice(headEnd);
  if (bodyRows.length) {
    sections.push(
      `  <tbody>\n${bodyRows.map(r => renderHtmlRow(r, false)).join("\n")}\n  </tbody>`
    );
  }
  return `${captionLine}<table>\n${sections.join("\n")}\n</table>`;
}

function degradeCodeBlock(props: JsxProps, body: string, ctx: DegradeContext): string {
  const tabs = Array.isArray(props.tabs) ? props.tabs : null;
  if (tabs && tabs.length) {
    return tabs
      .map(rawTab => {
        const tb =
          typeof rawTab === "object" && rawTab !== null ? (rawTab as Record<string, unknown>) : {};
        return formatCodeFence(
          tb.code ?? "",
          typeof tb.lang === "string" ? tb.lang : strProp(props, "lang"),
          typeof tb.label === "string" ? tb.label : ""
        );
      })
      .join("\n\n");
  }
  const lang = strProp(props, "lang");
  const filename = strProp(props, "filename").trim();
  const code =
    props.code !== undefined ? String(props.code) : degradeSegment(dedentBlock(body), ctx);
  return formatCodeFence(code, lang, filename);
}

function degradeKbd(props: JsxProps): string {
  const keys = props.keys;
  const sep = strProp(props, "separator", "+");
  const rawList = Array.isArray(keys)
    ? keys.map(k => String(k).trim()).filter(Boolean)
    : String(keys ?? "")
        .split("+")
        .map(k => k.trim())
        .filter(Boolean);
  if (!rawList.length) return "";
  return rawList
    .map(token => {
      const label = KBD_TOKEN_ALIASES[token.toLowerCase()] ?? token;
      return `<kbd>${label}</kbd>`;
    })
    .join(sep);
}

function parseBilibiliUrl(rawInput: unknown, partProp: unknown): { id: string; url: string } {
  let raw = String(rawInput ?? "").trim();
  let part = Number.isInteger(Number(partProp)) && Number(partProp) >= 1 ? Number(partProp) : 0;
  const partMatch = /^([^?#]+)\?p=([1-9]\d*)$/i.exec(raw);
  if (partMatch) {
    raw = partMatch[1];
    if (!part) part = Number.parseInt(partMatch[2], 10);
  }
  let url: string;
  if (/^BV[1-9A-HJ-NP-Za-km-z]{10}$/i.test(raw)) {
    url = `https://www.bilibili.com/video/${raw}`;
  } else if (/^(?:av|AV)?(\d+)$/.test(raw)) {
    const m = /^(?:av|AV)?(\d+)$/.exec(raw);
    url = `https://www.bilibili.com/video/av${m?.[1] ?? raw}`;
  } else if (/^(?:ep|ss)\d+$/i.test(raw)) {
    url = `https://www.bilibili.com/bangumi/play/${raw}`;
  } else if (/^cheese/i.test(raw)) {
    url = `https://www.bilibili.com/cheese/play/${raw.replace(/^cheese:?/i, "")}`;
  } else {
    url = `https://www.bilibili.com/video/${raw}`;
  }
  return { id: raw, url: part > 1 ? `${url}?p=${part}` : url };
}

function renderMindMapNodesOutline(node: unknown, depth = 0): string[] {
  if (!node || typeof node !== "object") return [];
  const obj = node as { topic?: unknown; children?: unknown[] };
  const indent = "  ".repeat(depth);
  const topic = stripTags(obj.topic ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const lines = topic ? [`${indent}- ${topic}`] : [];
  if (Array.isArray(obj.children)) {
    for (const child of obj.children) {
      lines.push(...renderMindMapNodesOutline(child, depth + 1));
    }
  }
  return lines;
}

function degradeMindMap(props: JsxProps, ctx: DegradeContext): string {
  if (typeof props.markdown === "string" && props.markdown.trim()) {
    return formatCodeFence(dedentBlock(props.markdown), "mindmap");
  }
  if (props.data && typeof props.data === "object" && "root" in props.data) {
    const lines = renderMindMapNodesOutline((props.data as { root?: unknown }).root);
    if (lines.length) return lines.join("\n");
  }
  const src = strProp(props, "src").trim();
  if (src) {
    const clean = src.replace(/^\/+/, "");
    const withJson = clean.endsWith(".json") ? clean : `${clean}.json`;
    const mindmapBase = path.isAbsolute(ctx.mindmapDataDir)
      ? ctx.mindmapDataDir
      : path.join(ctx.rootDir, ctx.mindmapDataDir);
    const candidates = [
      path.join(mindmapBase, clean),
      path.join(mindmapBase, withJson),
      path.join(ctx.rootDir, "public", clean),
      path.join(ctx.rootDir, "public", withJson),
      path.join(ctx.rootDir, clean),
      path.join(ctx.rootDir, withJson),
    ];
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as { root?: unknown };
          if (parsed?.root) {
            const lines = renderMindMapNodesOutline(parsed.root);
            if (lines.length) return lines.join("\n");
          }
        }
      } catch {
        // Try next candidate
      }
    }
    const label = ctx.isZh ? "查看思维导图" : "View mind map";
    const href = /^https?:\/\//i.test(src)
      ? src
      : `${ctx.siteUrl}${src.startsWith("/") ? src : `/${src}`}`;
    return `- [${label}](${href})`;
  }
  return ctx.isZh ? "[思维导图]" : "[Mind Map]";
}

function degradeTimeline(props: JsxProps): string {
  const items = Array.isArray(props.items) ? props.items : [];
  if (!items.length) return "";
  const label = strProp(props, "label").trim();
  const lines = items.map(raw => {
    const item = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    const year = String(item.year ?? "").trim();
    const title = String(item.title ?? "").trim();
    const desc = String(item.description ?? "").trim();
    const head = [year, title].filter(Boolean).join(" — ");
    return desc ? `- **${head}**: ${desc}` : `- **${head}**`;
  });
  return label ? `**${label}**\n\n${lines.join("\n")}` : lines.join("\n");
}

function degradePropsTable(props: JsxProps, ctx: DegradeContext): string {
  const typeObj = props.type;
  if (!typeObj || typeof typeObj !== "object" || typeObj === null) return "";
  const labels =
    typeof props.labels === "object" && props.labels !== null
      ? (props.labels as Record<string, string>)
      : {};
  const hProp = labels.prop ?? (ctx.isZh ? "参数" : "Prop");
  const hType = labels.type ?? (ctx.isZh ? "类型" : "Type");
  const hReq = labels.required ?? (ctx.isZh ? "必填" : "Required");
  const hDef = labels.default ?? (ctx.isZh ? "默认值" : "Default");
  const hDesc = labels.description ?? (ctx.isZh ? "说明" : "Description");
  const yes = ctx.isZh ? "是" : "Yes";
  const no = ctx.isZh ? "否" : "No";
  const rows = [
    `| ${hProp} | ${hType} | ${hReq} | ${hDef} | ${hDesc} |`,
    "| :--- | :--- | :---: | :--- | :--- |",
  ];
  for (const [key, spec] of Object.entries(typeObj as Record<string, unknown>)) {
    const s = typeof spec === "object" && spec !== null ? (spec as Record<string, unknown>) : {};
    const t = s.type ? `\`${String(s.type).replace(/\|/g, "\\|")}\`` : "—";
    const req = s.required ? yes : no;
    const def = s.default !== undefined ? `\`${String(s.default)}\`` : "—";
    const desc = escapePipeCell(stripTags(s.description ?? "—").replace(/\n+/g, "<br>"));
    rows.push(`| \`${key}\` | ${t} | ${req} | ${def} | ${desc} |`);
  }
  return rows.join("\n");
}

function degradeFileTree(body: string): string {
  const tokens = body.match(/<\/?(?:ul|li)\b[^>]*>|[^<]+/gi) ?? [];
  const stack: string[] = [];
  const treeLines: string[] = [];
  let currentLabel = "";

  const flushLabel = () => {
    const text = stripTags(currentLabel).replace(/\s+/g, " ").trim();
    currentLabel = "";
    if (!text) return;
    const depth = Math.max(0, stack.length - 1);
    const prefix = depth > 0 ? `${"│   ".repeat(depth - 1)}├── ` : "";
    treeLines.push(`${prefix}${text}`);
  };

  for (const tok of tokens) {
    if (/^<ul\b/i.test(tok)) {
      flushLabel();
      stack.push("ul");
    } else if (/^<\/ul>/i.test(tok)) {
      flushLabel();
      stack.pop();
    } else if (/^<li\b/i.test(tok)) {
      currentLabel = "";
    } else if (/^<\/li>/i.test(tok)) {
      flushLabel();
    } else {
      currentLabel += tok;
    }
  }
  flushLabel();
  if (!treeLines.length) return formatCodeFence(stripTags(dedentBlock(body)), "text");
  return formatCodeFence(treeLines.join("\n"), "text");
}

function degradeMcpExample(props: JsxProps, ctx: DegradeContext): string {
  const brand = stripTags(strProp(props, "brand")).trim();
  const label = stripTags(strProp(props, "label")).trim();
  const text = stripTags(strProp(props, "text")).trim();
  const prompts = Array.isArray(props.prompts)
    ? props.prompts.map(p => stripTags(p).trim()).filter(Boolean)
    : [];

  if (prompts.length > 0) {
    const title =
      label ||
      (brand ? (ctx.isZh ? `${brand} MCP 示例提示词` : `${brand} MCP Prompt Examples`) : "");
    const lines = prompts.map(p => `- ${p}`);
    return title ? `**${title}**\n\n${lines.join("\n")}` : lines.join("\n");
  }
  if (!text) return "";
  const heading = label ? `**${label}**\n\n` : "";
  const prefix = ctx.isZh ? "> MCP 示例提示词：" : "> MCP prompt example: ";
  return `${heading}${prefix}${text}`;
}

function degradeComponent(
  tagName: string,
  props: JsxProps,
  rawBody: string,
  ctx: DegradeContext
): string {
  switch (tagName) {
    case "Callout":
    case "Aside":
      return degradeCallout(props, rawBody, ctx);
    case "LinkCard":
      return degradeLinkCard(props);
    case "Card":
      return degradeCard(props, rawBody, ctx);
    case "CardGrid":
      return degradeSegment(dedentBlock(rawBody), ctx).trim();
    case "Tabs":
      return degradeTabs(rawBody, ctx);
    case "TabItem": {
      const label = strProp(props, "label", ctx.isZh ? "标签" : "Tab").trim();
      const inner = degradeSegment(dedentBlock(rawBody), ctx).trim();
      return inner ? `#### ${label}\n\n${inner}` : `#### ${label}`;
    }
    case "RichTable":
      return degradeRichTable(props, rawBody, ctx);
    case "Row":
    case "Cell":
      return degradeSegment(dedentBlock(rawBody), ctx).trim();
    case "CodeBlock":
      return degradeCodeBlock(props, rawBody, ctx);
    case "Badge": {
      const text = stripTags(strProp(props, "text")).trim();
      if (!text) return "";
      return ctx.isZh ? `【${text}】` : `[${text}]`;
    }
    case "Kbd":
      return degradeKbd(props);
    case "Steps":
      return degradeSegment(dedentBlock(rawBody), ctx).trim();
    case "Accordion":
      return degradeAccordion(rawBody, ctx);
    case "AccordionItem": {
      const title = strProp(props, "title", ctx.isZh ? "展开详情" : "Details").trim();
      const inner = degradeSegment(dedentBlock(rawBody), ctx).trim();
      return ctx.unwrapDetails
        ? [title ? `**${title}**` : "", inner].filter(Boolean).join("\n\n")
        : `<details>\n<summary>${title}</summary>\n\n${inner}\n\n</details>`;
    }
    case "Columns": {
      const cols = parseChildElements(rawBody, ["Column"]);
      if (!cols.length) return degradeSegment(dedentBlock(rawBody), ctx).trim();
      return cols
        .map(col => degradeSegment(dedentBlock(col.body), ctx).trim())
        .filter(Boolean)
        .join("\n\n");
    }
    case "Column":
      return degradeSegment(dedentBlock(rawBody), ctx).trim();
    case "BilibiliCard": {
      const targetId = strProp(props, "id") || strProp(props, "bvid");
      const info = parseBilibiliUrl(targetId, props.p);
      return ctx.isZh
        ? `- [B站视频：${info.id}](${info.url})`
        : `- [Bilibili: ${info.id}](${info.url})`;
    }
    case "BilibiliVideo": {
      const bvid = strProp(props, "bvid");
      const title = strProp(props, "title") || bvid;
      const info = parseBilibiliUrl(bvid, props.p);
      return ctx.isZh
        ? `- [B站视频：${title}](${info.url})`
        : `- [Bilibili: ${title}](${info.url})`;
    }
    case "GitHubCard": {
      const owner = strProp(props, "owner");
      const repo = strProp(props, "repo");
      return `- [GitHub: ${owner}/${repo}](https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)})`;
    }
    case "YouTubeVideo": {
      const id = strProp(props, "id");
      const title = strProp(props, "title") || id;
      return `- [YouTube: ${title}](https://www.youtube.com/watch?v=${encodeURIComponent(id)})`;
    }
    case "MindMap":
      return degradeMindMap(props, ctx);
    case "Timeline":
      return degradeTimeline(props);
    case "PropsTable":
      return degradePropsTable(props, ctx);
    case "FileTree":
      return degradeFileTree(rawBody);
    case "Preview": {
      const label = strProp(props, "label").trim();
      const inner = props.html
        ? String(props.html)
        : degradeSegment(dedentBlock(rawBody), ctx).trim();
      return label ? `**${label}**\n\n${inner}` : inner;
    }
    case "EncryptedContent":
      return ctx.isZh
        ? "> [受密码保护内容，请前往原文页面解锁查看]"
        : "> [Password-protected content — open the original page to unlock]";
    case "McpExample":
      return degradeMcpExample(props, ctx);
    case "ReaderTip":
    case "Icon":
    case "SelectDropdown":
      return "";
    case "Fragment":
      return degradeSegment(dedentBlock(rawBody), ctx).trim();
    default:
      // Unknown wrapper components degrade their inner content; unknown self-closing components drop cleanly.
      return rawBody ? degradeSegment(dedentBlock(rawBody), ctx).trim() : "";
  }
}

/* ---------------------------- Main Scanner Loop ---------------------------- */

function cleanHtmlStyleAttr(tagText: string): string {
  return tagText
    .replace(/\s+style=\{\{([\s\S]*?)\}\}/g, (_, inner) => {
      const obj = evalJsExpr(`{${inner}}`);
      if (!obj || typeof obj !== "object" || obj === null) return "";
      const css = Object.entries(obj as Record<string, unknown>)
        .map(([k, v]) => {
          const kebab = k.replace(/[A-Z]/g, ch => `-${ch.toLowerCase()}`);
          return `${kebab}:${v}`;
        })
        .join(";");
      return css ? ` style="${css}"` : "";
    })
    .replace(/<br\s*\/>/gi, "<br>");
}

function degradeSegment(src: string, ctx: DegradeContext): string {
  let out = "";
  let i = 0;
  const n = src.length;

  while (i < n) {
    const atLineStart = i === 0 || src[i - 1] === "\n";
    if (atLineStart) {
      const fence = matchFenceStart(src, i);
      if (fence) {
        out += src.slice(i, fence.end);
        i = fence.end;
        continue;
      }
      const modLine = matchMdxModuleLine(src, i);
      if (modLine) {
        i = modLine.end;
        continue;
      }
    }

    if (src.startsWith("{/*", i)) {
      const endComment = src.indexOf("*/}", i + 3);
      i = endComment === -1 ? n : endComment + 3;
      continue;
    }

    if (src[i] === "`") {
      const span = matchInlineCode(src, i);
      if (span) {
        out += src.slice(i, span.end);
        i = span.end;
        continue;
      }
    }

    if (src[i] === "$") {
      const math = matchMathSpan(src, i);
      if (math) {
        out += src.slice(i, math.end);
        i = math.end;
        continue;
      }
    }

    if (src[i] === "<") {
      // 1) PascalCase MDX component
      if (/[A-Z]/.test(src[i + 1] ?? "")) {
        const open = parseOpeningTag(src, i);
        if (open) {
          let rawBody = "";
          let nextIdx = open.end;
          if (!open.selfClosing) {
            const close = findClosingTag(src, open.end, open.tagName);
            if (close) {
              rawBody = src.slice(open.end, close.contentEnd);
              nextIdx = close.tagEnd;
            }
          }
          if (BLOCK_COMPONENT_TAGS.has(open.tagName)) {
            const lastNl = out.lastIndexOf("\n");
            const linePrefix = out.slice(lastNl + 1);
            if (/^[ \t]+$/.test(linePrefix)) {
              out = out.slice(0, lastNl + 1);
            }
          }
          out += degradeComponent(open.tagName, open.props, rawBody, ctx);
          i = nextIdx;
          continue;
        }
      }

      // 2) Legacy manual collapse controls div
      if (/^<div\b[^>]*\bdata-collapse-controls\b/i.test(src.slice(i, i + 200))) {
        const open = parseOpeningTag(src, i);
        if (open && !open.selfClosing) {
          const close = findClosingTag(src, open.end, "div");
          if (close) {
            i = close.tagEnd;
            continue;
          }
        }
      }

      // 3) Expand <details> when requested (llms / MCP), preserve on /raw/*.md
      if (ctx.unwrapDetails && /^<details(?=\s|>)/i.test(src.slice(i, i + 20))) {
        const open = parseOpeningTag(src, i);
        if (open && !open.selfClosing) {
          const close = findClosingTag(src, open.end, "details");
          if (close) {
            let inner = src.slice(open.end, close.contentEnd);
            inner = inner.replace(/<summary\b[^>]*>[\s\S]*?<\/summary>/gi, "");
            out += `${degradeSegment(inner, ctx).trim()}\n`;
            i = close.tagEnd;
            continue;
          }
        }
      }

      // 4) Extract <figure><figcaption> captions when unwrapFigures is enabled
      if (ctx.unwrapFigures && /^<figure(?=\s|>)/i.test(src.slice(i, i + 20))) {
        const open = parseOpeningTag(src, i);
        if (open && !open.selfClosing) {
          const close = findClosingTag(src, open.end, "figure");
          if (close) {
            const inner = src.slice(open.end, close.contentEnd);
            const cap = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(inner);
            if (cap) out += `${stripTags(cap[1]).trim()}\n`;
            i = close.tagEnd;
            continue;
          }
        }
      }

      // 5) Normalize self-closing <br /> and JSX inline style={{ ... }}
      if (/^<br\s*\/>/i.test(src.slice(i, i + 10))) {
        const end = src.indexOf(">", i) + 1;
        out += "<br>";
        i = end;
        continue;
      }
      if (/^<[a-z][a-z0-9-]*\b[^>]*style=\{\{/i.test(src.slice(i, i + 256))) {
        const open = parseOpeningTag(src, i);
        if (open) {
          out += cleanHtmlStyleAttr(src.slice(i, open.end));
          i = open.end;
          continue;
        }
      }
    }

    out += src[i];
    i += 1;
  }

  return out;
}

/**
 * Degrades an MDX body (without front matter) into clean standard Markdown.
 */
export function degradeMdxBody(body: string, options: DegradeMdxOptions = {}): string {
  const lang = (options.lang ?? "en").toLowerCase();
  const ctx: DegradeContext = {
    unwrapDetails: options.unwrapDetails ?? false,
    unwrapFigures: options.unwrapFigures ?? false,
    siteUrl: (options.siteUrl ?? DEFAULT_SITE_URL).replace(/\/+$/, ""),
    isZh: lang === "zh" || lang.startsWith("zh-"),
    rootDir: options.rootDir ?? process.cwd(),
    mindmapDataDir: options.mindmapDataDir ?? "src/content/mindmaps",
  };
  const result = degradeSegment(String(body ?? "").replace(/\r\n/g, "\n"), ctx);
  return collapseBlankLines(result);
}

/**
 * Degrades a complete MDX document (preserving YAML front matter, degrading body to standard Markdown).
 * Used by `/raw/{docId}.md` for Copy Markdown / Download Markdown / Ask AI endpoints.
 */
export function degradeMdxDocument(rawText: string, options: DegradeMdxOptions = {}): string {
  const text = String(rawText ?? "");
  const fmMatch = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text);
  if (!fmMatch) {
    return `${degradeMdxBody(text, options)}\n`;
  }
  const frontMatter = fmMatch[0].replace(/\r\n/g, "\n").replace(/\n*$/, "\n\n");
  const body = text.slice(fmMatch[0].length);
  const degraded = degradeMdxBody(body, options);
  return degraded ? `${frontMatter}${degraded}\n` : frontMatter;
}
