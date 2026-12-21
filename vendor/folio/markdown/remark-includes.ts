/**
 * Remark plugin: build-time file fragment inclusion (`<!-- @include: ./file.ts{10-25} -->` or `#region`).
 *
 * Security: resolves relative paths strictly inside `rootDir`; directory traversal outside the project throws.
 */

import fs from "node:fs";
import path from "node:path";

export interface RemarkIncludesOptions {
  rootDir?: string;
}

type MdastNode = {
  type?: string;
  value?: string;
  lang?: string | null;
  children?: MdastNode[];
};

const INCLUDE_RE = /^\s*<!--\s*@include:\s*([^\s>]+?)\s*-->\s*$/;

function parseSpec(spec: string): {
  filePart: string;
  region?: string;
  range?: [number, number];
} {
  let filePart = spec;
  let region: string | undefined;
  let range: [number, number] | undefined;

  const rangeMatch = filePart.match(/\{(\d+)?-(\d+)?\}$/);
  if (rangeMatch) {
    filePart = filePart.slice(0, rangeMatch.index);
    const start = rangeMatch[1] ? Number.parseInt(rangeMatch[1], 10) : 1;
    const end = rangeMatch[2] ? Number.parseInt(rangeMatch[2], 10) : Number.POSITIVE_INFINITY;
    range = [Math.max(1, start), end];
  }

  const hashIdx = filePart.indexOf("#");
  if (hashIdx >= 0) {
    region = filePart.slice(hashIdx + 1);
    filePart = filePart.slice(0, hashIdx);
  }

  return { filePart, region, range };
}

function extractRegion(content: string, regionName: string): string {
  const lines = content.split(/\r?\n/);
  const startRe = new RegExp(`#region\\s+${regionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  const endRe = /#endregion\b/;
  const out: string[] = [];
  let inside = false;
  for (const line of lines) {
    if (!inside) {
      if (startRe.test(line)) inside = true;
      continue;
    }
    if (endRe.test(line)) break;
    out.push(line);
  }
  return out.join("\n");
}

function extractLines(content: string, range: [number, number]): string {
  const lines = content.split(/\r?\n/);
  const start = Math.max(0, range[0] - 1);
  const end = Number.isFinite(range[1]) ? range[1] : lines.length;
  return lines.slice(start, end).join("\n");
}

function langFromExt(filePath: string): string | null {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  if (!ext || ext === "md" || ext === "mdx" || ext === "txt") return null;
  return ext;
}

export function remarkIncludes(options: RemarkIncludesOptions = {}) {
  const rootDir = path.resolve(options.rootDir ?? process.cwd());

  return function transform(tree: MdastNode, file?: { path?: string; history?: string[] }) {
    const sourcePath = file?.path ?? file?.history?.[0];
    const baseDir = sourcePath ? path.dirname(sourcePath) : rootDir;

    function visit(node: MdastNode): void {
      if (!Array.isArray(node.children)) return;
      const next: MdastNode[] = [];
      for (const child of node.children) {
        if (child.type === "html" && typeof child.value === "string") {
          const m = child.value.match(INCLUDE_RE);
          if (m) {
            const { filePart, region, range } = parseSpec(m[1]);
            const resolved = path.resolve(baseDir, filePart);
            const relToRoot = path.relative(rootDir, resolved);
            if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) {
              throw new Error(
                `[starlight-theme-folio] @include target "${filePart}" resolves outside workspace root (${rootDir}).`
              );
            }
            if (!fs.existsSync(resolved)) {
              throw new Error(
                `[starlight-theme-folio] @include target "${filePart}" not found (referenced from ${sourcePath ?? "unknown"}).`
              );
            }
            let text = fs.readFileSync(resolved, "utf8");
            if (region) text = extractRegion(text, region);
            if (range) text = extractLines(text, range);
            text = text.replace(/\n$/, "");

            const lang = langFromExt(resolved);
            if (lang) {
              next.push({ type: "code", lang, value: text });
            } else {
              next.push({
                type: "paragraph",
                children: [{ type: "text", value: text }],
              });
            }
            continue;
          }
        }
        visit(child);
        next.push(child);
      }
      node.children = next;
    }

    visit(tree);
  };
}

export default remarkIncludes;
