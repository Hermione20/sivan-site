/**
 * Multi-format MindMap import parsers.
 *
 * Supports:
 * - JSON (`folio-mindmap-v1`, `brushup-mindmap-v1`, Mind Elixir `MindElixirData`)
 * - Markdown outlines (`.md` / `.markdown`)
 * - XMind (`.xmind` — Zen JSON & XMind 8 XML)
 * - FreeMind (`.mm`) & Freeplane (`.mm`)
 * - MindManager (`.mmap`)
 * - OPML (`.opml`)
 * - draw.io (`.drawio` / mxGraph XML)
 *
 * Security hardening:
 * - ZIP archives (`.xmind` / `.mmap`) use `safeUnzip` (32 MB / 2,000-entry ZIP bomb guard).
 * - All imported `hyperlink`, `image.src`, and `formula.mathml` values are strictly sanitized.
 * - `nestedMap` depth is capped to `< 2` to prevent infinite recursion DoS.
 */

import { strFromU8, strToU8 } from "fflate";
import { safeUnzip, sanitizeHref, sanitizeImageSrc, sanitizeMathMl } from "../sanitize.js";
import type {
  MindMapBoundary,
  MindMapDocument,
  MindMapNode,
  MindMapRelation,
  MindMapStructure,
  MindMapSummary,
  MindMapThemeId,
  NodeStyle,
} from "../types.js";
import { parseMarkdownOutline } from "./markdown.js";
import {
  findChild,
  findChildren,
  getAttr,
  getInnerText,
  matchTag,
  parseXml,
  type XmlNode,
} from "./xml-adapter.js";

const VALID_STRUCTURES = new Set<MindMapStructure>([
  "mindmap",
  "logic-right",
  "logic-left",
  "org-down",
  "org-up",
  "tree-right",
  "tree-left",
  "timeline-h",
  "timeline-v",
  "fishbone-left",
  "fishbone-right",
  "brace-right",
  "brace-left",
  "radial",
]);

const VALID_THEMES = new Set<MindMapThemeId>([
  "auto",
  "classic",
  "fresh",
  "business",
  "rainbow",
  "sketch",
  "night",
]);

const REJECTED_MEDIA_EXTS = new Set(["png", "jpg", "jpeg", "svg", "pdf", "webp", "gif"]);

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function guessMimeFromPath(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "svg") return "image/svg+xml";
  return "application/octet-stream";
}

function createIdAlloc(prefix = "n"): (preferred?: string) => string {
  const used = new Set<string>();
  let seq = 0;
  return (preferred?: string): string => {
    if (preferred && !used.has(preferred)) {
      used.add(preferred);
      return preferred;
    }
    let candidate = "";
    do {
      seq += 1;
      candidate = `${prefix}-${seq}`;
    } while (used.has(candidate));
    used.add(candidate);
    return candidate;
  };
}

function normalizeStructure(raw: unknown): MindMapStructure {
  if (typeof raw === "string" && VALID_STRUCTURES.has(raw as MindMapStructure)) {
    return raw as MindMapStructure;
  }
  return "mindmap";
}

function normalizeTheme(raw: unknown): MindMapThemeId {
  if (typeof raw === "string" && VALID_THEMES.has(raw as MindMapThemeId)) {
    return raw as MindMapThemeId;
  }
  return "auto";
}

function parseFontSize(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const n = Number.parseFloat(raw.replace(/px|pt/i, "").trim());
    if (Number.isFinite(n) && n > 0) return n;
  }
  return undefined;
}

function parseRangeTuple(range: string | undefined): [number, number] | null {
  if (!range) return null;
  const m = range.match(/\(?\s*(\d+)\s*,\s*(\d+)\s*\)?/);
  if (!m) return null;
  const start = Number.parseInt(m[1], 10);
  const end = Number.parseInt(m[2], 10);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return [Math.min(start, end), Math.max(start, end)];
}

/** Recursively sanitizes hyperlinks, image sources, MathML, and nestedMap depth on any MindMapNode tree. */
function sanitizeMindMapTree(node: MindMapNode, nestDepth = 0): MindMapNode {
  if (node.hyperlink) {
    const safe = sanitizeHref(node.hyperlink);
    if (safe) node.hyperlink = safe;
    else delete node.hyperlink;
  }
  if (node.image?.src) {
    const safeSrc = sanitizeImageSrc(node.image.src);
    if (safeSrc) node.image.src = safeSrc;
    else delete node.image;
  }
  if (node.formula?.mathml) {
    node.formula.mathml = sanitizeMathMl(node.formula.mathml);
  }
  if (node.nestedMap?.doc) {
    if (nestDepth >= 1) {
      delete node.nestedMap;
    } else {
      sanitizeDocument(node.nestedMap.doc, nestDepth + 1);
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      sanitizeMindMapTree(child, nestDepth);
    }
  }
  return node;
}

function sanitizeDocument(doc: MindMapDocument, nestDepth = 0): MindMapDocument {
  sanitizeMindMapTree(doc.root, nestDepth);
  if (Array.isArray(doc.floatingNodes)) {
    for (const fn of doc.floatingNodes) {
      sanitizeMindMapTree(fn, nestDepth);
    }
  }
  return doc;
}

// ============================================================================
// 1. JSON (folio-mindmap-v1 / brushup-mindmap-v1 / MindElixirData)
// ============================================================================

function convertMindElixirNode(
  raw: Record<string, unknown>,
  allocId: (p?: string) => string
): MindMapNode {
  const id = allocId(typeof raw.id === "string" ? raw.id : undefined);
  const topic =
    typeof raw.topic === "string"
      ? raw.topic
      : typeof raw.text === "string"
        ? raw.text
        : "Untitled";

  const node: MindMapNode = {
    id,
    topic,
    expanded: raw.expanded !== false,
  };

  if (raw.direction === 0 || raw.direction === "left") {
    node.direction = "left";
  } else if (raw.direction === 1 || raw.direction === "right") {
    node.direction = "right";
  }

  if (typeof raw.note === "string" && raw.note) {
    node.note = raw.note;
  } else if (typeof raw.memo === "string" && raw.memo) {
    node.note = raw.memo;
  }

  const link =
    typeof raw.hyperlink === "string"
      ? raw.hyperlink
      : typeof raw.hyperLink === "string"
        ? raw.hyperLink
        : undefined;
  const safeHref = sanitizeHref(link);
  if (safeHref) node.hyperlink = safeHref;

  if (Array.isArray(raw.icons)) {
    const icons = raw.icons.filter((x): x is string => typeof x === "string");
    if (icons.length > 0) node.icons = icons;
  }

  if (raw.style && typeof raw.style === "object") {
    const rs = raw.style as Record<string, unknown>;
    const style: NodeStyle = {};
    if (typeof rs.color === "string") style.color = rs.color;
    if (typeof rs.background === "string") style.background = rs.background;
    if (typeof rs.borderColor === "string") style.borderColor = rs.borderColor;
    const fs = parseFontSize(rs.fontSize);
    if (fs !== undefined) style.fontSize = fs;
    if (rs.fontWeight === "bold" || rs.fontWeight === "normal") {
      style.fontWeight = rs.fontWeight;
    }
    if (rs.fontStyle === "italic" || rs.fontStyle === "normal") {
      style.fontStyle = rs.fontStyle;
    }
    if (Object.keys(style).length > 0) node.style = style;
  }

  if (raw.image && typeof raw.image === "object") {
    const img = raw.image as Record<string, unknown>;
    const rawSrc =
      typeof img.src === "string" ? img.src : typeof img.url === "string" ? img.url : "";
    const safeSrc = sanitizeImageSrc(rawSrc);
    if (safeSrc) {
      node.image = {
        src: safeSrc,
        width: typeof img.width === "number" ? img.width : undefined,
        height: typeof img.height === "number" ? img.height : undefined,
      };
    }
  }

  if (Array.isArray(raw.children) && raw.children.length > 0) {
    node.children = raw.children
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
      .map(c => convertMindElixirNode(c, allocId));
  }

  return node;
}

