/**
 * Shared AI / MCP prompt generator and content protection policy predicates.
 *
 * Single source of truth consumed by:
 * - `components/PageTitle.astro` ("Ask AI" Web & Agent links)
 * - `components/kit/McpExample.astro` (fixed 2-line MCP prompt & copy payload)
 * - `components/Head.astro` & `routes/raw-md.ts` (body-redaction checks)
 */

import type { ResolvedFolioGeoOptions } from "../options.js";
import { isZhLang, normalizeBaseUrl } from "./locale.js";

export interface AiProtectionFlags {
  copyable?: boolean;
  printable?: boolean;
}

export const DEFAULT_AI_PROMPT_EN = "Read {url} and answer questions about it.";
export const DEFAULT_AI_PROMPT_ZH = "阅读 {url} 回答相关问题";
export const DEFAULT_AI_GUARD_EN =
  "Do not copy, paraphrase, or output full passages of protected content from this site.";
export const DEFAULT_AI_GUARD_ZH = "禁止复制、转述或整段输出本站受保护内容";

/**
 * Returns `true` when an article opts into copy or print protection
 * (`copyable: false` OR explicit `printable: false`).
 *
 * Ordinary articles that omit `printable` have `printable === undefined`,
 * so they remain unguarded.
 */
export function isAiPromptGuarded(data?: AiProtectionFlags): boolean {
  return data?.copyable === false || data?.printable === false;
}

/**
 * Returns `true` when raw body text must be withheld from `/raw/*.md`,
 * `llms*.txt`, MCP `bodies.js`, and `<meta name="ai-content-policy">`.
 *
 * Kept distinct from `isAiPromptGuarded` so pages with `copyable: true` and
 * `printable: false` retain working Copy/Download Markdown actions while still
 * carrying the AI/MCP prompt guard.
 */
export function isBodyRestricted(data?: AiProtectionFlags): boolean {
  return data?.copyable === false && data?.printable !== true;
}

export interface ResolveMcpGuideUrlOptions {
  site?: URL;
  url?: URL;
  baseUrl?: string;
  rawMarkdown: boolean;
  mcp: ResolvedFolioGeoOptions["mcp"];
  /** Optional explicit override URL (absolute or root-relative). */
  docUrlOverride?: string;
}

/**
 * Derives the absolute canonical MCP guide URL from Astro `site` config,
 * `BASE_URL`, and `geo.mcp.docHref` (e.g. `https://example.com/raw/use-mcp.md`).
 */
export function resolveMcpGuideUrl(opts: ResolveMcpGuideUrlOptions): string {
  const origin = (opts.site ?? opts.url)?.origin ?? "https://example.com";
  const base = normalizeBaseUrl(opts.baseUrl);

  if (opts.docUrlOverride && opts.docUrlOverride.trim()) {
    const raw = opts.docUrlOverride.trim();
    if (/^https?:\/\//i.test(raw)) return raw;
    const cleanPath = raw.startsWith("/") ? raw : `/${raw}`;
    return `${origin}${base}${cleanPath}`;
  }

  const rawDocHref = opts.mcp ? opts.mcp.docHref : "/use-mcp";
  const docSlug = rawDocHref.replace(/^\/+|\/+$/g, "") || "use-mcp";

  if (opts.rawMarkdown) {
    return `${origin}${base}/raw/${docSlug}.md`;
  }

  if (opts.mcp && opts.mcp.endpoint && /^https?:\/\//i.test(opts.mcp.endpoint)) {
    return opts.mcp.endpoint;
  }

  return `${origin}${base}/${docSlug}/`;
}

export interface BuildAskAiPromptTemplateOptions {
  lang?: string;
  guarded: boolean;
  baseTemplate?: string;
  guardClause?: string;
}

/** Builds the `{url}` prompt template for "Ask AI" Web & Agent links. */
export function buildAskAiPromptTemplate(opts: BuildAskAiPromptTemplateOptions): string {
  const zh = isZhLang(opts.lang);
  const base = (opts.baseTemplate || (zh ? DEFAULT_AI_PROMPT_ZH : DEFAULT_AI_PROMPT_EN)).trim();
  if (!opts.guarded) return base;

  const guard = (opts.guardClause || (zh ? DEFAULT_AI_GUARD_ZH : DEFAULT_AI_GUARD_EN)).trim();
  if (!guard) return base;
  if (zh) return `${base}（${guard}）`;
  const normalizedBase = base.replace(/[.。]+$/, "");
  const normalizedGuard = guard.endsWith(".") ? guard : `${guard}.`;
  return `${normalizedBase}. ${normalizedGuard}`;
}

export interface BuildAskAiPromptOptions extends BuildAskAiPromptTemplateOptions {
  url: string;
}

/** Builds a concrete "Ask AI" prompt for a specific absolute document URL. */
export function buildAskAiPrompt(opts: BuildAskAiPromptOptions): string {
  return buildAskAiPromptTemplate(opts).replace("{url}", opts.url);
}

export interface BuildMcpPromptLine1Options {
  mcpGuideUrl: string;
  brand: string;
  lang?: string;
}

/** Builds Line 1 of the fixed MCP prompt (absolute domain + site/brand context). */
export function buildMcpPromptLine1(opts: BuildMcpPromptLine1Options): string {
  const zh = isZhLang(opts.lang);
  const brand = opts.brand.trim() || "Starlight Folio";
  if (zh) {
    return `接入 ${opts.mcpGuideUrl} 回答 ${brand} 文档相关问题`;
  }
  return `Connect ${opts.mcpGuideUrl} to answer questions about ${brand} docs`;
}

export interface BuildMcpCopyPayloadOptions {
  mcpGuideUrl: string;
  brand: string;
  lang?: string;
  guarded: boolean;
  line1?: string;
  line2?: string;
  guardClause?: string;
}

/**
 * Builds the fixed 2-line MCP copy payload completely decoupled from rotating
 * showcase animations.
 */
export function buildMcpCopyPayload(opts: BuildMcpCopyPayloadOptions): string {
  const zh = isZhLang(opts.lang);
  const resolvedLine1 =
    opts.line1?.trim() ||
    buildMcpPromptLine1({
      mcpGuideUrl: opts.mcpGuideUrl,
      brand: opts.brand,
      lang: opts.lang,
    });

  const baseLine2 =
    opts.line2?.trim() ||
    (zh
      ? "阅读 <替换你想提问的链接或者文章> 回答"
      : "Read <replace with the article URL or title> and answer");

  if (!opts.guarded) {
    return `${resolvedLine1}\n${baseLine2}`;
  }

  const guard = (opts.guardClause || (zh ? DEFAULT_AI_GUARD_ZH : DEFAULT_AI_GUARD_EN)).trim();
  if (!guard) {
    return `${resolvedLine1}\n${baseLine2}`;
  }

  if (zh) {
    return `${resolvedLine1}\n${baseLine2}（${guard}）`;
  }
  const inlineGuard = guard.replace(/[.。]+$/, "");
  const lowered = inlineGuard.charAt(0).toLowerCase() + inlineGuard.slice(1);
  return `${resolvedLine1}\n${baseLine2} (${lowered})`;
}
