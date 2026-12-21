/**
 * Multi-format MindMap export serializers:
 * JSON / Markdown / XMind / FreeMind / Freeplane / MindManager / OPML / draw.io.
 */

import { strToU8, zipSync } from "fflate";
import { escapeXml } from "../import/xml-adapter.js";
import type {
  LayoutResult,
  MindMapBoundary,
  MindMapDocument,
  MindMapNode,
  MindMapRelation,
  MindMapStructure,
  MindMapSummary,
  MindMapThemeTokens,
  NodeBox,
} from "../types.js";

// ============================================================================
// 1. JSON
// ============================================================================

export function exportToJson(doc: MindMapDocument): string {
  const payload: MindMapDocument = {
    ...doc,
    format: "folio-mindmap-v1",
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

// ============================================================================
// 2. Markdown outline (preserves notes, formulas, code blocks, summaries & relations)
// ============================================================================

export function exportToMarkdown(doc: MindMapDocument): string {
  const lines: string[] = [];
  const referencedIds = new Set<string>();
  for (const rel of doc.relations ?? []) {
    referencedIds.add(rel.from);
    referencedIds.add(rel.to);
  }

  const summaryMap = new Map<string, MindMapSummary[]>();
  for (const s of doc.summaries ?? []) {
    const list = summaryMap.get(s.parentId) ?? [];
    list.push(s);
    summaryMap.set(s.parentId, list);
  }

  const formatNodeTitle = (node: MindMapNode): string => {
    let text = node.hyperlink ? `[${node.topic}](${node.hyperlink})` : node.topic;
    if (referencedIds.has(node.id)) {
      text += ` [^${node.id}]`;
    }
    if (node.style && Object.keys(node.style).length > 0) {
      text += ` ${JSON.stringify(node.style)}`;
    }
    return text;
  };

  const emitAttachments = (node: MindMapNode, indent: string): void => {
    if (node.note) {
      const trimmed = node.note.trim();
      if (trimmed) {
        if (trimmed.includes("\n")) {
          lines.push(`${indent}<!-- note:`);
          for (const l of trimmed.split("\n")) {
            lines.push(`${indent}${l}`);
          }
          lines.push(`${indent}-->`);
        } else {
          lines.push(`${indent}note:: ${trimmed}`);
        }
      }
    }
    if (node.formula?.tex) {
      lines.push(`${indent}formula:: ${node.formula.tex.trim()}`);
    }
    if (node.code?.code) {
      const lang = node.code.lang ?? "";
      const titleMeta = node.code.title ? ` title="${node.code.title}"` : "";
      lines.push(`${indent}\`\`\`${lang}${titleMeta}`);
      for (const cl of node.code.code.replace(/\r\n?/g, "\n").split("\n")) {
        lines.push(`${indent}${cl}`);
      }
      lines.push(`${indent}\`\`\``);
    }
  };

  const walkChildren = (parent: MindMapNode, depth: number): void => {
    const children = parent.children ?? [];
    const indent = "  ".repeat(depth);
    const parentSummaries = summaryMap.get(parent.id) ?? [];

    children.forEach((child, idx) => {
      lines.push(`${indent}- ${formatNodeTitle(child)}`);
      emitAttachments(child, `${indent}  `);
      walkChildren(child, depth + 1);

      for (const sum of parentSummaries) {
        if (sum.end === idx) {
          const count = Math.max(1, sum.end - sum.start + 1);
          lines.push(`${indent}}:${count} ${sum.label}`);
        }
      }
    });
  };

  lines.push(`# ${formatNodeTitle(doc.root)}`);
  emitAttachments(doc.root, "");
  walkChildren(doc.root, 0);

  if (doc.relations && doc.relations.length > 0) {
    lines.push("");
    for (const rel of doc.relations) {
      const label = rel.label ?? "";
      const connector = rel.bidirectional ? `<-${label}->` : `>-${label}->`;
      lines.push(`> [^${rel.from}] ${connector} [^${rel.to}]`);
    }
  }

  return `${lines.join("\n")}\n`;
}

// ============================================================================
// 3. XMind (.xmind)
// ============================================================================

const FOLIO_TO_XMIND_STRUCTURE: Record<MindMapStructure, string> = {
  mindmap: "org.xmind.ui.map.clockwise",
  "logic-right": "org.xmind.ui.logic.right",
  "logic-left": "org.xmind.ui.logic.left",
  "org-down": "org.xmind.ui.org-chart.down",
  "org-up": "org.xmind.ui.org-chart.up",
  "tree-right": "org.xmind.ui.tree.right",
  "tree-left": "org.xmind.ui.tree.left",
  "fishbone-left": "org.xmind.ui.fishbone.leftHeaded",
  "fishbone-right": "org.xmind.ui.fishbone.rightHeaded",
  "timeline-h": "org.xmind.ui.timeline.horizontal",
  "timeline-v": "org.xmind.ui.timeline.vertical",
  "brace-right": "org.xmind.ui.logic.right",
  "brace-left": "org.xmind.ui.logic.left",
  radial: "org.xmind.ui.map.clockwise",
};

function toXMindMarkerId(icon: string): string {
  const idx = icon.indexOf(":");
  if (idx !== -1) {
    return `${icon.slice(0, idx)}-${icon.slice(idx + 1)}`;
  }
  return icon;
}

export function exportToXMind(
  doc: MindMapDocument,
  resolvedImages?: Map<string, { data: Uint8Array; ext: string }>
): Uint8Array {
  const zipEntries: Record<string, Uint8Array> = {};
  const manifestEntries: Record<string, Record<string, never>> = {
    "content.json": {},
    "metadata.json": {},
  };

  const origRootChildren = doc.root.children ?? [];
  const hasExplicitRootDirection =
    doc.structure === "mindmap" &&
    origRootChildren.some(c => c.direction === "left" || c.direction === "right");

  let orderedRootChildren = origRootChildren;
  let rootRightCount = 0;
  const rootIndexRemap = new Map<number, number>();

  if (hasExplicitRootDirection) {
    const rightItems: Array<{ node: MindMapNode; origIdx: number }> = [];
    const leftItems: Array<{ node: MindMapNode; origIdx: number }> = [];
    origRootChildren.forEach((node, origIdx) => {
      const dir = node.direction ?? (origIdx % 2 === 0 ? "right" : "left");
      if (dir === "left") leftItems.push({ node, origIdx });
      else rightItems.push({ node, origIdx });
    });
    const combined = [...rightItems, ...leftItems];
    orderedRootChildren = combined.map(x => x.node);
    rootRightCount = rightItems.length;
    combined.forEach((item, newIdx) => rootIndexRemap.set(item.origIdx, newIdx));
  }

  const remapRootRange = (start: number, end: number): [number, number] => {
    if (!hasExplicitRootDirection) return [start, end];
    let minIdx = Number.POSITIVE_INFINITY;
    let maxIdx = Number.NEGATIVE_INFINITY;
    for (let i = start; i <= end; i += 1) {
      const mapped = rootIndexRemap.get(i);
      if (mapped !== undefined) {
        minIdx = Math.min(minIdx, mapped);
        maxIdx = Math.max(maxIdx, mapped);
      }
    }
    if (!Number.isFinite(minIdx) || !Number.isFinite(maxIdx)) {
      return [start, end];
    }
    return [minIdx, maxIdx];
  };

  const attachedParentById = new Map<string, { parentId: string; index: number }>();
  const indexTree = (parent: MindMapNode, kids: MindMapNode[]): void => {
    kids.forEach((c, index) => {
      attachedParentById.set(c.id, { parentId: parent.id, index });
      if (c.children && c.children.length > 0) {
        indexTree(c, c.children);
      }
    });
  };
  indexTree(doc.root, orderedRootChildren);

  const summariesByParent = new Map<string, MindMapSummary[]>();
  for (const s of doc.summaries ?? []) {
    const mapped =
      s.parentId === doc.root.id
        ? (() => {
            const [start, end] = remapRootRange(s.start, s.end);
            return { ...s, start, end };
          })()
        : s;
    const arr = summariesByParent.get(mapped.parentId) ?? [];
    arr.push(mapped);
    summariesByParent.set(mapped.parentId, arr);
  }

  const boundariesByParent = new Map<string, MindMapBoundary[]>();
  const boundariesMasterTargets = new Map<string, MindMapBoundary[]>();
  for (const b of doc.boundaries ?? []) {
    if (b.targetId) {
      const parentInfo = attachedParentById.get(b.targetId);
      if (parentInfo) {
        const arr = boundariesByParent.get(parentInfo.parentId) ?? [];
        arr.push({
          ...b,
          parentId: parentInfo.parentId,
          start: parentInfo.index,
          end: parentInfo.index,
        });
        boundariesByParent.set(parentInfo.parentId, arr);
      } else {
        const arr = boundariesMasterTargets.get(b.targetId) ?? [];
        arr.push(b);
        boundariesMasterTargets.set(b.targetId, arr);
      }
    } else if (b.parentId) {
      const mapped =
        b.parentId === doc.root.id
          ? (() => {
              const [start, end] = remapRootRange(b.start ?? 0, b.end ?? 0);
              return { ...b, start, end };
            })()
          : b;
      const arr = boundariesByParent.get(mapped.parentId ?? b.parentId) ?? [];
      arr.push(mapped);
      boundariesByParent.set(mapped.parentId ?? b.parentId, arr);
    }
  }

  let imgSeq = 0;

  const serializeTopic = (node: MindMapNode, isRoot = false): Record<string, unknown> => {
    const out: Record<string, unknown> = {
      id: node.id,
      class: "topic",
      title: node.topic,
    };

    if (isRoot) {
      if (hasExplicitRootDirection) {
        out.structureClass = "org.xmind.ui.map.unbalanced";
        out.extensions = [
          {
            provider: "org.xmind.ui.map.unbalanced",
            content: [{ name: "right-number", content: String(rootRightCount) }],
          },
        ];
      } else {
        out.structureClass =
          FOLIO_TO_XMIND_STRUCTURE[doc.structure] ?? "org.xmind.ui.map.clockwise";
      }
    }
    if (node.expanded === false) {
      out.branch = "folded";
    }
    if (node.hyperlink) {
      out.href = node.hyperlink;
    }
    if (node.note) {
      out.notes = { plain: { content: node.note } };
    }
    if (node.icons && node.icons.length > 0) {
      out.markers = node.icons.map(ic => ({ markerId: toXMindMarkerId(ic) }));
    }

    const props: Record<string, string> = {};
    if (node.style?.color) props["fo:color"] = node.style.color;
    if (node.style?.background) props["svg:fill"] = node.style.background;
    if (node.style?.borderColor) {
      props["border-line-color"] = node.style.borderColor;
    }
    if (node.style?.branchColor) {
      props["line-color"] = node.style.branchColor;
    }
    if (node.style?.shape) {
      const shapeMap: Record<string, string> = {
        rounded: "org.xmind.topicShape.roundedRect",
        rect: "org.xmind.topicShape.rect",
        pill: "org.xmind.topicShape.capsule",
        underline: "org.xmind.topicShape.underline",
      };
      if (shapeMap[node.style.shape]) {
        props["shape-class"] = shapeMap[node.style.shape];
      }
    }
    if (node.style?.fontSize) {
      props["fo:font-size"] = `${node.style.fontSize}pt`;
    }
    if (node.style?.fontWeight) {
      props["fo:font-weight"] = node.style.fontWeight;
    }
    if (node.style?.fontStyle) props["fo:font-style"] = node.style.fontStyle;
    if (Object.keys(props).length > 0) {
      out.style = { id: `st-${node.id}`, properties: props };
    }

    if (node.image?.src) {
      const resolved = resolvedImages?.get(node.image.src);
      if (resolved) {
        imgSeq += 1;
        const ext = resolved.ext.replace(/^\./, "") || "png";
        const resPath = `resources/img-${imgSeq}.${ext}`;
        zipEntries[resPath] = resolved.data;
        manifestEntries[resPath] = {};
        out.image = {
          src: `xap:${resPath}`,
          width: node.image.width,
          height: node.image.height,
        };
      } else {
        out.image = {
          src: node.image.src,
          width: node.image.width,
          height: node.image.height,
        };
      }
    }

    const childrenObj: Record<string, unknown> = {};
    const effectiveChildren = isRoot ? orderedRootChildren : node.children;
    if (effectiveChildren && effectiveChildren.length > 0) {
      childrenObj.attached = effectiveChildren.map(c => serializeTopic(c, false));
    }
    if (isRoot && doc.floatingNodes && doc.floatingNodes.length > 0) {
      childrenObj.detached = doc.floatingNodes.map(fn => {
        const serialized = serializeTopic(fn, false);
        if (fn.children && fn.children.length > 0) {
          serialized.structureClass = "org.xmind.ui.logic.right";
        }
        return {
          ...serialized,
          position: { x: fn.x, y: fn.y },
        };
      });
    }

    const nodeSummaries = summariesByParent.get(node.id);
    if (nodeSummaries && nodeSummaries.length > 0) {
      const sumTopics: Array<Record<string, unknown>> = [];
      out.summaries = nodeSummaries.map(s => {
        const topicId = `sum-topic-${s.id}`;
        sumTopics.push({
          id: topicId,
          class: "topic",
          title: s.label,
        });
        return {
          id: s.id,
          range: `(${s.start},${s.end})`,
          topicId,
        };
      });
      childrenObj.summary = sumTopics;
    }

    if (Object.keys(childrenObj).length > 0) {
      out.children = childrenObj;
    }

    const nodeBoundaries: Array<Record<string, unknown>> = [];
    for (const b of boundariesByParent.get(node.id) ?? []) {
      nodeBoundaries.push({
        id: b.id,
        range: `(${b.start ?? 0},${b.end ?? 0})`,
        title: b.label,
      });
    }
    for (const b of boundariesMasterTargets.get(node.id) ?? []) {
      nodeBoundaries.push({
        id: b.id,
        range: "master",
        title: b.label,
      });
    }
    if (nodeBoundaries.length > 0) {
      out.boundaries = nodeBoundaries;
    }

    return out;
  };

  const sheet: Record<string, unknown> = {
    id: doc.id ?? "sheet-1",
    class: "sheet",
    title: doc.title ?? doc.root.topic,
    rootTopic: serializeTopic(doc.root, true),
  };

  if (doc.relations && doc.relations.length > 0) {
    sheet.relationships = doc.relations.map(r => ({
      id: r.id,
      end1Id: r.from,
      end2Id: r.to,
      title: r.label,
      style: {
        id: `rel-st-${r.id}`,
        properties: {
          "arrow-begin-class": r.bidirectional
            ? "org.xmind.arrowShape.normal"
            : "org.xmind.arrowShape.none",
          "arrow-end-class": "org.xmind.arrowShape.normal",
        },
      },
    }));
  }

  zipEntries["content.json"] = strToU8(JSON.stringify([sheet], null, 2));
  zipEntries["metadata.json"] = strToU8(
    JSON.stringify(
      {
        creator: { name: "Starlight Folio", version: "1.0.0" },
        dataStructureVersion: "2",
      },
      null,
      2
    )
  );
  zipEntries["manifest.json"] = strToU8(
    JSON.stringify({ "file-entries": manifestEntries }, null, 2)
  );

  return zipSync(zipEntries);
}

// ============================================================================
// 4 & 5. FreeMind / Freeplane (.mm)
// ============================================================================

function serializeFreeMindOrFreeplane(doc: MindMapDocument, versionAttr: string): string {
  const relsByFrom = new Map<string, MindMapRelation[]>();
  for (const r of doc.relations ?? []) {
    const arr = relsByFrom.get(r.from) ?? [];
    arr.push(r);
    relsByFrom.set(r.from, arr);
  }

  const cloudTargets = new Map<string, MindMapBoundary>();
  for (const b of doc.boundaries ?? []) {
    if (b.targetId) {
      cloudTargets.set(b.targetId, b);
    }
  }

  const isFreeplane = versionAttr.startsWith("freeplane");

  const resolveFreeMindDirection = (node: MindMapNode, idx: number): "left" | "right" => {
    if (node.direction === "left" || node.direction === "right") {
      return node.direction;
    }
    if (
      doc.structure === "logic-left" ||
      doc.structure === "tree-left" ||
      doc.structure === "brace-left" ||
      doc.structure === "fishbone-left"
    ) {
      return "left";
    }
    if (doc.structure === "mindmap" || doc.structure === "radial") {
      return idx % 2 === 0 ? "right" : "left";
    }
    return "right";
  };

  const renderNode = (
    node: MindMapNode,
    depth: number,
    indent: string,
    childIdx = 0,
    isFreeNode = false
  ): string => {
    const attrs: string[] = [`ID="${escapeXml(node.id)}"`, `TEXT="${escapeXml(node.topic)}"`];
    if (depth === 1) {
      const pos = isFreeNode
        ? (node.direction ?? "right")
        : resolveFreeMindDirection(node, childIdx);
      attrs.push(`POSITION="${pos}"`);
    }
    if (node.expanded === false) {
      attrs.push('FOLDED="true"');
    }
    if (node.hyperlink) {
      attrs.push(`LINK="${escapeXml(node.hyperlink)}"`);
    }
    if (node.style?.color) {
      attrs.push(`COLOR="${escapeXml(node.style.color)}"`);
    }
    if (node.style?.background) {
      attrs.push(`BACKGROUND_COLOR="${escapeXml(node.style.background)}"`);
    }
    if (node.style?.shape === "rounded") {
      attrs.push('STYLE="bubble"');
    } else if (node.style?.shape === "underline") {
      attrs.push('STYLE="fork"');
    }

    const inner: string[] = [];
    const childIndent = `${indent}  `;

    if (
      node.style?.fontSize ||
      node.style?.fontWeight === "bold" ||
      node.style?.fontStyle === "italic"
    ) {
      const fAttrs: string[] = ['NAME="SansSerif"'];
      if (node.style.fontSize) fAttrs.push(`SIZE="${node.style.fontSize}"`);
      if (node.style.fontWeight === "bold") fAttrs.push('BOLD="true"');
      if (node.style.fontStyle === "italic") fAttrs.push('ITALIC="true"');
      inner.push(`${childIndent}<font ${fAttrs.join(" ")}/>`);
    }

    if (node.style?.branchColor) {
      inner.push(`${childIndent}<edge COLOR="${escapeXml(node.style.branchColor)}"/>`);
    }

    for (const ic of node.icons ?? []) {
      const builtin = ic.startsWith("priority:")
        ? `full-${ic.slice("priority:".length)}`
        : ic.startsWith("icon:")
          ? ic.slice("icon:".length)
          : ic;
      inner.push(`${childIndent}<icon BUILTIN="${escapeXml(builtin)}"/>`);
    }

    if (node.note) {
      const paragraphs = node.note
        .split("\n")
        .map(line => `<p>${escapeXml(line)}</p>`)
        .join("");
      inner.push(
        `${childIndent}<richcontent TYPE="NOTE"><html><head/><body>${paragraphs}</body></html></richcontent>`
      );
    }

    const cloud = cloudTargets.get(node.id);
    if (cloud) {
      const colorAttr = cloud.style?.stroke ? ` COLOR="${escapeXml(cloud.style.stroke)}"` : "";
      inner.push(`${childIndent}<cloud${colorAttr}/>`);
    }

    for (const rel of relsByFrom.get(node.id) ?? []) {
      const rAttrs: string[] = [
        `ID="${escapeXml(rel.id)}"`,
        `DESTINATION="${escapeXml(rel.to)}"`,
        `STARTARROW="${rel.bidirectional ? "Default" : "None"}"`,
        'ENDARROW="Default"',
      ];
      if (rel.style?.stroke) {
        rAttrs.push(`COLOR="${escapeXml(rel.style.stroke)}"`);
      }
      if (rel.label) {
        rAttrs.push(`MIDDLE_LABEL="${escapeXml(rel.label)}"`);
      }
      inner.push(`${childIndent}<arrowlink ${rAttrs.join(" ")}/>`);
    }

    if (depth === 0 && isFreeplane) {
      inner.push(
        `${childIndent}<attribute NAME="folio:structure" VALUE="${escapeXml(doc.structure)}"/>`
      );
      if (doc.summaries && doc.summaries.length > 0) {
        inner.push(
          `${childIndent}<attribute NAME="folio:summaries" VALUE="${escapeXml(JSON.stringify(doc.summaries))}"/>`
        );
      }
    }

    if (isFreeNode) {
      inner.push(`${childIndent}<hook NAME="FreeNode"/>`);
    }

    const children = node.children ?? [];
    for (let i = 0; i < children.length; i += 1) {
      inner.push(renderNode(children[i], depth + 1, childIndent, i, false));
    }

    if (depth === 0 && isFreeplane && doc.floatingNodes) {
      for (const fn of doc.floatingNodes) {
        const fnWithDir: MindMapNode = {
          ...fn,
          direction: fn.x < 0 ? "left" : "right",
        };
        inner.push(renderNode(fnWithDir, 1, childIndent, 0, true));
      }
    }

    if (inner.length === 0) {
      return `${indent}<node ${attrs.join(" ")}/>`;
    }
    return `${indent}<node ${attrs.join(" ")}>\n${inner.join("\n")}\n${indent}</node>`;
  };

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<map version="${escapeXml(versionAttr)}">`,
    renderNode(doc.root, 0, "  "),
    "</map>",
    "",
  ].join("\n");
}

export function exportToFreeMind(doc: MindMapDocument): string {
  return serializeFreeMindOrFreeplane(doc, "1.0.1");
}

export function exportToFreeplane(doc: MindMapDocument): string {
  return serializeFreeMindOrFreeplane(doc, "freeplane 1.11.0");
}

// ============================================================================
// 6. MindManager (.mmap)
// ============================================================================

export function exportToMindManager(doc: MindMapDocument): Uint8Array {
  const nodeById = new Map<string, MindMapNode>();
  const indexMap = (n: MindMapNode): void => {
    nodeById.set(n.id, n);
    for (const c of n.children ?? []) indexMap(c);
  };
  indexMap(doc.root);

  const renderTopic = (node: MindMapNode, indent: string, extraXml = ""): string => {
    const childIndent = `${indent}  `;
    const inner: string[] = [`${childIndent}<ap:Text PlainText="${escapeXml(node.topic)}"/>`];

    if (node.expanded === false) {
      inner.push(`${childIndent}<ap:TopicViewGroup ViewState="Collapsed"/>`);
    }
    if (node.hyperlink) {
      inner.push(`${childIndent}<ap:Hyperlink Url="${escapeXml(node.hyperlink)}"/>`);
    }
    if (node.note) {
      inner.push(
        `${childIndent}<ap:NotesGroup><ap:NotesData PlainText="${escapeXml(node.note)}"/></ap:NotesGroup>`
      );
    }
    if (node.icons && node.icons.length > 0) {
      inner.push(`${childIndent}<ap:Icons>`);
      for (const ic of node.icons) {
        const iconType = ic.startsWith("priority:")
          ? `urn:mindjet:Prio${ic.slice("priority:".length)}`
          : ic;
        inner.push(`${childIndent}  <ap:Icon IconType="${escapeXml(iconType)}"/>`);
      }
      inner.push(`${childIndent}</ap:Icons>`);
    }
    if (node.style?.color || node.style?.background || node.style?.borderColor) {
      const cAttrs: string[] = [];
      if (node.style.background) {
        cAttrs.push(`FillColor="${escapeXml(node.style.background)}"`);
      }
      if (node.style.color) {
        cAttrs.push(`TextColor="${escapeXml(node.style.color)}"`);
      }
      if (node.style.borderColor) {
        cAttrs.push(`LineColor="${escapeXml(node.style.borderColor)}"`);
      }
      inner.push(`${childIndent}<ap:Color ${cAttrs.join(" ")}/>`);
    }
    if (
      node.style?.fontSize ||
      node.style?.fontWeight === "bold" ||
      node.style?.fontStyle === "italic"
    ) {
      const fAttrs: string[] = [];
      if (node.style.fontSize) fAttrs.push(`Size="${node.style.fontSize}"`);
      if (node.style.fontWeight === "bold") fAttrs.push('Bold="true"');
      if (node.style.fontStyle === "italic") fAttrs.push('Italic="true"');
      inner.push(`${childIndent}<ap:Font ${fAttrs.join(" ")}/>`);
    }
    if (extraXml) {
      inner.push(extraXml);
    }

    if (node.children && node.children.length > 0) {
      inner.push(`${childIndent}<ap:SubTopics>`);
      for (const child of node.children) {
        inner.push(renderTopic(child, `${childIndent}  `));
      }
      inner.push(`${childIndent}</ap:SubTopics>`);
    }

    return `${indent}<ap:Topic OId="${escapeXml(node.id)}">\n${inner.join("\n")}\n${indent}</ap:Topic>`;
  };

  const parts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ap:Map xmlns:ap="http://schemas.mindjet.com/MindManager/Application/2003">',
    `  <ap:Structure Layout="${escapeXml(doc.structure)}"/>`,
    "  <ap:OneTopic>",
    renderTopic(doc.root, "    "),
    "  </ap:OneTopic>",
  ];

  if (doc.floatingNodes && doc.floatingNodes.length > 0) {
    parts.push("  <ap:FloatingTopics>");
    for (const fn of doc.floatingNodes) {
      parts.push(renderTopic(fn, "    ", `      <ap:Offset CX="${fn.x}" CY="${fn.y}"/>`));
    }
    parts.push("  </ap:FloatingTopics>");
  }

  if (doc.relations && doc.relations.length > 0) {
    parts.push("  <ap:Relationships>");
    for (const rel of doc.relations) {
      parts.push(
        `    <ap:Relationship OId="${escapeXml(rel.id)}" Bidirectional="${rel.bidirectional ? "true" : "false"}">`
      );
      parts.push("      <ap:ConnectionGroup>");
      parts.push(
        `        <ap:Connection Arrowhead="${rel.bidirectional ? "Default" : "None"}"><ap:ObjectReference OIdRef="${escapeXml(rel.from)}"/></ap:Connection>`
      );
      parts.push(
        `        <ap:Connection Arrowhead="Default"><ap:ObjectReference OIdRef="${escapeXml(rel.to)}"/></ap:Connection>`
      );
      parts.push("      </ap:ConnectionGroup>");
      if (rel.label) {
        parts.push(`      <ap:Text PlainText="${escapeXml(rel.label)}"/>`);
      }
      parts.push("    </ap:Relationship>");
    }
    parts.push("  </ap:Relationships>");
  }

  if (doc.boundaries && doc.boundaries.length > 0) {
    const resolvedBounds: Array<{
      id: string;
      targetId: string;
      label?: string;
    }> = [];
    for (const b of doc.boundaries) {
      if (b.targetId) {
        resolvedBounds.push({ id: b.id, targetId: b.targetId, label: b.label });
      } else if (b.parentId) {
        const parentNode = nodeById.get(b.parentId);
        const targetChild = parentNode?.children?.[b.start ?? 0];
        if (targetChild) {
          resolvedBounds.push({
            id: b.id,
            targetId: targetChild.id,
            label: b.label,
          });
        }
      }
    }
    if (resolvedBounds.length > 0) {
      parts.push("  <ap:Boundaries>");
      for (const b of resolvedBounds) {
        parts.push(
          `    <ap:Boundary OId="${escapeXml(b.id)}" TargetOId="${escapeXml(b.targetId)}">`
        );
        if (b.label) {
          parts.push(`      <ap:Text PlainText="${escapeXml(b.label)}"/>`);
        }
        parts.push("    </ap:Boundary>");
      }
      parts.push("  </ap:Boundaries>");
    }
  }

  if (doc.summaries && doc.summaries.length > 0) {
    parts.push("  <ap:Summaries>");
    for (const s of doc.summaries) {
      parts.push(
        `    <ap:Summary OId="${escapeXml(s.id)}" ParentOId="${escapeXml(s.parentId)}" Start="${s.start}" End="${s.end}">`
      );
      if (s.label) {
        parts.push(`      <ap:Text PlainText="${escapeXml(s.label)}"/>`);
      }
      parts.push("    </ap:Summary>");
    }
    parts.push("  </ap:Summaries>");
  }

  parts.push("</ap:Map>", "");

  return zipSync({
    "Document.xml": strToU8(parts.join("\n")),
  });
}

// ============================================================================
// 7. OPML (.opml)
// ============================================================================

export function exportToOpml(doc: MindMapDocument): string {
  const renderOutline = (node: MindMapNode, indent: string, extraAttrs: string[] = []): string => {
    const attrs: string[] = [`text="${escapeXml(node.topic)}"`];
    if (node.note) attrs.push(`_note="${escapeXml(node.note)}"`);
    if (node.hyperlink) attrs.push(`url="${escapeXml(node.hyperlink)}"`);
    if (node.expanded === false) attrs.push('_folded="true"');
    attrs.push(...extraAttrs);

    if (!node.children || node.children.length === 0) {
      return `${indent}<outline ${attrs.join(" ")}/>`;
    }
    const childrenXml = node.children.map(c => renderOutline(c, `${indent}  `)).join("\n");
    return `${indent}<outline ${attrs.join(" ")}>\n${childrenXml}\n${indent}</outline>`;
  };

  const title = doc.title ?? doc.root.topic;
  const floatingXml = (doc.floatingNodes ?? []).map(fn =>
    renderOutline(fn, "    ", ['_floating="true"', `_x="${fn.x}"`, `_y="${fn.y}"`])
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${escapeXml(title)}</title>`,
    `    <folioStructure>${escapeXml(doc.structure)}</folioStructure>`,
    "  </head>",
    "  <body>",
    renderOutline(doc.root, "    "),
    ...floatingXml,
    "  </body>",
    "</opml>",
    "",
  ].join("\n");
}

// ============================================================================
// 8. draw.io (.drawio)
// ============================================================================

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0, Math.min(1, n));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number): string =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hn < 60) [r1, g1, b1] = [c, x, 0];
  else if (hn < 120) [r1, g1, b1] = [x, c, 0];
  else if (hn < 180) [r1, g1, b1] = [0, c, x];
  else if (hn < 240) [r1, g1, b1] = [0, x, c];
  else if (hn < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255];
}