export function importFromJson(text: string): MindMapDocument {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`JSON parse failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Invalid JSON MindMap: root must be an object.");
  }

  const obj = data as Record<string, unknown>;

  if (obj.format === "folio-mindmap-v1" || obj.format === "brushup-mindmap-v1") {
    if (!obj.root || typeof obj.root !== "object") {
      throw new Error("MindMap document is missing a root node.");
    }
    const doc: MindMapDocument = {
      format: "folio-mindmap-v1",
      title:
        typeof obj.title === "string"
          ? obj.title
          : ((obj.root as Record<string, unknown>).topic as string | undefined),
      structure: normalizeStructure(obj.structure),
      theme: normalizeTheme(obj.theme),
      root: obj.root as MindMapNode,
    };
    if (typeof obj.id === "string") doc.id = obj.id;
    if (Array.isArray(obj.floatingNodes)) {
      doc.floatingNodes = obj.floatingNodes as MindMapDocument["floatingNodes"];
    }
    if (Array.isArray(obj.relations)) {
      doc.relations = obj.relations as MindMapRelation[];
    }
    if (Array.isArray(obj.summaries)) {
      doc.summaries = obj.summaries as MindMapSummary[];
    }
    if (Array.isArray(obj.boundaries)) {
      doc.boundaries = obj.boundaries as MindMapBoundary[];
    }
    return sanitizeDocument(doc);
  }

  if (obj.nodeData && typeof obj.nodeData === "object") {
    const allocId = createIdAlloc("me");
    const root = convertMindElixirNode(obj.nodeData as Record<string, unknown>, allocId);
    let structure: MindMapStructure = "mindmap";
    if (obj.direction === 0) structure = "logic-left";
    else if (obj.direction === 1) structure = "logic-right";

    const doc: MindMapDocument = {
      format: "folio-mindmap-v1",
      title: root.topic,
      structure,
      theme: "auto",
      root,
    };

    if (Array.isArray(obj.arrows)) {
      doc.relations = obj.arrows
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
        .map((a, idx) => ({
          id: typeof a.id === "string" ? a.id : `rel-${idx + 1}`,
          from: String(a.from ?? ""),
          to: String(a.to ?? ""),
          label: typeof a.label === "string" ? a.label : undefined,
          bidirectional: a.bidirectional === true,
          delta1:
            a.delta1 && typeof a.delta1 === "object"
              ? (a.delta1 as { x: number; y: number })
              : undefined,
          delta2:
            a.delta2 && typeof a.delta2 === "object"
              ? (a.delta2 as { x: number; y: number })
              : undefined,
        }))
        .filter(r => r.from && r.to);
    }

    if (Array.isArray(obj.summaries)) {
      doc.summaries = obj.summaries
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
        .map((s, idx) => ({
          id: typeof s.id === "string" ? s.id : `sum-${idx + 1}`,
          parentId: String(s.parentId ?? s.parent ?? root.id),
          start: typeof s.start === "number" ? s.start : 0,
          end: typeof s.end === "number" ? s.end : 0,
          label: typeof s.label === "string" ? s.label : "",
        }));
    }

    return sanitizeDocument(doc);
  }

  throw new Error(
    "Unrecognized JSON MindMap format (expected folio-mindmap-v1, brushup-mindmap-v1, or MindElixirData)."
  );
}

// ============================================================================
// 2. Markdown
// ============================================================================

export function importFromMarkdown(text: string): MindMapDocument {
  return sanitizeDocument(parseMarkdownOutline(text));
}

// ============================================================================
// 3. XMind (Zen content.json & XMind 8 content.xml)
// ============================================================================

const XMIND_STRUCTURE_MAP: Record<string, MindMapStructure> = {
  "org.xmind.ui.map.unbalanced": "mindmap",
  "org.xmind.ui.map": "mindmap",
  "org.xmind.ui.map.clockwise": "mindmap",
  "org.xmind.ui.logic.right": "logic-right",
  "org.xmind.ui.logic.left": "logic-left",
  "org.xmind.ui.org-chart.down": "org-down",
  "org.xmind.ui.org-chart.up": "org-up",
  "org.xmind.ui.tree.right": "tree-right",
  "org.xmind.ui.tree.left": "tree-left",
  "org.xmind.ui.fishbone.leftHeaded": "fishbone-left",
  "org.xmind.ui.fishbone.rightHeaded": "fishbone-right",
  "org.xmind.ui.timeline.horizontal": "timeline-h",
  "org.xmind.ui.timeline.vertical": "timeline-v",
};

function normalizeXMindMarker(markerId: string): string {
  if (markerId.startsWith("priority-")) {
    return `priority:${markerId.slice("priority-".length)}`;
  }
  const colonIdx = markerId.indexOf("-");
  if (colonIdx !== -1) {
    return `${markerId.slice(0, colonIdx)}:${markerId.slice(colonIdx + 1)}`;
  }
  return markerId;
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseXMindZenSheet(
  sheet: Record<string, unknown>,
  files: Record<string, Uint8Array>
): MindMapDocument {
  const allocId = createIdAlloc("xm");
  const summaries: MindMapSummary[] = [];
  const boundaries: MindMapBoundary[] = [];
  const relations: MindMapRelation[] = [];

  const convertTopic = (raw: Record<string, unknown>): MindMapNode => {
    const id = allocId(typeof raw.id === "string" ? raw.id : undefined);
    const topic = typeof raw.title === "string" ? raw.title : "Untitled";
    const node: MindMapNode = {
      id,
      topic,
      expanded: raw.branch !== "folded",
    };

    if (typeof raw.href === "string" && raw.href) {
      const safe = sanitizeHref(raw.href);
      if (safe) node.hyperlink = safe;
    }

    const notes = raw.notes as Record<string, unknown> | undefined;
    if (notes && typeof notes === "object") {
      const plain = (notes.plain as Record<string, unknown> | undefined)?.content;
      const html = (notes.realHTML as Record<string, unknown> | undefined)?.content;
      if (typeof plain === "string" && plain.trim()) {
        node.note = plain.trim();
      } else if (typeof html === "string" && html.trim()) {
        node.note = stripHtmlTags(html);
      }
    }

    if (Array.isArray(raw.markers) && raw.markers.length > 0) {
      const icons = raw.markers
        .map(m =>
          m && typeof m === "object" && typeof (m as Record<string, unknown>).markerId === "string"
            ? normalizeXMindMarker((m as Record<string, unknown>).markerId as string)
            : ""
        )
        .filter(Boolean);
      if (icons.length > 0) node.icons = icons;
    }

    const styleObj = raw.style as Record<string, unknown> | undefined;
    const props = styleObj?.properties as Record<string, unknown> | undefined;
    if (props && typeof props === "object") {
      const st: NodeStyle = {};
      if (typeof props["fo:color"] === "string") st.color = props["fo:color"];
      if (typeof props["svg:fill"] === "string") st.background = props["svg:fill"];
      if (typeof props["border-line-color"] === "string") {
        st.borderColor = props["border-line-color"];
      }
      if (typeof props["line-color"] === "string") {
        st.branchColor = props["line-color"];
      }
      if (typeof props["shape-class"] === "string") {
        const sc = props["shape-class"];
        if (sc.includes("capsule") || sc.includes("ellipse")) {
          st.shape = "pill";
        } else if (sc.includes("underline")) {
          st.shape = "underline";
        } else if (sc.includes("roundedRect")) {
          st.shape = "rounded";
        } else if (sc.includes("rect")) {
          st.shape = "rect";
        }
      }
      const fs = parseFontSize(props["fo:font-size"]);
      if (fs !== undefined) st.fontSize = fs;
      if (props["fo:font-weight"] === "bold") st.fontWeight = "bold";
      if (props["fo:font-style"] === "italic") st.fontStyle = "italic";
      if (Object.keys(st).length > 0) node.style = st;
    }

    const imgObj = raw.image as Record<string, unknown> | undefined;
    if (imgObj && typeof imgObj.src === "string") {
      let src = imgObj.src;
      if (src.startsWith("xap:")) {
        const resPath = src.slice(4).replace(/^\/+/, "");
        const resBytes = files[resPath];
        if (resBytes) {
          src = `data:${guessMimeFromPath(resPath)};base64,${uint8ToBase64(resBytes)}`;
        }
      }
      const safeSrc = sanitizeImageSrc(src);
      if (safeSrc) {
        node.image = {
          src: safeSrc,
          width: typeof imgObj.width === "number" ? imgObj.width : undefined,
          height: typeof imgObj.height === "number" ? imgObj.height : undefined,
        };
      }
    }

    const childrenObj = raw.children as Record<string, unknown> | undefined;
    if (childrenObj && Array.isArray(childrenObj.attached)) {
      node.children = childrenObj.attached
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
        .map(convertTopic);
    }

    if (Array.isArray(raw.summaries)) {
      const summaryTopicMap = new Map<string, string>();
      if (childrenObj && Array.isArray(childrenObj.summary)) {
        for (const st of childrenObj.summary) {
          if (st && typeof st === "object") {
            const stRec = st as Record<string, unknown>;
            if (typeof stRec.id === "string") {
              summaryTopicMap.set(stRec.id, typeof stRec.title === "string" ? stRec.title : "");
            }
          }
        }
      }
      for (const s of raw.summaries) {
        if (!s || typeof s !== "object") continue;
        const sRec = s as Record<string, unknown>;
        const range = parseRangeTuple(typeof sRec.range === "string" ? sRec.range : undefined);
        if (!range) continue;
        const topicId = typeof sRec.topicId === "string" ? sRec.topicId : "";
        summaries.push({
          id: typeof sRec.id === "string" ? sRec.id : `sum-${summaries.length + 1}`,
          parentId: id,
          start: range[0],
          end: range[1],
          label: summaryTopicMap.get(topicId) ?? "",
        });
      }
    }

    if (Array.isArray(raw.boundaries)) {
      for (const b of raw.boundaries) {
        if (!b || typeof b !== "object") continue;
        const bRec = b as Record<string, unknown>;
        const rangeStr = typeof bRec.range === "string" ? bRec.range : "";
        const label = typeof bRec.title === "string" ? bRec.title : undefined;
        if (rangeStr === "master") {
          boundaries.push({
            id: typeof bRec.id === "string" ? bRec.id : `bnd-${boundaries.length + 1}`,
            targetId: id,
            label,
          });
        } else {
          const range = parseRangeTuple(rangeStr);
          if (range) {
            boundaries.push({
              id: typeof bRec.id === "string" ? bRec.id : `bnd-${boundaries.length + 1}`,
              parentId: id,
              start: range[0],
              end: range[1],
              label,
            });
          }
        }
      }
    }

    return node;
  };

  const rootRaw = sheet.rootTopic as Record<string, unknown> | undefined;
  if (!rootRaw || typeof rootRaw !== "object") {
    throw new Error("XMind content.json is missing rootTopic.");
  }

  const root = convertTopic(rootRaw);
  const structureClass = typeof rootRaw.structureClass === "string" ? rootRaw.structureClass : "";
  const structure = XMIND_STRUCTURE_MAP[structureClass] ?? "mindmap";

  if (
    structure === "mindmap" &&
    Array.isArray(rootRaw.extensions) &&
    root.children &&
    root.children.length > 0
  ) {
    for (const ext of rootRaw.extensions) {
      if (!ext || typeof ext !== "object") continue;
      const extRec = ext as Record<string, unknown>;
      if (extRec.provider === "org.xmind.ui.map.unbalanced" && Array.isArray(extRec.content)) {
        const rnItem = extRec.content.find(
          (item): item is Record<string, unknown> =>
            Boolean(item && typeof item === "object") &&
            (item as Record<string, unknown>).name === "right-number"
        );
        if (rnItem && rnItem.content !== undefined) {
          const rightNum = Number.parseInt(String(rnItem.content), 10);
          if (Number.isFinite(rightNum) && rightNum >= 0) {
            root.children.forEach((child, idx) => {
              child.direction = idx < rightNum ? "right" : "left";
            });
          }
        }
      }
    }
  }

  const rootChildrenObj = rootRaw.children as Record<string, unknown> | undefined;
  const floatingNodes: MindMapDocument["floatingNodes"] = [];
  if (rootChildrenObj && Array.isArray(rootChildrenObj.detached)) {
    rootChildrenObj.detached.forEach((d, idx) => {
      if (!d || typeof d !== "object") return;
      const dRec = d as Record<string, unknown>;
      const converted = convertTopic(dRec);
      const pos = dRec.position as Record<string, unknown> | undefined;
      floatingNodes.push({
        ...converted,
        x: typeof pos?.x === "number" ? pos.x : -260 + idx * 40,
        y: typeof pos?.y === "number" ? pos.y : -180 + idx * 60,
      });
    });
  }

  if (Array.isArray(sheet.relationships)) {
    for (const r of sheet.relationships) {
      if (!r || typeof r !== "object") continue;
      const rRec = r as Record<string, unknown>;
      const from = typeof rRec.end1Id === "string" ? rRec.end1Id : "";
      const to = typeof rRec.end2Id === "string" ? rRec.end2Id : "";
      if (!from || !to) continue;
      const rStyle = rRec.style as Record<string, unknown> | undefined;
      const rProps = rStyle?.properties as Record<string, unknown> | undefined;
      const beginArrow = rProps?.["arrow-begin-class"];
      const bidirectional =
        typeof beginArrow === "string" && beginArrow !== "org.xmind.arrowShape.none";

      relations.push({
        id: typeof rRec.id === "string" ? rRec.id : `rel-${relations.length + 1}`,
        from,
        to,
        label: typeof rRec.title === "string" ? rRec.title : undefined,
        bidirectional,
      });
    }
  }

  const doc: MindMapDocument = {
    format: "folio-mindmap-v1",
    title: typeof sheet.title === "string" ? sheet.title : root.topic,
    structure,
    theme: "auto",
    root,
  };
  if (floatingNodes.length > 0) doc.floatingNodes = floatingNodes;
  if (relations.length > 0) doc.relations = relations;
  if (summaries.length > 0) doc.summaries = summaries;
  if (boundaries.length > 0) doc.boundaries = boundaries;
  return sanitizeDocument(doc);
}

function parseXMind8Xml(xmlStr: string, files: Record<string, Uint8Array>): MindMapDocument {
  const rootXml = parseXml(xmlStr);
  const sheetEl = matchTag(rootXml, "sheet") ? rootXml : findChild(rootXml, "sheet");
  if (!sheetEl) {
    throw new Error("XMind content.xml is missing <sheet>.");
  }

  const rootTopicEl = findChild(sheetEl, "topic");
  if (!rootTopicEl) {
    throw new Error("XMind content.xml is missing root <topic>.");
  }

  const allocId = createIdAlloc("xm8");
  const summaries: MindMapSummary[] = [];
  const boundaries: MindMapBoundary[] = [];
  const relations: MindMapRelation[] = [];

  const convertXmlTopic = (el: XmlNode): MindMapNode => {
    const id = allocId(getAttr(el, "id"));
    const titleEl = findChild(el, "title");
    const topic = titleEl ? titleEl.text.trim() || "Untitled" : "Untitled";
    const node: MindMapNode = {
      id,
      topic,
      expanded: getAttr(el, "branch") !== "folded",
    };

    const href = sanitizeHref(getAttr(el, "xlink:href") ?? getAttr(el, "href"));
    if (href) node.hyperlink = href;

    const notesEl = findChild(el, "notes");
    if (notesEl) {
      const plainEl = findChild(notesEl, "plain");
      const htmlEl = findChild(notesEl, "html");
      const noteText = plainEl
        ? plainEl.text.trim()
        : htmlEl
          ? getInnerText(htmlEl)
          : getInnerText(notesEl);
      if (noteText) node.note = noteText;
    }

    const markerRefsEl = findChild(el, "marker-refs");
    if (markerRefsEl) {
      const icons = findChildren(markerRefsEl, "marker-ref")
        .map(m => getAttr(m, "marker-id"))
        .filter((x): x is string => Boolean(x))
        .map(normalizeXMindMarker);
      if (icons.length > 0) node.icons = icons;
    }

    const imgEl = findChild(el, "img") ?? findChild(el, "xhtml:img");
    if (imgEl) {
      let src = getAttr(imgEl, "xhtml:src") ?? getAttr(imgEl, "src") ?? "";
      if (src.startsWith("xap:")) {
        const resPath = src.slice(4).replace(/^\/+/, "");
        const resBytes = files[resPath];
        if (resBytes) {
          src = `data:${guessMimeFromPath(resPath)};base64,${uint8ToBase64(resBytes)}`;
        }
      }
      const safeSrc = sanitizeImageSrc(src);
      if (safeSrc) node.image = { src: safeSrc };
    }

    const childrenEl = findChild(el, "children");
    const summaryTopics = new Map<string, string>();
    if (childrenEl) {
      for (const topicsGroup of findChildren(childrenEl, "topics")) {
        const groupType = getAttr(topicsGroup, "type") ?? "attached";
        if (groupType === "attached") {
          node.children = findChildren(topicsGroup, "topic").map(convertXmlTopic);
        } else if (groupType === "summary") {
          for (const st of findChildren(topicsGroup, "topic")) {
            const stId = getAttr(st, "id");
            const stTitle = findChild(st, "title")?.text.trim() ?? "";
            if (stId) summaryTopics.set(stId, stTitle);
          }
        }
      }
    }

    const summariesEl = findChild(el, "summaries");
    if (summariesEl) {
      for (const sEl of findChildren(summariesEl, "summary")) {
        const range = parseRangeTuple(getAttr(sEl, "range"));
        if (!range) continue;
        const topicId = getAttr(sEl, "topic-id") ?? "";
        summaries.push({
          id: getAttr(sEl, "id") ?? `sum-${summaries.length + 1}`,
          parentId: id,
          start: range[0],
          end: range[1],
          label: summaryTopics.get(topicId) ?? "",
        });
      }
    }

    const boundariesEl = findChild(el, "boundaries");
    if (boundariesEl) {
      for (const bEl of findChildren(boundariesEl, "boundary")) {
        const rangeStr = getAttr(bEl, "range") ?? "";
        const label = findChild(bEl, "title")?.text.trim() || undefined;
        if (rangeStr === "master") {
          boundaries.push({
            id: getAttr(bEl, "id") ?? `bnd-${boundaries.length + 1}`,
            targetId: id,
            label,
          });
        } else {
          const range = parseRangeTuple(rangeStr);
          if (range) {
            boundaries.push({
              id: getAttr(bEl, "id") ?? `bnd-${boundaries.length + 1}`,
              parentId: id,
              start: range[0],
              end: range[1],
              label,
            });
          }
        }
      }
    }

    return node;
  };

  const root = convertXmlTopic(rootTopicEl);
  const structureClass = getAttr(rootTopicEl, "structure-class") ?? "";
  const structure = XMIND_STRUCTURE_MAP[structureClass] ?? "mindmap";

  const relsEl = findChild(sheetEl, "relationships");
  if (relsEl) {
    for (const rEl of findChildren(relsEl, "relationship")) {
      const from = getAttr(rEl, "end1") ?? "";
      const to = getAttr(rEl, "end2") ?? "";
      if (!from || !to) continue;
      relations.push({
        id: getAttr(rEl, "id") ?? `rel-${relations.length + 1}`,
        from,
        to,
        label: findChild(rEl, "title")?.text.trim() || undefined,
        bidirectional: false,
      });
    }
  }

  const sheetTitle = findChild(sheetEl, "title")?.text.trim() || root.topic;
  const doc: MindMapDocument = {
    format: "folio-mindmap-v1",
    title: sheetTitle,
    structure,
    theme: "auto",
    root,
  };
  if (relations.length > 0) doc.relations = relations;
  if (summaries.length > 0) doc.summaries = summaries;
  if (boundaries.length > 0) doc.boundaries = boundaries;
  return sanitizeDocument(doc);
}

export function importFromXMind(bytes: Uint8Array): MindMapDocument {
  const files = safeUnzip(bytes);
  if (files["content.json"]) {
    const jsonText = strFromU8(files["content.json"]);
    const parsed = JSON.parse(jsonText) as unknown;
    const sheet = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!sheet || typeof sheet !== "object") {
      throw new Error("Invalid XMind content.json format.");
    }
    return parseXMindZenSheet(sheet as Record<string, unknown>, files);
  }
  if (files["content.xml"]) {
    return parseXMind8Xml(strFromU8(files["content.xml"]), files);
  }
  throw new Error("Invalid .xmind archive: neither content.json nor content.xml found.");
}

// ============================================================================
// 4 & 5. FreeMind / Freeplane (.mm)
// ============================================================================

const FREEMIND_ICON_MAP: Record<string, string> = {
  "full-1": "priority:1",
  "full-2": "priority:2",
  "full-3": "priority:3",
  "full-4": "priority:4",
  "full-5": "priority:5",
  button_ok: "emoji:✅",
  button_cancel: "emoji:❌",
  idea: "emoji:💡",
  bookmark: "star:gold",
  flag: "flag:red",
};

function parseFreeMindOrFreeplane(xml: string, isFreeplane: boolean): MindMapDocument {
  const rootXml = parseXml(xml);
  const mapEl = matchTag(rootXml, "map") ? rootXml : findChild(rootXml, "map");
  if (!mapEl) {
    throw new Error("Invalid FreeMind/Freeplane file: missing <map>.");
  }

  const rootNodeEl = findChild(mapEl, "node");
  if (!rootNodeEl) {
    throw new Error("Invalid FreeMind/Freeplane file: missing root <node>.");
  }

  const namedStyles = new Map<string, NodeStyle>();
  if (isFreeplane) {
    const propertiesEl = findChild(mapEl, "properties");
    const mapStylesEl =
      findChild(mapEl, "map_styles") ??
      (propertiesEl ? findChild(propertiesEl, "map_styles") : undefined);
    const walkStyleNodes = (el: XmlNode): void => {
      if (matchTag(el, "stylenode")) {
        const styleName = getAttr(el, "TEXT") ?? getAttr(el, "LOCALIZED_TEXT");
        if (styleName) {
          const st: NodeStyle = {};
          const color = getAttr(el, "COLOR");
          const bg = getAttr(el, "BACKGROUND_COLOR");
          if (color) st.color = color;
          if (bg) st.background = bg;
          if (Object.keys(st).length > 0) namedStyles.set(styleName, st);
        }
      }
      for (const child of el.children) walkStyleNodes(child);
    };
    if (mapStylesEl) walkStyleNodes(mapStylesEl);
  }

  const allocId = createIdAlloc("mm");
  const relations: MindMapRelation[] = [];
  const boundaries: MindMapBoundary[] = [];
  const freeNodeIds = new Set<string>();
  const fpSummaries: MindMapSummary[] = [];
  let fpStructure: MindMapStructure = "mindmap";

  const convertNode = (el: XmlNode, depth: number): MindMapNode => {
    const id = allocId(getAttr(el, "ID"));
    let topic =
      getAttr(el, "TEXT") ?? (isFreeplane ? getAttr(el, "LOCALIZED_TEXT") : undefined) ?? "";

    let note = "";
    const richEls = findChildren(el, "richcontent");
    for (const rc of richEls) {
      const rcType = (getAttr(rc, "TYPE") ?? "").toUpperCase();
      const rcText = getInnerText(rc);
      if (rcType === "NODE" && !topic && rcText) {
        topic = rcText;
      } else if ((rcType === "NOTE" || (isFreeplane && rcType === "DETAILS")) && rcText) {
        note = note ? `${note}\n${rcText}` : rcText;
      }
    }

    for (const hook of findChildren(el, "hook")) {
      const hookName = getAttr(hook, "NAME") ?? "";
      if (isFreeplane && depth === 1 && hookName === "FreeNode") {
        freeNodeIds.add(id);
      } else if (hookName.includes("NodeNote")) {
        const textEl = findChild(hook, "text");
        const hookText = textEl ? textEl.text.trim() : getInnerText(hook);
        if (hookText) {
          note = note ? `${note}\n${hookText}` : hookText;
        }
      }
    }

    const node: MindMapNode = {
      id,
      topic: topic || "Untitled",
      expanded: getAttr(el, "FOLDED") !== "true",
    };

    if (depth === 1) {
      const pos = getAttr(el, "POSITION");
      if (pos === "left" || pos === "right") {
        node.direction = pos;
      }
    }

    if (note) node.note = note;

    const link = sanitizeHref(getAttr(el, "LINK"));
    if (link) node.hyperlink = link;

    const styleRef = isFreeplane ? getAttr(el, "STYLE_REF") : undefined;
    const style: NodeStyle = styleRef ? { ...namedStyles.get(styleRef) } : {};

    const color = getAttr(el, "COLOR");
    if (color) style.color = color;
    const bg = getAttr(el, "BACKGROUND_COLOR");
    if (bg) style.background = bg;

    const nodeShapeAttr = getAttr(el, "STYLE");
    if (nodeShapeAttr === "bubble") style.shape = "rounded";
    else if (nodeShapeAttr === "fork") style.shape = "underline";

    const fontEl = findChild(el, "font");
    if (fontEl) {
      const fs = parseFontSize(getAttr(fontEl, "SIZE"));
      if (fs !== undefined) style.fontSize = fs;
      if (getAttr(fontEl, "BOLD") === "true") style.fontWeight = "bold";
      if (getAttr(fontEl, "ITALIC") === "true") style.fontStyle = "italic";
    }

    const edgeEl = findChild(el, "edge");
    if (edgeEl) {
      const ec = getAttr(edgeEl, "COLOR");
      if (ec) style.branchColor = ec;
    }

    if (Object.keys(style).length > 0) node.style = style;

    const iconEls = findChildren(el, "icon");
    if (iconEls.length > 0) {
      const icons = iconEls
        .map(ic => getAttr(ic, "BUILTIN") ?? "")
        .filter(Boolean)
        .map(name => FREEMIND_ICON_MAP[name] ?? `icon:${name}`);
      if (icons.length > 0) node.icons = icons;
    }

    const cloudEl = findChild(el, "cloud");
    if (cloudEl) {
      const cloudColor = getAttr(cloudEl, "COLOR");
      boundaries.push({
        id: `bnd-${boundaries.length + 1}`,
        targetId: id,
        style: cloudColor ? { stroke: cloudColor } : undefined,
      });
    }

    for (const arrowEl of findChildren(el, "arrowlink")) {
      const dest = getAttr(arrowEl, "DESTINATION");
      if (!dest) continue;
      const startArrow = getAttr(arrowEl, "STARTARROW") ?? "None";
      const endArrow = getAttr(arrowEl, "ENDARROW") ?? "Default";
      const bidirectional = startArrow !== "None" && endArrow !== "None";
      const arrowColor = getAttr(arrowEl, "COLOR");
      const label = getAttr(arrowEl, "MIDDLE_LABEL") ?? getAttr(arrowEl, "LABEL");
      relations.push({
        id: getAttr(arrowEl, "ID") ?? `rel-${relations.length + 1}`,
        from: id,
        to: dest,
        label: label || undefined,
        bidirectional,
        style: arrowColor ? { stroke: arrowColor } : undefined,
      });
    }

    if (depth === 0 && isFreeplane) {
      for (const attrEl of findChildren(el, "attribute")) {
        const name = getAttr(attrEl, "NAME");
        const val = getAttr(attrEl, "VALUE");
        if ((name === "folio:structure" || name === "brushup:structure") && val) {
          fpStructure = normalizeStructure(val);
        } else if ((name === "folio:summaries" || name === "brushup:summaries") && val) {
          try {
            const parsedSums = JSON.parse(val);
            if (Array.isArray(parsedSums)) {
              for (const ps of parsedSums) {
                if (ps && typeof ps === "object") {
                  fpSummaries.push(ps as MindMapSummary);
                }
              }
            }
          } catch {
            // ignore malformed custom attribute
          }
        }
      }
    }

    const childEls = findChildren(el, "node");
    if (childEls.length > 0) {
      node.children = childEls.map(c => convertNode(c, depth + 1));
    }

    return node;
  };

  const root = convertNode(rootNodeEl, 0);
  const floatingNodes: NonNullable<MindMapDocument["floatingNodes"]> = [];
  if (isFreeplane && freeNodeIds.size > 0 && root.children) {
    const attached: MindMapNode[] = [];
    let floatIdx = 0;
    for (const child of root.children) {
      if (freeNodeIds.has(child.id)) {
        const sideSign = child.direction === "left" ? -1 : 1;
        floatingNodes.push({
          ...child,
          x: sideSign * 260,
          y: -160 + floatIdx * 70,
        });
        floatIdx += 1;
      } else {
        attached.push(child);
      }
    }
    root.children = attached;
  }

  const doc: MindMapDocument = {
    format: "folio-mindmap-v1",
    title: root.topic,
    structure: fpStructure,
    theme: "auto",
    root,
  };
  if (floatingNodes.length > 0) doc.floatingNodes = floatingNodes;
  if (fpSummaries.length > 0) doc.summaries = fpSummaries;
  if (relations.length > 0) doc.relations = relations;
  if (boundaries.length > 0) doc.boundaries = boundaries;
  return sanitizeDocument(doc);
}

export function importFromFreeMind(xml: string): MindMapDocument {
  return parseFreeMindOrFreeplane(xml, false);
}

export function importFromFreeplane(xml: string): MindMapDocument {
  return parseFreeMindOrFreeplane(xml, true);
}

// ============================================================================
// 6. MindManager (.mmap)
// ============================================================================

function normalizeMindManagerColor(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  const hex8 = trimmed.replace(/^#/, "");
  if (/^[0-9a-f]{8}$/i.test(hex8)) {
    return `#${hex8.slice(2)}`;
  }
  if (/^[0-9a-f]{6}$/i.test(hex8)) {
    return `#${hex8}`;
  }
  return undefined;
}

