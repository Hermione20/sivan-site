/**
 * Post-build inline SVG optimizer for prose content in `dist/`.
 *
 * Requires optional peer dependency `svgo`. When `svgo` is not installed,
 * logs an actionable warning and skips optimization cleanly.
 *
 * Safety invariants:
 * - `cleanupIds: false` preserves `aria-labelledby` references on diagrams.
 * - `removeDesc: false` preserves accessible `<desc>` annotations.
 * - Skips `<script>` / `<style>`, `data-svg-keep`, and KaTeX formula SVGs.
 * - Only scans prose containers (`.sl-markdown-content` and print `#article`).
 */

import fs from "node:fs/promises";
import path from "node:path";

export interface BuildLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface OptimizeSvgStats {
  files: number;
  blocks: number;
  savedBytes: number;
}

const MIN_BYTES = 120;

const SVGO_CONFIG = {
  multipass: true,
  plugins: [
    {
      name: "preset-default",
      params: { overrides: { cleanupIds: false, removeDesc: false } },
    },
  ],
};

async function collectHtml(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (current: string): Promise<void> => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && entry.name.endsWith(".html")) out.push(full);
    }
  };
  await walk(dir);
  return out;
}

function maskedRanges(html: string): [number, number][] {
  const ranges: [number, number][] = [];
  const push = (re: RegExp) => {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(html))) ranges.push([match.index, match.index + match[0].length]);
  };
  push(/<script\b[\s\S]*?<\/script>/gi);
  push(/<style\b[\s\S]*?<\/style>/gi);
  ranges.sort((a, b) => a[0] - b[0]);
  return ranges;
}

function isMasked(ranges: [number, number][], offset: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const [start, end] = ranges[mid];
    if (offset < start) high = mid - 1;
    else if (offset >= end) low = mid + 1;
    else return true;
  }
  return false;
}

function isFormulaSvg(attrs: string): boolean {
  return (
    /(?:width|height)="[\d.]+em"/.test(attrs) ||
    attrs.includes('preserveAspectRatio="xMinYMin') ||
    attrs.includes('class="katex')
  );
}

function contentStart(html: string): number {
  const a = html.indexOf('<div class="sl-markdown-content');
  const b = html.indexOf('id="article"');
  const starts = [a, b].filter(i => i >= 0);
  return starts.length ? Math.min(...starts) : -1;
}

export async function optimizeDistSvg(
  distDir: string,
  logger?: BuildLogger
): Promise<OptimizeSvgStats> {
  type SvgoOptimize = (input: string, config: Record<string, unknown>) => { data: string };
  let optimize: SvgoOptimize;
  try {
    const svgoModule = (await import("svgo" as string)) as { optimize?: SvgoOptimize };
    if (typeof svgoModule.optimize !== "function") {
      throw new Error("svgo.optimize unavailable");
    }
    optimize = svgoModule.optimize;
  } catch {
    logger?.warn(
      '[starlight-theme-folio] Skipping SVG optimization: optional peer "svgo" is not installed.'
    );
    return { files: 0, blocks: 0, savedBytes: 0 };
  }

  let files: string[];
  try {
    files = await collectHtml(distDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { files: 0, blocks: 0, savedBytes: 0 };
    }
    throw error;
  }

  const optimizeHtml = (html: string): { html: string; saved: number; count: number } => {
    const start = contentStart(html);
    if (start < 0) return { html, saved: 0, count: 0 };
    const ranges = maskedRanges(html);
    const edits: { start: number; end: number; replacement: string }[] = [];
    let cursor = start;
    while ((cursor = html.indexOf("<svg", cursor)) !== -1) {
      const openEnd = html.indexOf(">", cursor);
      if (openEnd === -1) break;
      const closeStart = html.indexOf("</svg>", openEnd);
      if (closeStart === -1) break;
      const end = closeStart + "</svg>".length;
      const block = html.slice(cursor, end);
      const attrs = html.slice(cursor + 4, openEnd);

      if (
        !isMasked(ranges, cursor) &&
        block.length >= MIN_BYTES &&
        !attrs.includes("data-svg-keep") &&
        !isFormulaSvg(attrs)
      ) {
        try {
          const result = optimize(block, { ...SVGO_CONFIG, path: "inline.svg" });
          if (result.data.length < block.length) {
            edits.push({ start: cursor, end, replacement: result.data });
          }
        } catch {
          // Strict XML parse failure (HTML boolean attributes, etc.): preserve verbatim
        }
      }
      cursor = end;
    }
    if (!edits.length) return { html, saved: 0, count: 0 };

    let next = html;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      next = next.slice(0, edit.start) + edit.replacement + next.slice(edit.end);
    }
    const saved = edits.reduce((sum, e) => sum + (e.end - e.start - e.replacement.length), 0);
    return { html: next, saved, count: edits.length };
  };

  let savedBytes = 0;
  let blocks = 0;
  let changedFiles = 0;

  const limit = 4;
  let index = 0;
  const workers = Array.from({ length: limit }, async () => {
    while (index < files.length) {
      const file = files[index++];
      const html = await fs.readFile(file, "utf8");
      if (!html.includes("<svg")) continue;
      const result = optimizeHtml(html);
      if (!result.count) continue;
      await fs.writeFile(file, result.html);
      savedBytes += result.saved;
      blocks += result.count;
      changedFiles += 1;
    }
  });
  await Promise.all(workers);

  logger?.info(
    `[starlight-theme-folio] Optimized ${blocks} inline SVGs across ${changedFiles} pages (saved ${(savedBytes / 1024).toFixed(1)} KB).`
  );

  return { files: changedFiles, blocks, savedBytes };
}
