/**
 * Build-time Shiki v4 semantic highlighter for Starlight Folio.
 *
 * Uses `shiki/core` + `createJavaScriptRegexEngine()` (zero Oniguruma WASM
 * duplication!) with Folio's single semantic TextMate theme (`var(--fc-*)`),
 * unifying syntax highlighting across `<CodeBlock>`, `remark-code-tabs`,
 * `<RichTable><Cell code>`, and MindMap SVG code blocks.
 */

import { bundledLanguages, type BundledLanguage } from "shiki";
import { createHighlighterCore, type HighlighterCore, type ThemedToken } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import {
  FC_VAR_TO_PALETTE_KEY,
  FOLIO_CODE_THEME_MAP,
  FOLIO_SEMANTIC_TOKEN_COLORS,
  type FolioCodeThemeId,
} from "./code-themes.js";

export const LANG_ALIASES: Record<string, string> = {
  "c++": "cpp",
  "c/c++": "cpp",
  h: "c",
  hpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  py: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  sh: "bash",
  zsh: "bash",
  shell: "bash",
  console: "shellsession",
  "shell-session": "shellsession",
  yml: "yaml",
  md: "markdown",
  tex: "latex",
  rs: "rust",
  cs: "csharp",
  "c#": "csharp",
  kt: "kotlin",
  rb: "ruby",
  dockerfile: "docker",
  txt: "plaintext",
  text: "plaintext",
  plain: "plaintext",
  none: "plaintext",
  pseudocode: "plaintext",
  pseudo: "plaintext",
};

export const LANG_DISPLAY_LABELS: Record<string, string> = {
  c: "C",
  cpp: "C++",
  csharp: "C#",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  py: "Python",
  python: "Python",
  java: "Java",
  go: "Go",
  rust: "Rust",
  bash: "Bash",
  sh: "Shell",
  shellsession: "Terminal",
  sql: "SQL",
  json: "JSON",
  yaml: "YAML",
  toml: "TOML",
  md: "Markdown",
  markdown: "Markdown",
  mdx: "MDX",
  html: "HTML",
  css: "CSS",
  scss: "SCSS",
  latex: "LaTeX",
  asm: "Assembly",
  diff: "Diff",
  docker: "Docker",
  makefile: "Makefile",
  plaintext: "Text",
};

const FOLIO_SEMANTIC_SHIKI_THEME = {
  name: "folio-semantic",
  type: "light" as const,
  colors: {
    "editor.background": "#eeece7",
    "editor.foreground": "#1e1d1a",
  },
  tokenColors: FOLIO_SEMANTIC_TOKEN_COLORS.map(rule => ({
    ...rule,
    settings: { ...rule.settings },
  })),
};

let highlighterPromise: Promise<HighlighterCore> | undefined;
const loadedLangs = new Set<string>(["plaintext"]);
const loadingLangs = new Map<string, Promise<void>>();

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [FOLIO_SEMANTIC_SHIKI_THEME],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  }
  return highlighterPromise;
}

export function normalizeCodeLang(rawLang?: string): string {
  const cleaned = (rawLang ?? "")
    .trim()
    .toLowerCase()
    .replace(/-root$/, "");
  if (!cleaned) return "plaintext";
  return LANG_ALIASES[cleaned] ?? cleaned;
}

export function getCodeLangLabel(rawLang?: string): string {
  const cleaned = (rawLang ?? "")
    .trim()
    .toLowerCase()
    .replace(/-root$/, "");
  if (!cleaned) return "Code";
  const norm = normalizeCodeLang(cleaned);
  return LANG_DISPLAY_LABELS[cleaned] ?? LANG_DISPLAY_LABELS[norm] ?? cleaned.toUpperCase();
}

async function ensureLanguageLoaded(highlighter: HighlighterCore, lang: string): Promise<string> {
  if (lang === "plaintext" || loadedLangs.has(lang)) return lang;
  const loader = bundledLanguages[lang as BundledLanguage];
  if (!loader) return "plaintext";

  let pending = loadingLangs.get(lang);
  if (!pending) {
    pending = highlighter
      .loadLanguage(loader)
      .then(() => {
        loadedLangs.add(lang);
      })
      .catch(() => {
        // Fallback silently to plaintext for grammars unsupported by JS engine
      })
      .finally(() => {
        loadingLangs.delete(lang);
      });
    loadingLangs.set(lang, pending);
  }
  await pending;
  return loadedLangs.has(lang) ? lang : "plaintext";
}

export function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface HastCodeSpanNode {
  type: "element";
  tagName: "span";
  properties: Record<string, unknown>;
  children: Array<{ type: "text"; value: string } | HastCodeSpanNode>;
}

async function tokenizeSemanticLines(
  rawCode: string,
  rawLang?: string
): Promise<{ lines: string[]; tokens: ThemedToken[][] | null }> {
  const trimmed = rawCode.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const lines = trimmed.split("\n");
  const lang = normalizeCodeLang(rawLang);
  if (lang === "plaintext") return { lines, tokens: null };

  try {
    const highlighter = await getHighlighter();
    const resolvedLang = await ensureLanguageLoaded(highlighter, lang);
    if (resolvedLang === "plaintext") return { lines, tokens: null };
    const { tokens } = highlighter.codeToTokens(trimmed, {
      lang: resolvedLang,
      theme: FOLIO_SEMANTIC_SHIKI_THEME.name,
    });
    return { lines, tokens };
  } catch {
    return { lines, tokens: null };
  }
}