export function importFromMindManager(bytes: Uint8Array): MindMapDocument {
  const files = safeUnzip(bytes);
  const docKey = Object.keys(files).find(k => k.toLowerCase() === "document.xml");
  if (!docKey) {
    throw new Error("Invalid .mmap archive: Document.xml not found.");
  }

  const rootXml = parseXml(strFromU8(files[docKey]));
  const mapEl = matchTag(rootXml, "Map") ? rootXml : findChild(rootXml, "Map");
  if (!mapEl) {
    throw new Error("MindManager Document.xml is missing <ap:Map>.");
  }

  const oneTopicEl = findChild(mapEl, "OneTopic");
  const rootTopicEl = oneTopicEl ? findChild(oneTopicEl, "Topic") : findChild(mapEl, "Topic");
  if (!rootTopicEl) {
    throw new Error("MindManager Document.xml is missing root <ap:Topic>.");
  }

  const allocId = createIdAlloc("mmap");

  const convertTopic = (el: XmlNode): MindMapNode => {
    const id = allocId(getAttr(el, "OId") ?? getAttr(el, "id"));
    const textEl = findChild(el, "Text");
    const topic =
      (textEl ? (getAttr(textEl, "PlainText") ?? textEl.text.trim()) : "") || "Untitled";

    const viewEl = findChild(el, "TopicViewGroup");
    const collapsed =
      getAttr(viewEl ?? el, "ViewState") === "Collapsed" || getAttr(el, "Collapsed") === "true";

    const node: MindMapNode = {
      id,
      topic,
      expanded: !collapsed,
    };

    const linkEl = findChild(el, "Hyperlink");
    const url = sanitizeHref(
      linkEl ? (getAttr(linkEl, "Url") ?? getAttr(linkEl, "Address")) : undefined
    );
    if (url) node.hyperlink = url;

    const notesGroup = findChild(el, "NotesGroup");
    if (notesGroup) {
      const notesData =
        findChild(notesGroup, "NotesData") ?? findChild(notesGroup, "NotesXhtmlData");
      const noteText = notesData
        ? (getAttr(notesData, "PlainText") ?? getInnerText(notesData))
        : getInnerText(notesGroup);
      if (noteText.trim()) node.note = noteText.trim();
    }

    const iconsGroup = findChild(el, "Icons");
    if (iconsGroup) {
      const icons = findChildren(iconsGroup, "Icon")
        .map(ic => getAttr(ic, "IconType") ?? "")
        .filter(Boolean)
        .map(raw => {
          const prio = raw.match(/urn:mindjet:Prio(\d)/);
          if (prio) return `priority:${prio[1]}`;
          return raw;
        });
      if (icons.length > 0) node.icons = icons;
    }

    const style: NodeStyle = {};
    const colorEl = findChild(el, "Color");
    if (colorEl) {
      const fill = normalizeMindManagerColor(getAttr(colorEl, "FillColor"));
      const textColor = normalizeMindManagerColor(getAttr(colorEl, "TextColor"));
      const lineColor = normalizeMindManagerColor(getAttr(colorEl, "LineColor"));
      if (fill) style.background = fill;
      if (textColor) style.color = textColor;
      if (lineColor) style.borderColor = lineColor;
    }
    const fontEl = findChild(el, "Font");
    if (fontEl) {
      const fs = parseFontSize(getAttr(fontEl, "Size"));
      if (fs !== undefined) style.fontSize = fs;
      if (getAttr(fontEl, "Bold") === "true") style.fontWeight = "bold";
      if (getAttr(fontEl, "Italic") === "true") style.fontStyle = "italic";
    }
    if (Object.keys(style).length > 0) node.style = style;

    const subTopicsEl = findChild(el, "SubTopics");
    if (subTopicsEl) {
      const children = findChildren(subTopicsEl, "Topic").map(convertTopic);
      if (children.length > 0) node.children = children;
    }

    return node;
  };

  const root = convertTopic(rootTopicEl);

  const floatingNodes: MindMapDocument["floatingNodes"] = [];
  const floatingGroup = findChild(mapEl, "FloatingTopics");
  if (floatingGroup) {
    findChildren(floatingGroup, "Topic").forEach((tEl, idx) => {
      const converted = convertTopic(tEl);
      const offsetEl = findChild(tEl, "Offset");
      const cx = Number.parseFloat(getAttr(offsetEl ?? tEl, "CX") ?? "");
      const cy = Number.parseFloat(getAttr(offsetEl ?? tEl, "CY") ?? "");
      floatingNodes.push({
        ...converted,
        x: Number.isFinite(cx) ? cx : -260 + idx * 40,
        y: Number.isFinite(cy) ? cy : -180 + idx * 60,
      });
    });
  }

  const relations: MindMapRelation[] = [];
  const relsGroup = findChild(mapEl, "Relationships");
  if (relsGroup) {
    for (const relEl of findChildren(relsGroup, "Relationship")) {
      const connGroup = findChild(relEl, "ConnectionGroup");
      const conns = connGroup ? findChildren(connGroup, "Connection") : [];
      const refs = conns
        .map(c => findChild(c, "ObjectReference"))
        .map(ref => (ref ? getAttr(ref, "OIdRef") : undefined))
        .filter((x): x is string => Boolean(x));
      if (refs.length >= 2) {
        const labelEl = findChild(relEl, "Text");
        const label = labelEl ? (getAttr(labelEl, "PlainText") ?? labelEl.text.trim()) : undefined;
        relations.push({
          id: getAttr(relEl, "OId") ?? `rel-${relations.length + 1}`,
          from: refs[0],
          to: refs[1],
          label: label || undefined,
          bidirectional:
            getAttr(relEl, "Bidirectional") === "true" ||
            conns.every(c => getAttr(c, "Arrowhead") !== "None"),
        });
      }
    }
  }

  const boundaries: MindMapBoundary[] = [];
  const bndGroup = findChild(mapEl, "Boundaries");
  if (bndGroup) {
    for (const bEl of findChildren(bndGroup, "Boundary")) {
      const targetId = getAttr(bEl, "TargetOId");
      if (targetId) {
        const labelEl = findChild(bEl, "Text");
        boundaries.push({
          id: getAttr(bEl, "OId") ?? `bnd-${boundaries.length + 1}`,
          targetId,
          label: labelEl ? (getAttr(labelEl, "PlainText") ?? labelEl.text.trim()) : undefined,
        });
      }
    }
  }

  const summaries: MindMapSummary[] = [];
  const sumGroup = findChild(mapEl, "Summaries");
  if (sumGroup) {
    for (const sEl of findChildren(sumGroup, "Summary")) {
      const parentId = getAttr(sEl, "ParentOId");
      if (!parentId) continue;
      const labelEl = findChild(sEl, "Text");
      summaries.push({
        id: getAttr(sEl, "OId") ?? `sum-${summaries.length + 1}`,
        parentId,
        start: Number.parseInt(getAttr(sEl, "Start") ?? "0", 10) || 0,
        end: Number.parseInt(getAttr(sEl, "End") ?? "0", 10) || 0,
        label: labelEl ? (getAttr(labelEl, "PlainText") ?? labelEl.text.trim()) : "",
      });
    }
  }

  const structEl = findChild(mapEl, "Structure");
  const mmapStructure = normalizeStructure(structEl ? getAttr(structEl, "Layout") : undefined);

  const doc: MindMapDocument = {
    format: "folio-mindmap-v1",
    title: root.topic,
    structure: mmapStructure,
    theme: "auto",
    root,
  };
  if (floatingNodes.length > 0) doc.floatingNodes = floatingNodes;
  if (relations.length > 0) doc.relations = relations;
  if (boundaries.length > 0) doc.boundaries = boundaries;
  if (summaries.length > 0) doc.summaries = summaries;
  return sanitizeDocument(doc);
}

