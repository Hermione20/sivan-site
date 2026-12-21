/**
 * Remark plugin: transforms ` ```mindmap ` code fences into interactive Folio MindMap containers.
 *
 * Works identically in `.md` and `.mdx` by emitting pure mdast/HAST nodes (`data.hName` /
 * `data.hProperties` / `data.hChildren`), never raw `type: "html"` blocks.
 *
 * Asset emission is 100% clean (zero `public/` git pollution):
 * - Pre-hydrated JSON payloads (with KaTeX MathML + Shiki tokens + nested sub-maps) are stored
 *   in the in-memory `emittedMindMapAssets` map keyed by `<name>-<hash>.json`.
 * - In `astro dev`, Folio's Vite middleware serves `/<base>mindmap-data/<file>` from memory.
 * - In `astro build`, Folio's `astro:build:done` writes them directly into `<outDir>/mindmap-data/`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { h } from "hastscript";
import katex from "katex";
import { tokenizeCodeForMindMap } from "../lib/code-highlight.js";
import { parseMarkdownOutline } from "../lib/mindmap/import/markdown.js";
import { sanitizeHref, sanitizeImageSrc } from "../lib/mindmap/sanitize.js";
import {
  STRUCTURE_OPTIONS,
  THEME_OPTIONS,
  type MindMapDocument,
  type MindMapNode,
  type MindMapStructure,
  type MindMapThemeId,
} from "../lib/mindmap/types.js";

export interface RemarkMindmapOptions {
  /** Site root directory (used to locate `src/content/mindmaps`). */
  rootDir?: string;
  /** Normalized Astro `base` URL (e.g. `""` or `"/docs"`). */
  baseUrl?: string;
  /** Placeholder text while the client engine loads. */
  placeholder?: string;
}

export interface ResolveMindMapInput {
  data?: MindMapDocument;
  src?: string;
  markdown?: string;
  structure?: MindMapStructure;
  theme?: MindMapThemeId;
  rootDir?: string;
}

export interface BuildMindMapOptions {
  expandLevel?: number;
  height?: string;
  readonly?: boolean;
  placeholder?: string;
  sourceHint?: string;
  baseUrl?: string;
}

interface ParsedMeta {
  src?: string;
  structure?: MindMapStructure;
  theme?: MindMapThemeId;
  expandLevel?: number;
  height?: string;
  readonly?: boolean;
}

const MINDMAP_LANG = "mindmap";
const STRUCTURE_SET = new Set<string>(STRUCTURE_OPTIONS.map(item => item.value));
const THEME_SET = new Set<string>(THEME_OPTIONS.map(item => item.value));

interface SharedMindMapState {
  rootDir: string;
  baseUrl: string;
  assets: Map<string, string>;
}

const SHARED_STATE_KEY = Symbol.for("starlight-theme-folio.mindmap-shared-state");

function getSharedState(): SharedMindMapState {
  const g = globalThis as Record<PropertyKey, unknown>;
  let state = g[SHARED_STATE_KEY] as SharedMindMapState | undefined;
  if (!state) {
    state = {
      rootDir: process.cwd(),
      baseUrl: "",
      assets: new Map<string, string>(),
    };
    g[SHARED_STATE_KEY] = state;
  }
  return state;
}

const resolvedDocCache = new Map<string, Promise<MindMapDocument>>();
const emittedAssetNameCache = new WeakMap<MindMapDocument, string>();
const emittedMindMapAssets = getSharedState().assets;

export function configureMindMapPaths(rootDir?: string, baseUrl?: string): void {
  const state = getSharedState();
  if (rootDir) state.rootDir = path.resolve(rootDir);
  if (baseUrl !== undefined) {
    const clean = baseUrl.trim().replace(/\/+$/, "");
    state.baseUrl = clean === "/" ? "" : clean;
  }
}

export function getEmittedMindMapAssets(): ReadonlyMap<string, string> {
  return getSharedState().assets;
}