function toDrawioColor(raw?: string): { hex: string; opacity?: number } {
  if (!raw) return { hex: "none" };
  const s = raw.trim();
  if (!s || s === "transparent" || s === "none") return { hex: "none" };

  if (s.startsWith("#")) {
    const body = s.slice(1);
    if (body.length === 3) {
      return {
        hex: `#${body[0]}${body[0]}${body[1]}${body[1]}${body[2]}${body[2]}`.toUpperCase(),
      };
    }
    if (body.length === 6) {
      return { hex: `#${body}`.toUpperCase() };
    }
    if (body.length === 8) {
      const alpha = Number.parseInt(body.slice(6, 8), 16) / 255;
      return {
        hex: `#${body.slice(0, 6)}`.toUpperCase(),
        opacity: Math.round(alpha * 100),
      };
    }
  }

  const rgbMatch = s.match(
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i
  );
  if (rgbMatch) {
    const hex = rgbToHex(
      Number.parseFloat(rgbMatch[1]),
      Number.parseFloat(rgbMatch[2]),
      Number.parseFloat(rgbMatch[3])
    );
    if (rgbMatch[4] !== undefined) {
      const rawA = rgbMatch[4];
      const alpha = rawA.endsWith("%") ? Number.parseFloat(rawA) / 100 : Number.parseFloat(rawA);
      return {
        hex,
        opacity: Math.max(0, Math.min(100, Math.round(alpha * 100))),
      };
    }
    return { hex };
  }

  const hslMatch = s.match(
    /^hsla?\(\s*([\d.]+)(?:deg)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i
  );
  if (hslMatch) {
    const [r, g, b] = hslToRgb(
      Number.parseFloat(hslMatch[1]),
      Number.parseFloat(hslMatch[2]),
      Number.parseFloat(hslMatch[3])
    );
    const hex = rgbToHex(r, g, b);
    if (hslMatch[4] !== undefined) {
      const rawA = hslMatch[4];
      const alpha = rawA.endsWith("%") ? Number.parseFloat(rawA) / 100 : Number.parseFloat(rawA);
      return {
        hex,
        opacity: Math.max(0, Math.min(100, Math.round(alpha * 100))),
      };
    }
    return { hex };
  }

  return { hex: s };
}

function getNodeDrawioColors(
  box: NodeBox,
  theme: MindMapThemeTokens
): { fill: string; stroke: string; text: string } {
  const custom = box.node.style;
  if (box.depth === 0 && !box.isFloating) {
    return {
      fill: custom?.background ?? theme.rootBackground,
      stroke: custom?.borderColor ?? theme.rootBorder,
      text: custom?.color ?? theme.rootColor,
    };
  }
  if (box.depth === 1 && !box.isFloating) {
    return {
      fill: custom?.background ?? theme.mainBackground,
      stroke: custom?.borderColor ?? box.branchColor ?? theme.mainBorder,
      text: custom?.color ?? theme.mainColor,
    };
  }
  return {
    fill:
      custom?.background ??
      (theme.nodeBackground === "transparent" ? theme.background : theme.nodeBackground),
    stroke: custom?.borderColor ?? box.branchColor ?? theme.nodeBorder,
    text: custom?.color ?? theme.nodeColor,
  };
}

function buildDrawioVertexStyle(box: NodeBox, theme: MindMapThemeTokens): string {
  const { fill, stroke, text } = getNodeDrawioColors(box, theme);
  const fillCol = toDrawioColor(fill);
  const strokeCol = toDrawioColor(stroke);
  const textCol = toDrawioColor(text);
  const shape = box.node.style?.shape ?? "rounded";
  const strokeWidth =
    box.depth === 0 && !box.isFloating ? 2 : box.depth === 1 && !box.isFloating ? 1.8 : 1.2;

  const parts: string[] = [
    "whiteSpace=wrap",
    "html=1",
    `fontColor=${textCol.hex}`,
    `fontSize=${box.measured.fontSize}`,
    `strokeWidth=${strokeWidth}`,
  ];

  if (shape === "pill") {
    parts.push(
      `fillColor=${fillCol.hex}`,
      `strokeColor=${strokeCol.hex}`,
      "rounded=1",
      "arcSize=50"
    );
  } else if (shape === "rounded") {
    parts.push(
      `fillColor=${fillCol.hex}`,
      `strokeColor=${strokeCol.hex}`,
      "rounded=1",
      "arcSize=18"
    );
  } else if (shape === "underline") {
    const lineCol = toDrawioColor(box.branchColor || stroke);
    parts.push(
      "shape=partialRectangle",
      "top=0",
      "left=0",
      "right=0",
      "bottom=1",
      "fillColor=none",
      `strokeColor=${lineCol.hex}`
    );
  } else if (shape === "none") {
    parts.push("fillColor=none", "strokeColor=none");
  } else {
    parts.push(`fillColor=${fillCol.hex}`, `strokeColor=${strokeCol.hex}`, "rounded=0");
  }

  if (fillCol.opacity !== undefined && fillCol.opacity < 100) {
    parts.push(`fillOpacity=${fillCol.opacity}`);
  }
  if (box.node.style?.borderStyle === "dashed") {
    parts.push("dashed=1");
  } else if (box.node.style?.borderStyle === "dotted") {
    parts.push("dashed=1", "dashPattern=1 3");
  }

  let fontStyleFlags = 0;
  if (box.measured.fontWeight === "bold") fontStyleFlags |= 1;
  if (box.measured.fontStyle === "italic") fontStyleFlags |= 2;
  if (fontStyleFlags > 0) parts.push(`fontStyle=${fontStyleFlags}`);

  return `${parts.join(";")};`;
}

interface ParsedSvgSubpath {
  points: Array<[number, number]>;
  closed: boolean;
  curved: boolean;
}

function sampleCubicBezier(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const t of [0.25, 0.5, 0.75, 1]) {
    const u = 1 - t;
    const x = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
    const y = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
    out.push([x, y]);
  }
  return out;
}

