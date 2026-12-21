import fs from "node:fs";
import path from "node:path";

const mindmapFormulaCache = new Map<string, { mtimeMs: number; hasFormula: boolean }>();

function mindmapJsonContainsFormula(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  const dir = path.resolve(process.cwd(), "src", "content", "mindmaps");
  const rel = trimmed.endsWith(".json") ? trimmed : `${trimmed}.json`;
  const resolved = path.resolve(dir, rel);
  if (!resolved.startsWith(`${dir}${path.sep}`)) return false;
  try {
    const stat = fs.statSync(resolved);
    const cached = mindmapFormulaCache.get(resolved);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.hasFormula;
    }
    const text = fs.readFileSync(resolved, "utf8");
    const hasFormula = /"formula"\s*:\s*\{/.test(text);
    mindmapFormulaCache.set(resolved, { mtimeMs: stat.mtimeMs, hasFormula });
    return hasFormula;
  } catch {
    return false;
  }
}

function bodyReferencesFormulaMindmap(raw: string): boolean {
  if (/^\s*formula::/im.test(raw)) return true;
  if (/"formula"\s*:\s*\{/.test(raw)) return true;
  const srcRe =
    /(?:```mindmap[^\n]*\bsrc=|<MindMap\b[^>]*\bsrc=)(?:"([^"]+)"|'([^']+)'|([^\s/>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = srcRe.exec(raw)) !== null) {
    const src = match[1] ?? match[2] ?? match[3] ?? "";
    if (src && mindmapJsonContainsFormula(src)) return true;
  }
  return false;
}

/**
 * Detects whether a document or print page needs the KaTeX / MathML stylesheet.
 *
 * Checks rendered HTML for `.katex` / `<math` markup first, scans referenced MindMap
 * sources for formula nodes, and falls back to scanning raw Markdown/MDX for unescaped `$`.
 */
export function needsKatexStylesheet(
  renderedOrRaw: string,
  body?: string,
  filePath?: string
): boolean {
  if (renderedOrRaw.includes('class="katex"') || renderedOrRaw.includes("<math")) return true;
  if (bodyReferencesFormulaMindmap(renderedOrRaw)) return true;
  if (!body) return false;
  const isMdx = Boolean(filePath?.endsWith(".mdx"));
  if (!isMdx && process.env.CONTENT_DEFER !== "1") return false;
  const proseOnly = body.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, "").replace(/`+[^`\n]*`+/g, "");
  return /(?<!\\)\$/.test(proseOnly);
}

/**
 * Detects whether a document or print page needs the MindMap stylesheet (`mindmap.css`).
 */
export function needsMindmapStylesheet(renderedOrRaw: string): boolean {
  return /(?:data-folio-mindmap|data-bu-mindmap|<MindMap\b|```mindmap\b)/.test(renderedOrRaw);
}