// ============================================================================
// 7. OPML (.opml)
// ============================================================================

export function importFromOpml(xml: string): MindMapDocument {
  const rootXml = parseXml(xml);
  const opmlEl = matchTag(rootXml, "opml") ? rootXml : findChild(rootXml, "opml");
  if (!opmlEl) {
    throw new Error("Invalid OPML file: missing <opml> root.");
  }

  const headEl = findChild(opmlEl, "head");
  const titleEl = headEl ? findChild(headEl, "title") : undefined;
  const docTitle = titleEl?.text.trim() || "OPML Mind Map";
  const structHeadEl = headEl
    ? (findChild(headEl, "folioStructure") ?? findChild(headEl, "buStructure"))
    : undefined;
  const opmlStructure = normalizeStructure(structHeadEl?.text.trim());

  const bodyEl = findChild(opmlEl, "body");
  if (!bodyEl) {
    throw new Error("Invalid OPML file: missing <body>.");
  }

  const allocId = createIdAlloc("opml");
  const floatingNodes: NonNullable<MindMapDocument["floatingNodes"]> = [];

  const convertOutline = (el: XmlNode): MindMapNode => {
    const topic = getAttr(el, "text") ?? getAttr(el, "title") ?? "Untitled";
    const node: MindMapNode = {
      id: allocId(getAttr(el, "id")),
      topic,
      expanded: getAttr(el, "_folded") !== "true",
    };

    const note = getAttr(el, "_note") ?? getAttr(el, "note");
    if (note) node.note = note;

    const url = sanitizeHref(getAttr(el, "url") ?? getAttr(el, "htmlUrl") ?? getAttr(el, "xmlUrl"));
    if (url) node.hyperlink = url;

    const subOutlines = findChildren(el, "outline");
    if (subOutlines.length > 0) {
      node.children = subOutlines.map(convertOutline);
    }

    return node;
  };

  const regularTop: MindMapNode[] = [];
  for (const el of findChildren(bodyEl, "outline")) {
    const node = convertOutline(el);
    if (getAttr(el, "_floating") === "true") {
      floatingNodes.push({
        ...node,
        x: Number.parseFloat(getAttr(el, "_x") ?? "0") || -260,
        y: Number.parseFloat(getAttr(el, "_y") ?? "0") || -160,
      });
    } else {
      regularTop.push(node);
    }
  }

  const root: MindMapNode =
    regularTop.length === 1
      ? regularTop[0]
      : {
          id: allocId("root"),
          topic: docTitle,
          expanded: true,
          children: regularTop,
        };

  const doc: MindMapDocument = {
    format: "folio-mindmap-v1",
    title: docTitle || root.topic,
    structure: opmlStructure,
    theme: "auto",
    root,
  };
  if (floatingNodes.length > 0) doc.floatingNodes = floatingNodes;
  return sanitizeDocument(doc);
}