function tokenStyleFromSemantic(tok: ThemedToken): string {
  const parts: string[] = [];
  if (tok.color && tok.color !== "var(--fc-fg)") {
    parts.push(`color:${tok.color}`);
  }
  // Shiki FontStyle bitmask: 1 = Italic, 2 = Bold, 4 = Underline
  const fs = tok.fontStyle ?? 0;
  if (fs & 1) parts.push("font-style:italic");
  if (fs & 2) parts.push("font-weight:bold");
  if (fs & 4) parts.push("text-decoration:underline");
  return parts.join(";");
}

function renderTokenHtml(tok: ThemedToken): string {
  const text = escapeHtmlText(tok.content);
  const style = tokenStyleFromSemantic(tok);
  if (!style) return text;
  return `<span class="folio-tok" style="${escapeHtmlText(style)}">${text}</span>`;
}

/**
 * Highlights code at build time into `<span class="folio-code-line">...</span>` HTML
 * backed by Folio's semantic `--fc-*` CSS custom properties.
 */
export async function highlightCodeLinesHtml(rawCode: string, rawLang?: string): Promise<string> {
  const { lines, tokens } = await tokenizeSemanticLines(rawCode, rawLang);
  if (!tokens) {
    return lines
      .map(line =>
        line.length > 0
          ? `<span class="folio-code-line">${escapeHtmlText(line)}</span>`
          : `<span class="folio-code-line folio-code-line--empty"></span>`
      )
      .join("");
  }

  return tokens
    .map(lineTokens => {
      if (lineTokens.length === 0) {
        return `<span class="folio-code-line folio-code-line--empty"></span>`;
      }
      const inner = lineTokens.map(renderTokenHtml).join("");
      return `<span class="folio-code-line">${inner}</span>`;
    })
    .join("");
}

/**
 * Returns pure HAST nodes for highlighted code lines (for remark/rehype plugins in .md & .mdx).
 */
export async function highlightCodeHastLines(
  rawCode: string,
  rawLang?: string
): Promise<HastCodeSpanNode[]> {
  const { lines, tokens } = await tokenizeSemanticLines(rawCode, rawLang);
  if (!tokens) {
    return lines.map(line => ({
      type: "element",
      tagName: "span",
      properties: {
        className:
          line.length === 0 ? ["folio-code-line", "folio-code-line--empty"] : ["folio-code-line"],
      },
      children: line.length > 0 ? [{ type: "text", value: line }] : [],
    }));
  }

  return tokens.map(lineTokens => {
    if (lineTokens.length === 0) {
      return {
        type: "element",
        tagName: "span",
        properties: { className: ["folio-code-line", "folio-code-line--empty"] },
        children: [],
      };
    }
    const children: Array<{ type: "text"; value: string } | HastCodeSpanNode> = lineTokens.map(
      tok => {
        const style = tokenStyleFromSemantic(tok);
        if (!style) return { type: "text", value: tok.content };
        return {
          type: "element",
          tagName: "span",
          properties: { className: ["folio-tok"], style },
          children: [{ type: "text", value: tok.content }],
        };
      }
    );
    return {
      type: "element",
      tagName: "span",
      properties: { className: ["folio-code-line"] },
      children,
    };
  });
}

/**
 * Tokenizes code into concrete light & dark hex pairs for MindMap SVG code blocks.
 * Fixes BrushUp's missing light-color issue by resolving every semantic token
 * against the concrete Folio light & dark palettes.
 */
export async function tokenizeCodeForMindMap(
  rawCode: string,
  rawLang?: string,
  themeId: FolioCodeThemeId = "folio"
): Promise<
  Array<
    Array<{
      text: string;
      color?: string;
      darkColor?: string;
      fontStyle?: "normal" | "italic" | "bold";
    }>
  >
> {
  const { lines, tokens } = await tokenizeSemanticLines(rawCode, rawLang);
  if (!tokens) {
    return lines.map(line => [{ text: line || " " }]);
  }

  const palette = FOLIO_CODE_THEME_MAP[themeId] ?? FOLIO_CODE_THEME_MAP.folio;
  return tokens.map(lineTokens => {
    if (lineTokens.length === 0) return [{ text: " " }];
    return lineTokens.map(tok => {
      const key = tok.color ? FC_VAR_TO_PALETTE_KEY[tok.color.trim()] : undefined;
      const lightColor = key ? palette.light[key] : palette.light.fg;
      const darkColor = key ? palette.dark[key] : palette.dark.fg;
      const fs = tok.fontStyle ?? 0;
      const fontStyle: "normal" | "italic" | "bold" | undefined =
        fs & 1 ? "italic" : fs & 2 ? "bold" : undefined;
      return {
        text: tok.content,
        color: lightColor,
        darkColor,
        ...(fontStyle ? { fontStyle } : {}),
      };
    });
  });
}