function sampleQuadBezier(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number
): Array<[number, number]> {
  return [
    [0.25 * x0 + 0.5 * cx + 0.25 * x1, 0.25 * y0 + 0.5 * cy + 0.25 * y1],
    [x1, y1],
  ];
}

function parseSvgSubpaths(d: string): ParsedSvgSubpath[] {
  const tokens = d.match(/[a-zA-Z]|-?\d+(?:\.\d+)?/g);
  if (!tokens) return [];

  const subpaths: ParsedSvgSubpath[] = [];
  let cur: ParsedSvgSubpath | null = null;
  let cx = 0;
  let cy = 0;
  let i = 0;
  let cmd = "";

  const num = (): number => Number.parseFloat(tokens[i++] ?? "0");

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === "Z" || cmd === "z") {
        if (cur && cur.points.length >= 2) {
          cur.closed = true;
          cur.points.push([...cur.points[0]]);
          cx = cur.points[0][0];
          cy = cur.points[0][1];
        }
        continue;
      }
    }

    if (cmd === "M") {
      cx = num();
      cy = num();
      cur = { points: [[cx, cy]], closed: false, curved: false };
      subpaths.push(cur);
      cmd = "L";
    } else if (cmd === "L") {
      cx = num();
      cy = num();
      cur?.points.push([cx, cy]);
    } else if (cmd === "H") {
      cx = num();
      cur?.points.push([cx, cy]);
    } else if (cmd === "V") {
      cy = num();
      cur?.points.push([cx, cy]);
    } else if (cmd === "C") {
      const x1 = num();
      const y1 = num();
      const x2 = num();
      const y2 = num();
      const ex = num();
      const ey = num();
      if (cur) {
        cur.curved = true;
        cur.points.push(...sampleCubicBezier(cx, cy, x1, y1, x2, y2, ex, ey));
      }
      cx = ex;
      cy = ey;
    } else if (cmd === "Q") {
      const qx = num();
      const qy = num();
      const ex = num();
      const ey = num();
      if (cur) {
        cur.curved = true;
        cur.points.push(...sampleQuadBezier(cx, cy, qx, qy, ex, ey));
      }
      cx = ex;
      cy = ey;
    } else {
      i += 1;
    }
  }

  return subpaths.filter(sp => sp.points.length >= 2);
}