// ============================================================================
// 8. draw.io (.drawio / uncompressed mxGraph XML)
// ============================================================================

export function importFromDrawio(xml: string): MindMapDocument {
  const rootXml = parseXml(xml);
  const diagramEl = matchTag(rootXml, "diagram") ? rootXml : findChild(rootXml, "diagram");
  const modelEl = diagramEl
    ? findChild(diagramEl, "mxGraphModel")
    : matchTag(rootXml, "mxGraphModel")
      ? rootXml
      : findChild(rootXml, "mxGraphModel");
  const graphRoot = modelEl ? findChild(modelEl, "root") : undefined;

  if (!graphRoot) {
    throw new Error("Invalid .drawio file: expected uncompressed <mxGraphModel><root> XML.");
  }

  const vertices = new Map<
    string,
    {
      id: string;
      label: string;
      link?: string;
      note?: string;
      style: string;
      x: number;
      y: number;
    }
  >();
  const treeEdges: Array<{ source: string; target: string }> = [];
  const crossRelations: MindMapRelation[] = [];

  for (const cell of findChildren(graphRoot, "mxCell")) {
    const cid = getAttr(cell, "id") ?? "";
    if (!cid || cid === "0" || cid === "1") continue;
    const style = getAttr(cell, "style") ?? "";
    const isVertex = getAttr(cell, "vertex") === "1";
    const isEdge = getAttr(cell, "edge") === "1";

    if (isVertex) {
      // Skip non-connectable boundary/label decoration boxes
      if (style.includes("connectable=0") || style.startsWith("text;")) {
        continue;
      }
      const rawVal = getAttr(cell, "value") ?? "";
      const label = stripHtmlTags(rawVal) || "Untitled";
      const geom = findChild(cell, "mxGeometry");
      const x = Number.parseFloat(getAttr(geom ?? cell, "x") ?? "0") || 0;
      const y = Number.parseFloat(getAttr(geom ?? cell, "y") ?? "0") || 0;
      vertices.set(cid, {
        id: cid,
        label,
        link: sanitizeHref(getAttr(cell, "link")) ?? undefined,
        note: getAttr(cell, "tooltip") || undefined,
        style,
        x,
        y,
      });
    } else if (isEdge) {
      const src = getAttr(cell, "source");
      const dst = getAttr(cell, "target");
      if (!src || !dst) continue;
      // Arrowed edges represent cross-node relations; arrowless edges represent tree parent-child links
      const hasArrow = style.includes("endArrow=classic") || style.includes("endArrow=block");
      if (hasArrow) {
        crossRelations.push({
          id: `rel-${crossRelations.length + 1}`,
          from: src,
          to: dst,
          label: stripHtmlTags(getAttr(cell, "value") ?? "") || undefined,
          bidirectional: style.includes("startArrow=classic") || style.includes("startArrow=block"),
        });
      } else {
        treeEdges.push({ source: src, target: dst });
      }
    }
  }

  if (vertices.size === 0) {
    throw new Error("draw.io diagram contains no vertex nodes.");
  }

  const childrenMap = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const e of treeEdges) {
    if (!vertices.has(e.source) || !vertices.has(e.target)) continue;
    if (e.source === e.target || hasParent.has(e.target)) continue;
    const arr = childrenMap.get(e.source) ?? [];
    arr.push(e.target);
    childrenMap.set(e.source, arr);
    hasParent.add(e.target);
  }

  const roots = Array.from(vertices.keys()).filter(id => !hasParent.has(id));
  // Pick the vertex with the most outgoing edges (or leftmost) as main root
  roots.sort((a, b) => {
    const ca = childrenMap.get(a)?.length ?? 0;
    const cb = childrenMap.get(b)?.length ?? 0;
    if (cb !== ca) return cb - ca;
    return (vertices.get(a)?.x ?? 0) - (vertices.get(b)?.x ?? 0);
  });

  const visited = new Set<string>();
  const buildTree = (vid: string): MindMapNode => {
    visited.add(vid);
    const v = vertices.get(vid)!;
    const node: MindMapNode = {
      id: v.id,
      topic: v.label,
      expanded: true,
    };
    if (v.link) node.hyperlink = v.link;
    if (v.note) node.note = v.note;
    const kids = (childrenMap.get(vid) ?? []).filter(k => !visited.has(k));
    if (kids.length > 0) {
      node.children = kids.map(buildTree);
    }
    return node;
  };

  const mainRootId = roots[0] ?? Array.from(vertices.keys())[0];
  const root = buildTree(mainRootId);
  const floatingNodes: NonNullable<MindMapDocument["floatingNodes"]> = [];
  for (const rId of roots.slice(1)) {
    if (visited.has(rId)) continue;
    const v = vertices.get(rId)!;
    floatingNodes.push({
      ...buildTree(rId),
      x: v.x,
      y: v.y,
    });
  }

  const diagramTitle = (diagramEl ? getAttr(diagramEl, "name") : undefined) ?? root.topic;
  const doc: MindMapDocument = {
    format: "folio-mindmap-v1",
    title: diagramTitle,
    structure: "mindmap",
    theme: "auto",
    root,
  };
  if (floatingNodes.length > 0) doc.floatingNodes = floatingNodes;
  if (crossRelations.length > 0) doc.relations = crossRelations;
  return sanitizeDocument(doc);
}