export function writeEmittedMindMapAssets(
  outDir: string,
  logger?: { info: (msg: string) => void }
): number {
  const assets = getSharedState().assets;
  if (assets.size === 0) return 0;
  const targetDir = path.join(outDir, "mindmap-data");
  fs.mkdirSync(targetDir, { recursive: true });
  let count = 0;
  for (const [fileName, payload] of assets.entries()) {
    fs.writeFileSync(path.join(targetDir, fileName), payload, "utf8");
    count += 1;
  }
  logger?.info(`[starlight-theme-folio] Emitted ${count} MindMap JSON asset(s) to mindmap-data/`);
  return count;
}

function getMindMapDir(rootDir?: string): string {
  return path.resolve(rootDir ?? getSharedState().rootDir, "src", "content", "mindmaps");
}

function normalizeBasePrefix(baseUrl?: string): string {
  const raw = (baseUrl ?? getSharedState().baseUrl).trim().replace(/\/+$/, "");
  return raw === "/" ? "" : raw;
}

function isValidStructure(value: unknown): value is MindMapStructure {
  return typeof value === "string" && STRUCTURE_SET.has(value);
}

function isValidTheme(value: unknown): value is MindMapThemeId {
  return typeof value === "string" && THEME_SET.has(value);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function readMindMapFromSrc(src: string, rootDir?: string): unknown {
  const trimmed = src.trim();
  if (!trimmed) {
    throw new Error("mindmap src cannot be empty");
  }
  const mindmapDir = getMindMapDir(rootDir);
  const rel = trimmed.endsWith(".json") ? trimmed : `${trimmed}.json`;
  const resolved = path.resolve(mindmapDir, rel);
  if (!resolved.startsWith(`${mindmapDir}${path.sep}`)) {
    throw new Error(`Invalid mindmap src path: ${trimmed}`);
  }
  if (!fs.existsSync(resolved)) {
    throw new Error(`MindMap file not found: src/content/mindmaps/${rel}`);
  }
  const raw = fs.readFileSync(resolved, "utf8");
  return JSON.parse(raw);
}

function normalizeDocument(
  raw: unknown,
  overrides: { structure?: MindMapStructure; theme?: MindMapThemeId }
): MindMapDocument {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("MindMap data must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  if (!obj.root || typeof obj.root !== "object" || Array.isArray(obj.root)) {
    throw new Error("MindMap data is missing a valid root node");
  }
  const structure: MindMapStructure =
    overrides.structure ?? (isValidStructure(obj.structure) ? obj.structure : "mindmap");
  const theme: MindMapThemeId = overrides.theme ?? (isValidTheme(obj.theme) ? obj.theme : "auto");

  return {
    ...(obj as unknown as MindMapDocument),
    format: "folio-mindmap-v1",
    structure,
    theme,
  };
}

function stripMathDelimiters(raw: string): string {
  const s = raw.trim();
  if (s.startsWith("$$") && s.endsWith("$$") && s.length > 4) {
    return s.slice(2, -2).trim();
  }
  if (s.startsWith("$") && s.endsWith("$") && s.length > 2) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function hydrateSyncAssets(
  doc: MindMapDocument,
  visitedSrc = new Set<string>(),
  nestDepth = 0,
  rootDir?: string
): MindMapDocument {
  const walkSync = (node: MindMapNode): void => {
    if (node.hyperlink) {
      const safeHref = sanitizeHref(node.hyperlink);
      if (safeHref) node.hyperlink = safeHref;
      else delete node.hyperlink;
    }
    if (node.image?.src) {
      const safeSrc = sanitizeImageSrc(node.image.src);
      if (safeSrc) node.image.src = safeSrc;
      else delete node.image;
    }
    if (node.formula?.tex && !node.formula.mathml) {
      const tex = stripMathDelimiters(node.formula.tex);
      node.formula = {
        ...node.formula,
        tex,
        mathml: katex.renderToString(tex, {
          displayMode: node.formula.displayMode ?? true,
          throwOnError: false,
          strict: false,
          output: "mathml",
        }),
      };
    }
    if (node.nestedMap) {
      if (nestDepth >= 2) {
        delete node.nestedMap;
      } else if (node.nestedMap.src && !node.nestedMap.doc) {
        const srcKey = node.nestedMap.src.trim();
        if (srcKey && !visitedSrc.has(srcKey)) {
          const nextVisited = new Set(visitedSrc);
          nextVisited.add(srcKey);
          const childRaw = readMindMapFromSrc(srcKey, rootDir);
          node.nestedMap = {
            ...node.nestedMap,
            doc: hydrateSyncAssets(
              normalizeDocument(childRaw, {}),
              nextVisited,
              nestDepth + 1,
              rootDir
            ),
          };
        }
      } else if (node.nestedMap.doc) {
        node.nestedMap = {
          ...node.nestedMap,
          doc: hydrateSyncAssets(
            normalizeDocument(node.nestedMap.doc, {}),
            visitedSrc,
            nestDepth + 1,
            rootDir
          ),
        };
      }
    }
    for (const c of node.children ?? []) walkSync(c);
  };
  walkSync(doc.root);
  for (const fn of doc.floatingNodes ?? []) walkSync(fn);
  return doc;
}

async function hydrateCodeTokensAsync(doc: MindMapDocument): Promise<void> {
  const jobs: Promise<void>[] = [];
  const walk = (node: MindMapNode): void => {
    if (node.code?.code && (!node.code.tokens || node.code.tokens.length === 0)) {
      const targetCode = node.code;
      jobs.push(
        tokenizeCodeForMindMap(targetCode.code, targetCode.lang).then(tokens => {
          targetCode.tokens = tokens;
        })
      );
    }
    if (node.nestedMap?.doc) {
      jobs.push(hydrateCodeTokensAsync(node.nestedMap.doc));
    }
    for (const c of node.children ?? []) walk(c);
  };
  walk(doc.root);
  for (const fn of doc.floatingNodes ?? []) walk(fn);
  await Promise.all(jobs);
}

export function resolveMindMapDocument(input: ResolveMindMapInput): MindMapDocument {
  if (input.structure !== undefined && !isValidStructure(input.structure)) {
    throw new Error(`Unsupported mindmap structure: ${String(input.structure)}`);
  }
  if (input.theme !== undefined && !isValidTheme(input.theme)) {
    throw new Error(`Unsupported mindmap theme: ${String(input.theme)}`);
  }
  const overrides = {
    structure: input.structure,
    theme: input.theme,
  };

  let doc: MindMapDocument;
  if (input.data !== undefined) {
    doc = normalizeDocument(input.data, overrides);
  } else if (input.src !== undefined) {
    doc = normalizeDocument(readMindMapFromSrc(input.src, input.rootDir), overrides);
  } else {
    const content = (input.markdown ?? "").trim();
    if (!content) {
      throw new Error("MindMap content is empty; provide `src` or outline markdown.");
    }
    if (content.startsWith("{")) {
      doc = normalizeDocument(JSON.parse(content), overrides);
    } else {
      const parsed = parseMarkdownOutline(content);
      doc = normalizeDocument(parsed, overrides);
    }
  }

  return hydrateSyncAssets(
    doc,
    input.src ? new Set([input.src.trim()]) : new Set<string>(),
    0,
    input.rootDir
  );
}

export async function resolveMindMapDocumentAsync(
  input: ResolveMindMapInput
): Promise<MindMapDocument> {
  if (input.src !== undefined && !input.data && !input.markdown) {
    const trimmed = input.src.trim();
    const mindmapDir = getMindMapDir(input.rootDir);
    const rel = trimmed.endsWith(".json") ? trimmed : `${trimmed}.json`;
    const resolved = path.resolve(mindmapDir, rel);
    let mtimeKey = "";
    try {
      if (resolved.startsWith(`${mindmapDir}${path.sep}`)) {
        mtimeKey = String(fs.statSync(resolved).mtimeMs);
      }
    } catch {
      // Handled by resolveMindMapDocument
    }
    if (mtimeKey) {
      const cacheKey = `${resolved}::${input.structure ?? ""}::${input.theme ?? ""}::${mtimeKey}`;
      let cached = resolvedDocCache.get(cacheKey);
      if (!cached) {
        cached = (async () => {
          const doc = resolveMindMapDocument(input);
          await hydrateCodeTokensAsync(doc);
          return doc;
        })();
        resolvedDocCache.set(cacheKey, cached);
        cached.catch(() => {
          resolvedDocCache.delete(cacheKey);
        });
      }
      return cached;
    }
  }

  const doc = resolveMindMapDocument(input);
  await hydrateCodeTokensAsync(doc);
  return doc;
}

function toAssetBaseName(doc: MindMapDocument, hint?: string): string {
  const raw = (hint || doc.id || doc.title || doc.root.topic || "mindmap")
    .trim()
    .replace(/\.json$/i, "")
    .replace(/^.*[\\/]/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return raw || "mindmap";
}

/** Registers pre-hydrated MindMap JSON in memory and returns its public URL. */
export function emitMindMapJsonAsset(
  doc: MindMapDocument,
  hint?: string,
  baseUrl?: string
): string {
  const basePrefix = normalizeBasePrefix(baseUrl);
  let fileName = emittedAssetNameCache.get(doc);
  if (!fileName) {
    const payload = JSON.stringify(doc);
    const hash = crypto.createHash("sha256").update(payload).digest("hex").slice(0, 10);
    fileName = `${toAssetBaseName(doc, hint)}-${hash}.json`;
    emittedMindMapAssets.set(fileName, payload);
    emittedAssetNameCache.set(doc, fileName);
  }
  return `${basePrefix}/mindmap-data/${fileName}`;
}

export function buildMindMapContainer(
  doc: MindMapDocument,
  options: BuildMindMapOptions = {}
): string {
  const placeholder = options.placeholder ?? "Loading mind map…";
  const assetUrl = emitMindMapJsonAsset(doc, options.sourceHint, options.baseUrl);
  const escapedUrl = escapeHtml(assetUrl);
  const attrs = [
    'class="folio-mm-embed not-content"',
    "data-folio-mindmap",
    `data-mm-url="${escapedUrl}"`,
  ];

  if (
    typeof options.expandLevel === "number" &&
    Number.isFinite(options.expandLevel) &&
    options.expandLevel >= 0
  ) {
    attrs.push(`data-mm-expand="${Math.floor(options.expandLevel)}"`);
  }
  if (options.height && options.height.trim()) {
    attrs.push(`data-mm-height="${escapeHtml(options.height.trim())}"`);
  }
  if (options.readonly === true) {
    attrs.push('data-mm-readonly="true"');
  }

  return [
    `<link rel="preload" href="${escapedUrl}" as="fetch" crossorigin="anonymous" />`,
    `<div ${attrs.join(" ")}>`,
    '<div class="folio-mm-ph" role="img" aria-label="Mind Map">',
    '<span class="folio-mm-ph-spinner" aria-hidden="true"></span>',
    `<span class="folio-mm-ph-text">${escapeHtml(placeholder)}</span>`,
    "</div>",
    "</div>",
  ].join("\n");
}

export function buildMindMapErrorHtml(message: string): string {
  return [
    '<div class="folio-mm-error not-content" role="alert">',
    '<p class="folio-mm-error-title">Failed to load Mind Map</p>',
    `<p class="folio-mm-error-msg">${escapeHtml(message)}</p>`,
    "</div>",
  ].join("\n");
}

function buildMindMapMdastNodes(
  doc: MindMapDocument,
  options: BuildMindMapOptions = {}
): unknown[] {
  const placeholder = options.placeholder ?? "Loading mind map…";
  const assetUrl = emitMindMapJsonAsset(doc, options.sourceHint, options.baseUrl);

  const props: Record<string, string | boolean> = {
    className: "folio-mm-embed not-content",
    "data-folio-mindmap": "",
    "data-mm-url": assetUrl,
  };
  if (
    typeof options.expandLevel === "number" &&
    Number.isFinite(options.expandLevel) &&
    options.expandLevel >= 0
  ) {
    props["data-mm-expand"] = String(Math.floor(options.expandLevel));
  }
  if (options.height && options.height.trim()) {
    props["data-mm-height"] = options.height.trim();
  }
  if (options.readonly === true) {
    props["data-mm-readonly"] = "true";
  }

  const preloadNode = {
    type: "paragraph",
    data: {
      hName: "link",
      hProperties: {
        rel: "preload",
        href: assetUrl,
        as: "fetch",
        crossOrigin: "anonymous",
      },
      hChildren: [],
    },
    children: [],
  };

  const embedNode = {
    type: "paragraph",
    data: {
      hName: "div",
      hProperties: props,
      hChildren: [
        h(
          "div",
          { className: "folio-mm-ph", role: "img", "aria-label": "Mind Map" },
          h("span", { className: "folio-mm-ph-spinner", "aria-hidden": "true" }),
          h("span", { className: "folio-mm-ph-text" }, placeholder)
        ),
      ],
    },
    children: [],
  };

  return [preloadNode, embedNode];
}

function buildMindMapErrorMdastNode(message: string): unknown {
  return {
    type: "paragraph",
    data: {
      hName: "div",
      hProperties: {
        className: "folio-mm-error not-content",
        role: "alert",
      },
      hChildren: [
        h("p", { className: "folio-mm-error-title" }, "Failed to load Mind Map"),
        h("p", { className: "folio-mm-error-msg" }, message),
      ],
    },
    children: [],
  };
}

function parseMeta(meta: string): ParsedMeta {
  const out: ParsedMeta = {};
  if (!meta.trim()) return out;

  const kvRe = /([A-Za-z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = kvRe.exec(meta)) !== null) {
    const key = match[1];
    const value = match[2] ?? match[3] ?? match[4];

    if (key === "src" && value !== undefined) {
      out.src = value;
    } else if (key === "structure" && value !== undefined) {
      if (!isValidStructure(value)) {
        throw new Error(`Unsupported mindmap structure: ${value}`);
      }
      out.structure = value;
    } else if (key === "theme" && value !== undefined) {
      if (!isValidTheme(value)) {
        throw new Error(`Unsupported mindmap theme: ${value}`);
      }
      out.theme = value;
    } else if (key === "expand" && value !== undefined) {
      const level = Number.parseInt(value, 10);
      if (!Number.isFinite(level) || level < 0) {
        throw new Error(`Invalid expand level: ${value}`);
      }
      out.expandLevel = level;
    } else if (key === "height" && value !== undefined) {
      out.height = value;
    } else if (key === "readonly") {
      out.readonly = value === undefined ? true : value !== "false" && value !== "0";
    }
  }
  return out;
}

async function transformChildrenAsync(
  parent: Record<string, unknown>,
  opts: { placeholder: string; rootDir?: string; baseUrl?: string }
): Promise<void> {
  if (!Array.isArray(parent.children)) return;
  const nextChildren: unknown[] = [];

  for (const child of parent.children as unknown[]) {
    if (child && typeof child === "object") {
      const n = child as Record<string, unknown>;
      if (n.type === "code" && String(n.lang ?? "").toLowerCase() === MINDMAP_LANG) {
        try {
          const meta = parseMeta(String(n.meta ?? ""));
          const doc = await resolveMindMapDocumentAsync({
            src: meta.src,
            markdown: String(n.value ?? ""),
            structure: meta.structure,
            theme: meta.theme,
            rootDir: opts.rootDir,
          });
          nextChildren.push(
            ...buildMindMapMdastNodes(doc, {
              expandLevel: meta.expandLevel,
              height: meta.height,
              readonly: meta.readonly,
              placeholder: opts.placeholder,
              sourceHint: meta.src,
              baseUrl: opts.baseUrl,
            })
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          nextChildren.push(buildMindMapErrorMdastNode(msg));
        }
        continue;
      }
      await transformChildrenAsync(n, opts);
    }
    nextChildren.push(child);
  }

  parent.children = nextChildren;
}

export function remarkMindmap(
  options: RemarkMindmapOptions = {}
): (tree: unknown) => Promise<void> {
  const placeholder = options.placeholder ?? "Loading mind map…";
  return async tree => {
    await transformChildrenAsync(tree as Record<string, unknown>, {
      placeholder,
      rootDir: options.rootDir,
      baseUrl: options.baseUrl,
    });
  };
}

export default remarkMindmap;