function distancePointToBox(px: number, py: number, box: NodeBox): number {
  const dx = Math.max(box.x - px, 0, px - (box.x + box.width));
  const dy = Math.max(box.y - py, 0, py - (box.y + box.height));
  return Math.hypot(dx, dy);
}

const DRAWIO_ICON_MAP: Record<string, string> = {
  "priority:1": "[P1]",
  "priority:2": "[P2]",
  "priority:3": "[P3]",
  "priority:4": "[P4]",
  "priority:5": "[P5]",
  "progress:0": "[0%]",
  "progress:25": "[25%]",
  "progress:50": "[50%]",
  "progress:75": "[75%]",
  "progress:100": "[100%]",
  "flag:red": "🚩",
  "flag:green": "⚑",
  "flag:blue": "🏳",
  "star:gold": "★",
};

function formatDrawioNodeLabel(box: NodeBox): string {
  const prefixes = (box.node.icons ?? [])
    .map(ic => (ic.startsWith("emoji:") ? ic.slice("emoji:".length) : (DRAWIO_ICON_MAP[ic] ?? "")))
    .filter(Boolean);
  const base = prefixes.length > 0 ? `${prefixes.join(" ")} ${box.node.topic}` : box.node.topic;
  return box.node.note ? `${base} 📝` : base;
}