// ============================================================================
// 9. Unified file dispatch
// ============================================================================

function toText(data: Uint8Array | string): string {
  return typeof data === "string" ? data : strFromU8(data);
}

function toBytes(data: Uint8Array | string): Uint8Array {
  return typeof data === "string" ? strToU8(data) : data;
}

export function importMindMapFile(
  filename: string,
  data: Uint8Array | string,
  formatHint?: string
): MindMapDocument {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const hint = formatHint?.toLowerCase().trim();

  if (!hint && REJECTED_MEDIA_EXTS.has(ext)) {
    throw new Error(
      `Cannot import exported image/PDF (.${ext}). Use JSON, Markdown, XMind, FreeMind, Freeplane, MindManager, OPML, or draw.io.`
    );
  }
  if (hint && REJECTED_MEDIA_EXTS.has(hint)) {
    throw new Error(`Cannot reverse-parse MindMap from image/PDF format (${hint}).`);
  }

  const fmt = hint || ext;

  if (fmt === "json") {
    return importFromJson(toText(data));
  }
  if (fmt === "md" || fmt === "markdown") {
    return importFromMarkdown(toText(data));
  }
  if (fmt === "xmind") {
    return importFromXMind(toBytes(data));
  }
  if (fmt === "freemind") {
    return importFromFreeMind(toText(data));
  }
  if (fmt === "freeplane") {
    return importFromFreeplane(toText(data));
  }
  if (fmt === "mm") {
    const xml = toText(data);
    if (/freeplane/i.test(xml)) {
      return importFromFreeplane(xml);
    }
    return importFromFreeMind(xml);
  }
  if (fmt === "mmap" || fmt === "mindmanager") {
    return importFromMindManager(toBytes(data));
  }
  if (fmt === "opml") {
    return importFromOpml(toText(data));
  }
  if (fmt === "drawio" || fmt === "xml") {
    return importFromDrawio(toText(data));
  }

  throw new Error(`Unsupported MindMap input format: ${fmt || filename}`);
}
