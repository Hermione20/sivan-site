/**
 * Markdown outline parser (zero DOM / Node fs dependencies).
 *
 * Shared by the browser importer, Node CLI (`scripts/convert-mindmap.mjs`),
 * and Remark plugin (`remark-mindmap.ts`).
 *
 * Supports headings, indented lists, inline style JSON, `[^id]` anchors,
 * notes (`note::`, `<!-- note: ... -->`), formulas (`formula:: ...`),
 * fenced code blocks attached to the preceding node, summaries (`}:2 Label`),
 * and cross-node relations (`> [^from] >-label-> [^to]`).
 */

import { sanitizeHref, sanitizeImageSrc } from "../sanitize.js";
import type {
  MindMapDocument,
  MindMapNode,
  MindMapRelation,
  MindMapStructure,
  MindMapSummary,
  MindMapThemeId,
  NodeStyle,
} from "../types.js";

export interface ParseMarkdownDefaults {
  structure?: MindMapStructure;
  theme?: MindMapThemeId;
  title?: string;
}

interface ParsedMetadata {
  topic: string;
  explicitId?: string;
  style?: NodeStyle;
  hyperlink?: string;
  image?: { src: string; alt?: string };
  inlineNote?: string;
}

const STYLE_KEYS = new Set<keyof NodeStyle>([
  "color",
  "background",
  "borderColor",
  "borderStyle",
  "shape",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "textDecoration",
  "branchColor",
]);

function parseNodeTextMetadata(rawText: string): ParsedMetadata {
  let text = rawText.trim();
  let explicitId: string | undefined;
  let style: NodeStyle | undefined;
  let hyperlink: string | undefined;
  let image: { src: string; alt?: string } | undefined;
  let inlineNote: string | undefined;

  const inlineCommentMatch = text.match(/<!--\s*note:\s*([\s\S]*?)\s*-->\s*$/i);
  if (inlineCommentMatch) {
    inlineNote = inlineCommentMatch[1].trim();
    text = text.slice(0, inlineCommentMatch.index).trim();
  }

  let changed = true;
  while (changed) {
    changed = false;
    const anchorAtEnd = text.match(/\s*\[\^([^\]]+)\]\s*$/);
    if (anchorAtEnd) {
      explicitId = anchorAtEnd[1].trim();
      text = text.slice(0, anchorAtEnd.index).trim();
      changed = true;
      continue;
    }

    if (text.endsWith("}")) {
      const braceStart = findTrailingJsonStart(text);
      if (braceStart !== -1) {
        const candidate = text.slice(braceStart);
        try {
          const parsed = JSON.parse(candidate) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const picked = pickNodeStyle(parsed as Record<string, unknown>);
            if (picked) {
              style = { ...picked, ...style };
              text = text.slice(0, braceStart).trim();
              changed = true;
            }
          }
        } catch {
          // Keep invalid JSON literal as normal topic text
        }
      }
    }
  }

  if (!explicitId) {
    const midAnchor = text.match(/\[\^([^\]]+)\]/);
    if (midAnchor) {
      explicitId = midAnchor[1].trim();
      text = text
        .replace(midAnchor[0], "")
        .replace(/\s{2,}/g, " ")
        .trim();
    }
  }

  const imgMatch = text.match(/!\[([^\]]*)\]\(([^)\s]+)\)/);
  if (imgMatch) {
    const safeSrc = sanitizeImageSrc(imgMatch[2].trim());
    if (safeSrc) {
      image = {
        src: safeSrc,
        alt: imgMatch[1].trim() || undefined,
      };
    }
    const stripped = text.replace(imgMatch[0], "").trim();
    text = stripped || imgMatch[1].trim() || "Image";
  }

  const linkMatch = text.match(/(?<!!)\[([^\]^][^\]]*)\]\(([^)\s]+)\)/);
  if (linkMatch) {
    const safeHref = sanitizeHref(linkMatch[2].trim());
    if (safeHref) {
      hyperlink = safeHref;
    }
    text = text.replace(linkMatch[0], linkMatch[1]).trim();
  }

  return {
    topic: text,
    explicitId,
    style,
    hyperlink,
    image,
    inlineNote,
  };
}