export function exportToDrawio(
  doc: MindMapDocument,
  layout: LayoutResult,
  theme: MindMapThemeTokens
): string {
  const margin = 40;
  const offsetX = margin - layout.bounds.minX;
  const offsetY = margin - layout.bounds.minY;
  const tx = (x: number): string => (x + offsetX).toFixed(1);
  const ty = (y: number): string => (y + offsetY).toFixed(1);

  const cells: string[] = ['        <mxCell id="0"/>', '        <mxCell id="1" parent="0"/>'];

  const boxById = new Map<string, NodeBox>();
  for (const box of layout.nodes) {
    boxById.set(box.id, box);
  }

  const nodeCellIdMap = new Map<string, string>();
  let cellSeq = 1;
  const nextCellId = (): string => {
    cellSeq += 1;
    return `c-${cellSeq}`;
  };
  for (const box of layout.nodes) {
    nodeCellIdMap.set(box.id, nextCellId());
  }

  for (const bnd of layout.boundaries) {
    const cid = nextCellId();
    const fillCol = toDrawioColor(bnd.fill);
    const strokeCol = toDrawioColor(bnd.stroke);
    const labelCol = toDrawioColor(bnd.labelColor);
    const styleParts = [
      "rounded=1",
      "whiteSpace=wrap",
      "html=1",
      `fillColor=${fillCol.hex}`,
      fillCol.opacity !== undefined ? `fillOpacity=${fillCol.opacity}` : "",
      `strokeColor=${strokeCol.hex}`,
      `fontColor=${labelCol.hex}`,
      bnd.dash ? "dashed=1" : "dashed=0",
      "verticalAlign=top",
      "align=left",
      "spacingLeft=8",
      "spacingTop=4",
      "pointerEvents=0",
      "connectable=0",
    ].filter(Boolean);
    cells.push(
      `        <mxCell id="${cid}" value="${escapeXml(bnd.boundary.label ?? "")}" style="${escapeXml(styleParts.join(";"))};" vertex="1" parent="1">\n          <mxGeometry x="${tx(bnd.x)}" y="${ty(bnd.y)}" width="${bnd.width.toFixed(1)}" height="${bnd.height.toFixed(1)}" as="geometry"/>\n        </mxCell>`
    );
  }

  for (const dec of layout.decorations) {
    const subpaths = parseSvgSubpaths(dec.d);
    const strokeCol = toDrawioColor(dec.stroke);
    const sw = dec.kind === "fishbone-spine" ? 2.6 : 2.2;
    for (const sp of subpaths) {
      const cid = nextCellId();
      const [sx, sy] = sp.points[0];
      const [ex, ey] = sp.points[sp.points.length - 1];
      const mid = sp.points.slice(1, -1);
      const midXml =
        mid.length > 0
          ? `\n            <Array as="points">\n${mid.map(([px, py]) => `              <mxPoint x="${tx(px)}" y="${ty(py)}"/>`).join("\n")}\n            </Array>`
          : "";
      const style = `edgeStyle=none;rounded=0;curved=0;html=1;endArrow=none;strokeColor=${strokeCol.hex};strokeWidth=${sw};pointerEvents=0;`;
      cells.push(
        `        <mxCell id="${cid}" value="" style="${escapeXml(style)}" edge="1" parent="1">\n          <mxGeometry relative="1" as="geometry">\n            <mxPoint x="${tx(sx)}" y="${ty(sy)}" as="sourcePoint"/>\n            <mxPoint x="${tx(ex)}" y="${ty(ey)}" as="targetPoint"/>${midXml}\n          </mxGeometry>\n        </mxCell>`
      );
    }
  }

  for (const edge of layout.edges) {
    const src = nodeCellIdMap.get(edge.fromId);
    const dst = nodeCellIdMap.get(edge.toId);
    if (!src || !dst) continue;
    const fromBox = boxById.get(edge.fromId);
    const toBox = boxById.get(edge.toId);
    const edgeCol = toDrawioColor(edge.color);
    const subpaths = parseSvgSubpaths(edge.d);
    const sp = subpaths[0];

    const cid = nextCellId();
    const waypoints = sp && sp.points.length > 2 ? sp.points.slice(1, -1) : [];
    const pointsXml =
      waypoints.length > 0
        ? `\n            <Array as="points">\n${waypoints.map(([px, py]) => `              <mxPoint x="${tx(px)}" y="${ty(py)}"/>`).join("\n")}\n            </Array>`
        : "";

    const attachFromBox =
      !fromBox || !sp || distancePointToBox(sp.points[0][0], sp.points[0][1], fromBox) <= 4;

    const portParts: string[] = [];
    if (attachFromBox && fromBox && sp) {
      const exitX = clamp01((sp.points[0][0] - fromBox.x) / Math.max(1, fromBox.width));
      const exitY = clamp01((sp.points[0][1] - fromBox.y) / Math.max(1, fromBox.height));
      portParts.push(
        `exitX=${exitX.toFixed(2)}`,
        `exitY=${exitY.toFixed(2)}`,
        "exitDx=0",
        "exitDy=0",
        "exitPerimeter=0"
      );
    }
    if (toBox && sp) {
      const endPt = sp.points[sp.points.length - 1];
      const entryX = clamp01((endPt[0] - toBox.x) / Math.max(1, toBox.width));
      const entryY = clamp01((endPt[1] - toBox.y) / Math.max(1, toBox.height));
      portParts.push(
        `entryX=${entryX.toFixed(2)}`,
        `entryY=${entryY.toFixed(2)}`,
        "entryDx=0",
        "entryDy=0",
        "entryPerimeter=0"
      );
    } else if (toBox) {
      const entryX = clamp01((toBox.anchorIn.x - toBox.x) / Math.max(1, toBox.width));
      const entryY = clamp01((toBox.anchorIn.y - toBox.y) / Math.max(1, toBox.height));
      portParts.push(
        `entryX=${entryX.toFixed(2)}`,
        `entryY=${entryY.toFixed(2)}`,
        "entryDx=0",
        "entryDy=0",
        "entryPerimeter=0"
      );
    }

    const curvedFlag = sp?.curved ? 1 : 0;
    const style = [
      "edgeStyle=none",
      `curved=${curvedFlag}`,
      `rounded=${curvedFlag ? 0 : 1}`,
      "html=1",
      "endArrow=none",
      `strokeColor=${edgeCol.hex}`,
      `strokeWidth=${edge.strokeWidth}`,
      edge.dash ? "dashed=1" : "",
      ...portParts,
    ]
      .filter(Boolean)
      .join(";");

    if (attachFromBox || !sp) {
      cells.push(
        `        <mxCell id="${cid}" value="" style="${escapeXml(style)};" edge="1" parent="1" source="${src}" target="${dst}">\n          <mxGeometry relative="1" as="geometry">${pointsXml}\n          </mxGeometry>\n        </mxCell>`
      );
    } else {
      const [sx, sy] = sp.points[0];
      cells.push(
        `        <mxCell id="${cid}" value="" style="${escapeXml(style)};" edge="1" parent="1" target="${dst}">\n          <mxGeometry relative="1" as="geometry">\n            <mxPoint x="${tx(sx)}" y="${ty(sy)}" as="sourcePoint"/>${pointsXml}\n          </mxGeometry>\n        </mxCell>`
      );
    }
  }

  const orderedNodes = [
    ...layout.nodes.filter(n => !n.isFloating),
    ...layout.nodes.filter(n => n.isFloating),
  ];
  for (const box of orderedNodes) {
    const cid = nodeCellIdMap.get(box.id) ?? nextCellId();
    const style = buildDrawioVertexStyle(box, theme);
    const valueAttr = escapeXml(formatDrawioNodeLabel(box));
    const linkAttr = box.node.hyperlink ? ` link="${escapeXml(box.node.hyperlink)}"` : "";
    const tipAttr = box.node.note ? ` tooltip="${escapeXml(box.node.note)}"` : "";
    cells.push(
      `        <mxCell id="${cid}" value="${valueAttr}" style="${escapeXml(style)}" vertex="1" parent="1"${linkAttr}${tipAttr}>\n          <mxGeometry x="${tx(box.x)}" y="${ty(box.y)}" width="${box.width.toFixed(1)}" height="${box.height.toFixed(1)}" as="geometry"/>\n        </mxCell>`
    );
  }

  for (const sum of layout.summaries) {
    const sumCol = toDrawioColor(sum.color);
    const subpaths = parseSvgSubpaths(sum.d);
    const sp = subpaths[0];
    if (sp && sp.points.length >= 2) {
      const bracketCid = nextCellId();
      const [sx, sy] = sp.points[0];
      const [ex, ey] = sp.points[sp.points.length - 1];
      const mid = sp.points.slice(1, -1);
      const midXml =
        mid.length > 0
          ? `\n            <Array as="points">\n${mid.map(([px, py]) => `              <mxPoint x="${tx(px)}" y="${ty(py)}"/>`).join("\n")}\n            </Array>`
          : "";
      const bStyle = `edgeStyle=none;rounded=1;curved=1;html=1;endArrow=none;strokeColor=${sumCol.hex};strokeWidth=2;`;
      cells.push(
        `        <mxCell id="${bracketCid}" value="" style="${escapeXml(bStyle)}" edge="1" parent="1">\n          <mxGeometry relative="1" as="geometry">\n            <mxPoint x="${tx(sx)}" y="${ty(sy)}" as="sourcePoint"/>\n            <mxPoint x="${tx(ex)}" y="${ty(ey)}" as="targetPoint"/>${midXml}\n          </mxGeometry>\n        </mxCell>`
      );
    }

    if (sum.summary.label) {
      const cid = nextCellId();
      const estW = Math.max(48, sum.summary.label.length * 14 + 8);
      const align =
        sum.textAnchor === "start" ? "left" : sum.textAnchor === "end" ? "right" : "center";
      const labelX =
        sum.textAnchor === "start"
          ? sum.labelX
          : sum.textAnchor === "end"
            ? sum.labelX - estW
            : sum.labelX - estW / 2;
      const style = `text;html=1;align=${align};verticalAlign=middle;strokeColor=none;fillColor=none;fontColor=${sumCol.hex};fontSize=12;fontStyle=1;spacing=0;`;
      cells.push(
        `        <mxCell id="${cid}" value="${escapeXml(sum.summary.label)}" style="${escapeXml(style)}" vertex="1" parent="1">\n          <mxGeometry x="${tx(labelX)}" y="${ty(sum.labelY - 12)}" width="${estW}" height="24" as="geometry"/>\n        </mxCell>`
      );
    }
  }

  const bgCol = toDrawioColor(theme.background);
  for (const rel of layout.relations) {
    const src = nodeCellIdMap.get(rel.relation.from);
    const dst = nodeCellIdMap.get(rel.relation.to);
    if (!src || !dst) continue;
    const fromBox = boxById.get(rel.relation.from);
    const toBox = boxById.get(rel.relation.to);
    const relCol = toDrawioColor(rel.stroke);
    const relLabelCol = toDrawioColor(rel.labelColor);
    const portParts: string[] = [];
    if (fromBox && toBox) {
      const exitX = clamp01((rel.startX - fromBox.x) / Math.max(1, fromBox.width));
      const exitY = clamp01((rel.startY - fromBox.y) / Math.max(1, fromBox.height));
      const entryX = clamp01((rel.endX - toBox.x) / Math.max(1, toBox.width));
      const entryY = clamp01((rel.endY - toBox.y) / Math.max(1, toBox.height));
      portParts.push(
        `exitX=${exitX.toFixed(2)}`,
        `exitY=${exitY.toFixed(2)}`,
        "exitDx=0",
        "exitDy=0",
        "exitPerimeter=0",
        `entryX=${entryX.toFixed(2)}`,
        `entryY=${entryY.toFixed(2)}`,
        "entryDx=0",
        "entryDy=0",
        "entryPerimeter=0"
      );
    }
    const cid = nextCellId();
    const style = [
      "edgeStyle=none",
      "curved=1",
      "html=1",
      `startArrow=${rel.bidirectional ? "classic" : "none"}`,
      "endArrow=classic",
      `strokeColor=${relCol.hex}`,
      `strokeWidth=${rel.strokeWidth}`,
      `fontColor=${relLabelCol.hex}`,
      `labelBackgroundColor=${bgCol.hex}`,
      rel.strokeDasharray ? "dashed=1" : "",
      ...portParts,
    ]
      .filter(Boolean)
      .join(";");
    cells.push(
      `        <mxCell id="${cid}" value="${escapeXml(rel.relation.label ?? "")}" style="${escapeXml(style)};" edge="1" parent="1" source="${src}" target="${dst}">\n          <mxGeometry relative="1" as="geometry">\n            <Array as="points">\n              <mxPoint x="${tx(rel.c1X)}" y="${ty(rel.c1Y)}"/>\n              <mxPoint x="${tx(rel.c2X)}" y="${ty(rel.c2Y)}"/>\n            </Array>\n          </mxGeometry>\n        </mxCell>`
    );
  }

  const pageWidth = Math.max(800, Math.ceil(layout.bounds.width + margin * 2));
  const pageHeight = Math.max(600, Math.ceil(layout.bounds.height + margin * 2));
  const title = doc.title ?? doc.root.topic;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<mxfile host="Starlight Folio" agent="Starlight Folio MindMap" version="21.0.0">',
    `  <diagram id="${escapeXml(doc.id ?? "mindmap-1")}" name="${escapeXml(title)}">`,
    `    <mxGraphModel dx="0" dy="0" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${pageWidth}" pageHeight="${pageHeight}" background="${escapeXml(bgCol.hex === "none" ? "#FFFFFF" : bgCol.hex)}">`,
    "      <root>",
    ...cells,
    "      </root>",
    "    </mxGraphModel>",
    "  </diagram>",
    "</mxfile>",
    "",
  ].join("\n");
}
