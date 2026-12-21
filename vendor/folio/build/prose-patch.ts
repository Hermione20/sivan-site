/**
 * Starlight prose CSS performance patch (build & dev Vite plugin).
 *
 * Replaces three O(n^2) universal/has selectors in Starlight's `.sl-markdown-content`
 * rules with equivalent tag-based selectors while preserving `:not(:where(.not-content *))`
 * and exact spacing semantics.
 *
 * Modes:
 * - `"off"`   — disabled
 * - `"warn"`  — detects the upstream selectors and logs an advisory notice without editing CSS
 * - `"apply"` — rewrites the selectors and warns cleanly if upstream text changes
 */

interface BundleAssetLike {
  type: string;
  fileName: string;
  source?: string | Uint8Array;
}

export interface FolioVitePlugin {
  name: string;
  enforce?: "pre" | "post";
  transform?(
    this: { warn(message: string): void },
    code: string,
    id: string
  ): { code: string; map: null } | null;
  generateBundle?(
    this: { warn(message: string): void },
    options: unknown,
    bundle: Record<string, BundleAssetLike>
  ): void;
}

const BLOCK_TAGS = [
  "p",
  "ul",
  "ol",
  "dl",
  "dt",
  "dd",
  "li",
  "blockquote",
  "pre",
  "table",
  "figure",
  "figcaption",
  "details",
  "summary",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "div",
  "section",
  "article",
  "aside",
  "main",
  "nav",
  "header",
  "footer",
  "hgroup",
  "menu",
  "dialog",
  "svg",
  "img",
  "video",
  "audio",
  "iframe",
  "canvas",
  "picture",
  "address",
  "fieldset",
  "form",
  "legend",
].join(",");

const ADJACENCY_RULES =
  `.sl-markdown-content :is(${BLOCK_TAGS})+:is(${BLOCK_TAGS}):not(:where(.not-content *)){margin-top:var(--sl-content-gap-y)}` +
  `.sl-markdown-content :is(${BLOCK_TAGS})+:is(.katex-display):not(:where(.not-content *)){margin-top:var(--sl-content-gap-y)}`;

const HEADING_RULES = `.sl-markdown-content :is(${BLOCK_TAGS},.katex-display):not(h1,h2,h3,h4,h5,h6)+:is(h1,h2,h3,h4,h5,h6):not(:where(.not-content *)){margin-top:1.5em}`;

const LIST_RULES =
  ".sl-markdown-content li>:last-child:not(a,strong,em,del,span,input,code,br,script,ol,ul):not(:where(.not-content *)){margin-bottom:1.25rem}";

function normalizeSelector(selector: string): string {
  return selector
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, "")
    .trim();
}

function isRuleTarget(selector: string): "list" | "adjacency" | "heading" | null {
  const s = normalizeSelector(selector);
  if (!s.includes(".sl-markdown-content")) return null;
  if (s.includes(":has(>li>")) return "list";
  if (s.includes(":not(a,strong,em,del,span,input,code,br)+")) return "adjacency";
  if (s.includes(":not(h1,h2,h3,h4,h5,h6)+:is(h1,h2,h3,h4,h5,h6)")) return "heading";
  return null;
}

function findBlockEnd(css: string, start: number): number {
  let depth = 1;
  let quote: string | null = null;
  let escaped = false;
  for (let i = start; i < css.length; i++) {
    const ch = css[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) return css.length;
      i = end + 1;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return css.length;
}

function rewrite(css: string): { css: string; changed: number } {
  let out = "";
  let cursor = 0;
  let changed = 0;
  while (cursor < css.length) {
    const brace = css.indexOf("{", cursor);
    if (brace === -1) {
      out += css.slice(cursor);
      break;
    }
    const selector = css.slice(cursor, brace);
    const end = findBlockEnd(css, brace + 1);
    const block = css.slice(brace, end + 1);
    const target = isRuleTarget(selector);
    if (target) {
      out +=
        target === "adjacency"
          ? ADJACENCY_RULES
          : target === "heading"
            ? HEADING_RULES
            : LIST_RULES;
      changed++;
    } else if (selector.trim().startsWith("@") && block.includes("{")) {
      const inner = block.slice(1, -1);
      const res = rewrite(inner);
      out += `${selector}{${res.css}}`;
      changed += res.changed;
    } else {
      out += selector + block;
    }
    cursor = end + 1;
  }
  return { css: out, changed };
}

export function patchStarlightProseCss(css: string): { css: string; changed: number } {
  if (!css.includes(".sl-markdown-content")) return { css, changed: 0 };
  return rewrite(css);
}

function hasProseMarkers(css: string): boolean {
  const compact = css.replace(/\s+/g, "");
  return (
    compact.includes(":has(>li>") ||
    compact.includes(":not(a,strong,em,del,span,input,code,br)+") ||
    compact.includes(":not(h1,h2,h3,h4,h5,h6)+:is(h1")
  );
}

export type ProsePatchMode = "off" | "warn" | "apply";

export function createStarlightProsePerfPatchPlugin(mode: ProsePatchMode): FolioVitePlugin | null {
  if (mode === "off") return null;

  let warned = false;
  const missMessage = (where: string) =>
    `[starlight-theme-folio] Starlight prose CSS patch did not match (${where}); ` +
    "upstream Starlight selectors may have changed.";
  const warnModeMessage = (where: string) =>
    `[starlight-theme-folio] Detected O(n^2) Starlight prose selectors in ${where}. ` +
    'Set `perf: { prosePatch: "apply" }` to optimize long-document rendering, or `"off"` to silence this notice.';

  return {
    name: "starlight-theme-folio-prose-perf-patch",
    enforce: "pre",
    transform(code, id) {
      if (!id.includes(".css") || !hasProseMarkers(code)) return null;
      if (mode === "warn") {
        if (!warned) {
          warned = true;
          this.warn(warnModeMessage(id));
        }
        return null;
      }
      const result = patchStarlightProseCss(code);
      if (result.changed > 0) return { code: result.css, map: null };
      if (!warned) {
        warned = true;
        this.warn(missMessage(id));
      }
      return null;
    },
    generateBundle(_options, bundle) {
      for (const asset of Object.values(bundle)) {
        if (asset.type !== "asset" || !String(asset.fileName).endsWith(".css") || !asset.source) {
          continue;
        }
        const source =
          typeof asset.source === "string"
            ? asset.source
            : Buffer.from(asset.source).toString("utf8");
        if (!hasProseMarkers(source)) continue;
        if (mode === "warn") {
          if (!warned) {
            warned = true;
            this.warn(warnModeMessage(asset.fileName));
          }
          continue;
        }
        const result = patchStarlightProseCss(source);
        if (result.changed > 0) asset.source = result.css;
        else if (!warned) {
          warned = true;
          this.warn(missMessage(asset.fileName));
        }
      }
    },
  };
}