function findTrailingJsonStart(text: string): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "}") {
      depth += 1;
    } else if (ch === "{") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function pickNodeStyle(raw: Record<string, unknown>): NodeStyle | undefined {
  const result: NodeStyle = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(raw)) {
    if (!STYLE_KEYS.has(k as keyof NodeStyle)) continue;
    if (k === "fontSize" && typeof v === "number") {
      result.fontSize = v;
      hasAny = true;
    } else if (typeof v === "string") {
      (result as Record<string, unknown>)[k] = v;
      hasAny = true;
    }
  }
  return hasAny ? result : undefined;
}

function measureIndent(leadingWs: string): number {
  let width = 0;
  for (const ch of leadingWs) {
    width += ch === "\t" ? 2 : 1;
  }
  return width;
}

function stripFrontmatter(markdown: string): {
  body: string;
  meta: ParseMarkdownDefaults;
} {
  const norm = markdown.replace(/\r\n?/g, "\n");
  const match = norm.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) {
    return { body: norm, meta: {} };
  }
  const meta: ParseMarkdownDefaults = {};
  for (const line of match[1].split("\n")) {
    const kv = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.+?)\s*$/);
    if (!kv) continue;
    const key = kv[1];
    const val = kv[2].replace(/^["']|["']$/g, "");
    if (key === "title" && val) meta.title = val;
    if (key === "structure" && val) meta.structure = val as MindMapStructure;
    if (key === "theme" && val) meta.theme = val as MindMapThemeId;
  }
  return { body: norm.slice(match[0].length), meta };
}

function appendNote(node: MindMapNode, noteText: string): void {
  const clean = noteText.trim();
  if (!clean) return;
  node.note = node.note ? `${node.note}\n${clean}` : clean;
}

/** Parses a Markdown outline into a `MindMapDocument`. */
export function parseMarkdownOutline(
  markdown: string,
  defaults?: ParseMarkdownDefaults
): MindMapDocument {
  const { body, meta } = stripFrontmatter(markdown);
  const lines = body.split("\n");

  const usedIds = new Set<string>();
  let autoIdSeq = 0;
  const allocId = (preferred?: string): string => {
    if (preferred && !usedIds.has(preferred)) {
      usedIds.add(preferred);
      return preferred;
    }
    let next = "";
    do {
      autoIdSeq += 1;
      next = `n-${autoIdSeq}`;
    } while (usedIds.has(next));
    usedIds.add(next);
    return next;
  };

  const topNodes: MindMapNode[] = [];
  const headingStack: Array<{ level: number; node: MindMapNode }> = [];
  const listStack: Array<{ indent: number; node: MindMapNode }> = [];
  const relations: MindMapRelation[] = [];
  const pendingSummaries: Array<{
    parentNode: MindMapNode | null;
    count: number | null;
    endIndex: number;
    label: string;
  }> = [];

  const lastSummaryEndMap = new WeakMap<object, number>();
  const topSummaryKey = {};

  let lastNode: MindMapNode | null = null;
  let parentOfLastNode: MindMapNode | null = null;
  let relSeq = 0;
  let inMultilineComment = false;
  let multilineCommentBuf: string[] = [];
  let multilineCommentTarget: MindMapNode | null = null;

  // Fenced code block attached to preceding node
  let inCodeFence = false;
  let codeFenceIndent = 0;
  let codeFenceLang = "";
  let codeFenceTitle: string | undefined;
  let codeFenceBuf: string[] = [];
  let codeFenceTarget: MindMapNode | null = null;

  const getChildrenArray = (parent: MindMapNode | null): MindMapNode[] => {
    if (!parent) return topNodes;
    if (!parent.children) parent.children = [];
    return parent.children;
  };

  const buildNode = (rawText: string): MindMapNode => {
    const parsed = parseNodeTextMetadata(rawText);
    const node: MindMapNode = {
      id: allocId(parsed.explicitId),
      topic: parsed.topic || "Untitled",
      expanded: true,
    };
    if (parsed.style) node.style = parsed.style;
    if (parsed.hyperlink) node.hyperlink = parsed.hyperlink;
    if (parsed.image) node.image = parsed.image;
    if (parsed.inlineNote) node.note = parsed.inlineNote;
    return node;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (inCodeFence) {
      if (/^```+\s*$/.test(trimmed)) {
        if (codeFenceTarget && codeFenceBuf.length > 0) {
          codeFenceTarget.code = {
            code: codeFenceBuf.join("\n"),
            lang: codeFenceLang || undefined,
            title: codeFenceTitle,
            lineNumbers: true,
          };
        }
        inCodeFence = false;
        codeFenceLang = "";
        codeFenceTitle = undefined;
        codeFenceBuf = [];
        codeFenceTarget = null;
      } else {
        // Strip leading indentation matching fence indent
        const stripped =
          codeFenceIndent > 0 && rawLine.length >= codeFenceIndent
            ? rawLine.replace(new RegExp(`^[ ]{0,${codeFenceIndent}}`), "")
            : rawLine;
        codeFenceBuf.push(stripped);
      }
      continue;
    }

    const fenceOpen = rawLine.match(/^([ \t]*)```([a-zA-Z0-9_+#.-]*)(?:\s+(.*))?$/);
    if (fenceOpen) {
      inCodeFence = true;
      codeFenceIndent = measureIndent(fenceOpen[1]);
      codeFenceLang = fenceOpen[2]?.trim() ?? "";
      const metaPart = fenceOpen[3]?.trim() ?? "";
      const titleMatch = metaPart.match(/title=["']([^"']+)["']/);
      codeFenceTitle = titleMatch ? titleMatch[1] : undefined;
      codeFenceBuf = [];
      codeFenceTarget = lastNode;
      continue;
    }

    if (inMultilineComment) {
      const endIdx = rawLine.indexOf("-->");
      if (endIdx !== -1) {
        multilineCommentBuf.push(rawLine.slice(0, endIdx).trim());
        if (multilineCommentTarget) {
          appendNote(multilineCommentTarget, multilineCommentBuf.join("\n"));
        }
        inMultilineComment = false;
        multilineCommentBuf = [];
        multilineCommentTarget = null;
      } else {
        multilineCommentBuf.push(trimmed);
      }
      continue;
    }

    if (!trimmed) continue;

    // 1. Relation line: `> [^from] <-label-> [^to]` or `> [^from] >-label-> [^to]`
    const relMatch = trimmed.match(
      /^>\s*\[\^([^\]]+)\]\s*(<-([^>]*)->|>-([^>]*)->)\s*\[\^([^\]]+)\]\s*$/
    );
    if (relMatch) {
      relSeq += 1;
      const fromId = relMatch[1].trim();
      const arrow = relMatch[2];
      const bidirectional = arrow.startsWith("<-");
      const label = (bidirectional ? relMatch[3] : relMatch[4])?.trim();
      const toId = relMatch[5].trim();
      const rel: MindMapRelation = {
        id: `rel-${relSeq}`,
        from: fromId,
        to: toId,
        bidirectional,
      };
      if (label) rel.label = label;
      relations.push(rel);
      continue;
    }

    // 2. Formula line attached to lastNode: `formula:: E = mc^2`
    const formulaMatch = trimmed.match(/^formula::\s*(.+)$/i);
    if (formulaMatch) {
      if (lastNode) {
        lastNode.formula = {
          tex: formulaMatch[1].trim(),
          displayMode: true,
        };
      }
      continue;
    }

    // 3. Note lines: `<!-- note: ... -->` or `note:: ...`
    const singleCommentMatch = trimmed.match(/^<!--\s*note:\s*([\s\S]*?)\s*-->$/i);
    if (singleCommentMatch) {
      if (lastNode) {
        appendNote(lastNode, singleCommentMatch[1]);
      }
      continue;
    }
    const openCommentMatch = trimmed.match(/^<!--\s*note:\s*(.*)$/i);
    if (openCommentMatch) {
      inMultilineComment = true;
      multilineCommentTarget = lastNode;
      multilineCommentBuf = openCommentMatch[1] ? [openCommentMatch[1]] : [];
      continue;
    }
    const noteLineMatch = trimmed.match(/^note::\s*(.+)$/i);
    if (noteLineMatch) {
      if (lastNode) {
        appendNote(lastNode, noteLineMatch[1]);
      }
      continue;
    }

    // 4. Summary line: `}:2 Label` or `} Label`
    const summaryMatch = rawLine.match(/^([ \t]*)\}(?::(\d+))?\s+(.+?)\s*$/);
    if (summaryMatch) {
      const indent = measureIndent(summaryMatch[1]);
      const count = summaryMatch[2] ? Number.parseInt(summaryMatch[2], 10) : null;
      const label = summaryMatch[3].trim();

      let targetParent: MindMapNode | null = null;
      if (listStack.length > 0) {
        while (listStack.length > 0 && listStack[listStack.length - 1].indent >= indent) {
          listStack.pop();
        }
        targetParent =
          listStack[listStack.length - 1]?.node ??
          headingStack[headingStack.length - 1]?.node ??
          null;
      } else {
        targetParent = parentOfLastNode;
      }

      const siblings = getChildrenArray(targetParent);
      if (siblings.length > 0) {
        pendingSummaries.push({
          parentNode: targetParent,
          count,
          endIndex: siblings.length - 1,
          label,
        });
      }
      continue;
    }

    // 5. Heading node `#`..`######`
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const node = buildNode(headingMatch[2]);
      listStack.length = 0;

      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      const parent = headingStack.length > 0 ? headingStack[headingStack.length - 1].node : null;
      getChildrenArray(parent).push(node);
      headingStack.push({ level, node });
      parentOfLastNode = parent;
      lastNode = node;
      continue;
    }

    // 6. Indented list node `-` / `*` / `+`
    const listMatch = rawLine.match(/^([ \t]*)[-*+]\s+(.+)$/);
    if (listMatch) {
      const indent = measureIndent(listMatch[1]);
      const node = buildNode(listMatch[2]);

      while (listStack.length > 0 && listStack[listStack.length - 1].indent >= indent) {
        listStack.pop();
      }
      const parent =
        listStack.length > 0
          ? listStack[listStack.length - 1].node
          : headingStack.length > 0
            ? headingStack[headingStack.length - 1].node
            : null;
      getChildrenArray(parent).push(node);
      listStack.push({ indent, node });
      parentOfLastNode = parent;
      lastNode = node;
      continue;
    }
  }

  let root: MindMapNode;
  if (topNodes.length === 1) {
    root = topNodes[0];
  } else {
    const syntheticId = allocId("root");
    root = {
      id: syntheticId,
      topic: defaults?.title ?? meta.title ?? "Mind Map",
      expanded: true,
      children: topNodes,
    };
  }

  const summaries: MindMapSummary[] = [];
  pendingSummaries.forEach((ps, idx) => {
    const parentObj = ps.parentNode ?? root;
    const keyObj = ps.parentNode ?? topSummaryKey;
    const prevEnd = lastSummaryEndMap.get(keyObj);
    const start =
      ps.count !== null && ps.count > 0
        ? Math.max(0, ps.endIndex - ps.count + 1)
        : prevEnd !== undefined
          ? Math.min(ps.endIndex, prevEnd + 1)
          : 0;
    lastSummaryEndMap.set(keyObj, ps.endIndex);
    summaries.push({
      id: `sum-${idx + 1}`,
      parentId: parentObj.id,
      start,
      end: ps.endIndex,
      label: ps.label,
    });
  });

  const doc: MindMapDocument = {
    format: "folio-mindmap-v1",
    title: defaults?.title ?? meta.title ?? root.topic,
    structure: defaults?.structure ?? meta.structure ?? "mindmap",
    theme: defaults?.theme ?? meta.theme ?? "auto",
    root,
  };

  if (relations.length > 0) doc.relations = relations;
  if (summaries.length > 0) doc.summaries = summaries;

  return doc;
}
