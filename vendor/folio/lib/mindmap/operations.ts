import { mmText } from "./i18n.js";
import { sanitizeHref, sanitizeImageSrc, sanitizeMathMl } from "./sanitize.js";
import type {
  FloatingNode,
  MindMapBoundary,
  MindMapDocument,
  MindMapNode,
  MindMapRelation,
  MindMapStructure,
  MindMapSummary,
  MindMapThemeId,
  NodeCodeToken,
} from "./types.js";

let uidCounter = 0;

export function createUid(prefix = "mm"): string {
  uidCounter += 1;
  const rand = Math.random().toString(36).slice(2, 7);
  const time = Date.now().toString(36).slice(-4);
  return `${prefix}-${time}${uidCounter.toString(36)}${rand}`;
}

function cloneNode(node: MindMapNode, nestDepth = 0): MindMapNode {
  const copy: MindMapNode = {
    id: node.id,
    topic: node.topic,
  };
  if (node.expanded !== undefined) copy.expanded = node.expanded;
  if (node.direction !== undefined) copy.direction = node.direction;
  if (node.style) copy.style = { ...node.style };
  if (node.note !== undefined) copy.note = node.note;
  if (node.icons) copy.icons = [...node.icons];
  if (node.hyperlink !== undefined) copy.hyperlink = node.hyperlink;
  if (node.image) copy.image = { ...node.image };
  if (node.formula) copy.formula = { ...node.formula };
  if (node.code) {
    copy.code = {
      ...node.code,
      tokens: node.code.tokens
        ? node.code.tokens.map(line => line.map(tok => ({ ...tok })))
        : undefined,
    };
  }
  if (node.nestedMap && nestDepth < 2) {
    copy.nestedMap = {
      ...node.nestedMap,
      doc: node.nestedMap.doc ? cloneDoc(node.nestedMap.doc, nestDepth + 1) : undefined,
    };
  }
  if (node.children) copy.children = node.children.map(c => cloneNode(c, nestDepth));
  return copy;
}

function cloneFloatingNode(node: FloatingNode, nestDepth = 0): FloatingNode {
  const base = cloneNode(node, nestDepth);
  return {
    ...base,
    x: node.x,
    y: node.y,
  };
}

export function cloneDoc(doc: MindMapDocument, nestDepth = 0): MindMapDocument {
  const copy: MindMapDocument = {
    format: "folio-mindmap-v1",
    structure: doc.structure,
    theme: doc.theme,
    root: cloneNode(doc.root, nestDepth),
  };
  if (doc.id !== undefined) copy.id = doc.id;
  if (doc.title !== undefined) copy.title = doc.title;
  if (doc.floatingNodes) {
    copy.floatingNodes = doc.floatingNodes.map(fn => cloneFloatingNode(fn, nestDepth));
  }
  if (doc.relations) {
    copy.relations = doc.relations.map(r => ({
      ...r,
      delta1: r.delta1 ? { ...r.delta1 } : undefined,
      delta2: r.delta2 ? { ...r.delta2 } : undefined,
      style: r.style ? { ...r.style } : undefined,
    }));
  }
  if (doc.summaries) {
    copy.summaries = doc.summaries.map(s => ({
      ...s,
      style: s.style ? { ...s.style } : undefined,
    }));
  }
  if (doc.boundaries) {
    copy.boundaries = doc.boundaries.map(b => ({
      ...b,
      style: b.style ? { ...b.style } : undefined,
    }));
  }
  return copy;
}

export function walkNodes(
  root: MindMapNode,
  visitor: (node: MindMapNode, parent: MindMapNode | null, depth: number) => void | boolean,
  parent: MindMapNode | null = null,
  depth = 0
): boolean {
  const res = visitor(root, parent, depth);
  if (res === false) return false;
  if (root.children) {
    for (const child of root.children) {
      const cont = walkNodes(child, visitor, root, depth + 1);
      if (!cont) return false;
    }
  }
  return true;
}

export function findNode(doc: MindMapDocument, id: string): MindMapNode | null {
  let found: MindMapNode | null = null;
  walkNodes(doc.root, node => {
    if (node.id === id) {
      found = node;
      return false;
    }
  });
  if (found) return found;
  if (doc.floatingNodes) {
    for (const fn of doc.floatingNodes) {
      walkNodes(fn, node => {
        if (node.id === id) {
          found = node;
          return false;
        }
      });
      if (found) return found;
    }
  }
  return null;
}

export interface NodeParentInfo {
  parent: MindMapNode | null;
  index: number;
  isFloatingRoot: boolean;
  floatingIndex: number;
}

export function findNodeParent(doc: MindMapDocument, id: string): NodeParentInfo | null {
  if (doc.root.id === id) {
    return {
      parent: null,
      index: -1,
      isFloatingRoot: false,
      floatingIndex: -1,
    };
  }

  let result: NodeParentInfo | null = null;
  walkNodes(doc.root, (node, parent) => {
    if (node.id === id && parent) {
      const index = parent.children?.indexOf(node) ?? -1;
      result = {
        parent,
        index,
        isFloatingRoot: false,
        floatingIndex: -1,
      };
      return false;
    }
  });
  if (result) return result;

  if (doc.floatingNodes) {
    for (let i = 0; i < doc.floatingNodes.length; i++) {
      const fn = doc.floatingNodes[i];
      if (fn.id === id) {
        return {
          parent: null,
          index: -1,
          isFloatingRoot: true,
          floatingIndex: i,
        };
      }
      walkNodes(fn, (node, parent) => {
        if (node.id === id && parent) {
          const index = parent.children?.indexOf(node) ?? -1;
          result = {
            parent,
            index,
            isFloatingRoot: false,
            floatingIndex: i,
          };
          return false;
        }
      });
      if (result) return result;
    }
  }
  return null;
}

export function isDescendant(ancestor: MindMapNode, targetId: string): boolean {
  if (!ancestor.children) return false;
  for (const child of ancestor.children) {
    if (child.id === targetId) return true;
    if (isDescendant(child, targetId)) return true;
  }
  return false;
}

function buildNewNode(partial?: Partial<MindMapNode>): MindMapNode {
  return {
    id: partial?.id ?? createUid("n"),
    topic: partial?.topic ?? mmText("新主题", "New Topic"),
    expanded: partial?.expanded ?? true,
    ...(partial?.direction !== undefined ? { direction: partial.direction } : {}),
    ...(partial?.style ? { style: { ...partial.style } } : {}),
    ...(partial?.note !== undefined ? { note: partial.note } : {}),
    ...(partial?.icons ? { icons: [...partial.icons] } : {}),
    ...(partial?.hyperlink !== undefined ? { hyperlink: partial.hyperlink } : {}),
    ...(partial?.image ? { image: { ...partial.image } } : {}),
    ...(partial?.children ? { children: partial.children.map(c => cloneNode(c)) } : {}),
  };
}

export function addChildNode(
  doc: MindMapDocument,
  parentId: string,
  partial?: Partial<MindMapNode>
): { doc: MindMapDocument; nodeId: string } {
  const next = cloneDoc(doc);
  const parent = findNode(next, parentId);
  const newNode = buildNewNode(partial);
  if (parent) {
    parent.expanded = true;
    if (!parent.children) parent.children = [];
    parent.children.push(newNode);
  }
  return { doc: next, nodeId: newNode.id };
}

export function addSiblingNode(
  doc: MindMapDocument,
  targetId: string,
  partial?: Partial<MindMapNode>,
  position: "before" | "after" = "after"
): { doc: MindMapDocument; nodeId: string } {
  const next = cloneDoc(doc);
  if (targetId === next.root.id) {
    const newNode = buildNewNode(partial);
    next.root.expanded = true;
    if (!next.root.children) next.root.children = [];
    next.root.children.push(newNode);
    return { doc: next, nodeId: newNode.id };
  }

  const info = findNodeParent(next, targetId);
  const newNode = buildNewNode(partial);

  if (!info) {
    return { doc: next, nodeId: newNode.id };
  }

  if (info.isFloatingRoot && next.floatingNodes) {
    const ref = next.floatingNodes[info.floatingIndex];
    const fn: FloatingNode = {
      ...newNode,
      x: ref.x,
      y: ref.y + (position === "before" ? -64 : 64),
    };
    const insertAt = position === "before" ? info.floatingIndex : info.floatingIndex + 1;
    next.floatingNodes.splice(insertAt, 0, fn);
    return { doc: next, nodeId: fn.id };
  }

  if (info.parent && info.parent.children) {
    const insertAt = position === "before" ? info.index : info.index + 1;
    info.parent.children.splice(
      Math.max(0, Math.min(info.parent.children.length, insertAt)),
      0,
      newNode
    );
  }

  return { doc: next, nodeId: newNode.id };
}

export function updateNode(
  doc: MindMapDocument,
  id: string,
  patch: Partial<MindMapNode>
): MindMapDocument {
  const next = cloneDoc(doc);
  const node = findNode(next, id);
  if (!node) return next;

  if (patch.topic !== undefined) node.topic = patch.topic;
  if (patch.expanded !== undefined) node.expanded = patch.expanded;
  if ("direction" in patch) node.direction = patch.direction;
  if ("note" in patch) node.note = patch.note;
  if ("hyperlink" in patch) {
    node.hyperlink = patch.hyperlink ? (sanitizeHref(patch.hyperlink) ?? undefined) : undefined;
  }
  if ("icons" in patch) {
    node.icons = patch.icons ? [...patch.icons] : undefined;
  }
  if ("image" in patch) {
    if (patch.image?.src) {
      const safeSrc = sanitizeImageSrc(patch.image.src);
      node.image = safeSrc ? { ...patch.image, src: safeSrc } : undefined;
    } else {
      node.image = undefined;
    }
  }
  if ("formula" in patch) {
    node.formula = patch.formula
      ? {
          ...patch.formula,
          mathml: patch.formula.mathml ? sanitizeMathMl(patch.formula.mathml) : undefined,
        }
      : undefined;
  }
  if ("code" in patch) {
    node.code = patch.code
      ? {
          ...patch.code,
          tokens: patch.code.tokens
            ? patch.code.tokens.map(line => line.map(tok => ({ ...tok })))
            : undefined,
        }
      : undefined;
  }
  if ("nestedMap" in patch) {
    node.nestedMap = patch.nestedMap
      ? {
          ...patch.nestedMap,
          doc: patch.nestedMap.doc ? cloneDoc(patch.nestedMap.doc, 1) : undefined,
        }
      : undefined;
  }
  if ("style" in patch) {
    if (patch.style === undefined) {
      node.style = undefined;
    } else {
      node.style = { ...(node.style ?? {}), ...patch.style };
    }
  }
  if (patch.children !== undefined) {
    node.children = patch.children.map(c => cloneNode(c));
  }
  return next;
}

function collectSubtreeIds(node: MindMapNode, out: Set<string>): void {
  out.add(node.id);
  if (node.children) {
    for (const c of node.children) collectSubtreeIds(c, out);
  }
}

function pruneReferences(doc: MindMapDocument, removedIds: Set<string>): void {
  if (removedIds.size === 0) return;
  if (doc.relations) {
    doc.relations = doc.relations.filter(r => !removedIds.has(r.from) && !removedIds.has(r.to));
  }
  if (doc.summaries) {
    doc.summaries = doc.summaries.filter(s => !removedIds.has(s.parentId));
  }
  if (doc.boundaries) {
    doc.boundaries = doc.boundaries.filter(
      b =>
        (!b.targetId || !removedIds.has(b.targetId)) && (!b.parentId || !removedIds.has(b.parentId))
    );
  }
}

function filterTreeRemoving(
  node: MindMapNode,
  targets: Set<string>,
  removedIds: Set<string>
): void {
  if (!node.children) return;
  const kept: MindMapNode[] = [];
  for (const child of node.children) {
    if (targets.has(child.id)) {
      collectSubtreeIds(child, removedIds);
    } else {
      filterTreeRemoving(child, targets, removedIds);
      kept.push(child);
    }
  }
  node.children = kept;
}

export function deleteNodes(doc: MindMapDocument, ids: string[]): MindMapDocument {
  const next = cloneDoc(doc);
  const targets = new Set(ids.filter(id => id !== next.root.id));
  if (targets.size === 0) return next;

  const removedIds = new Set<string>();
  filterTreeRemoving(next.root, targets, removedIds);

  if (next.floatingNodes) {
    const keptFloating: FloatingNode[] = [];
    for (const fn of next.floatingNodes) {
      if (targets.has(fn.id)) {
        collectSubtreeIds(fn, removedIds);
      } else {
        filterTreeRemoving(fn, targets, removedIds);
        keptFloating.push(fn);
      }
    }
    next.floatingNodes = keptFloating;
  }

  pruneReferences(next, removedIds);
  return next;
}

export function moveNodes(
  doc: MindMapDocument,
  sourceIds: string[],
  targetId: string,
  position: "before" | "in" | "after"
): MindMapDocument {
  const next = cloneDoc(doc);
  const validSourceIds = sourceIds.filter(id => id !== next.root.id && id !== targetId);
  if (validSourceIds.length === 0) return next;

  const targetNode = findNode(next, targetId);
  if (!targetNode) return next;

  for (const sid of validSourceIds) {
    const srcNode = findNode(next, sid);
    if (!srcNode) continue;
    if (isDescendant(srcNode, targetId)) {
      return next;
    }
  }

  const topSourceIds = validSourceIds.filter(sid => {
    for (const otherId of validSourceIds) {
      if (otherId === sid) continue;
      const otherNode = findNode(next, otherId);
      if (otherNode && isDescendant(otherNode, sid)) return false;
    }
    return true;
  });

  const extracted: MindMapNode[] = [];
  for (const sid of topSourceIds) {
    const info = findNodeParent(next, sid);
    if (!info) continue;
    if (info.isFloatingRoot && next.floatingNodes) {
      const [removed] = next.floatingNodes.splice(info.floatingIndex, 1);
      if (removed) extracted.push(cloneNode(removed));
    } else if (info.parent && info.parent.children) {
      const [removed] = info.parent.children.splice(info.index, 1);
      if (removed) extracted.push(removed);
    }
  }

  if (extracted.length === 0) return next;

  const targetAfter = findNode(next, targetId);
  const targetInfo = findNodeParent(next, targetId);
  if (!targetAfter || !targetInfo) return doc;

  if (position === "in" || targetId === next.root.id) {
    targetAfter.expanded = true;
    if (!targetAfter.children) targetAfter.children = [];
    targetAfter.children.push(...extracted);
    return next;
  }

  if (targetInfo.isFloatingRoot && next.floatingNodes) {
    const ref = next.floatingNodes[targetInfo.floatingIndex];
    const insertAt =
      position === "before" ? targetInfo.floatingIndex : targetInfo.floatingIndex + 1;
    const asFloating = extracted.map((n, idx) => ({
      ...n,
      x: ref.x,
      y: ref.y + (idx + 1) * 60,
    }));
    next.floatingNodes.splice(insertAt, 0, ...asFloating);
    return next;
  }

  if (targetInfo.parent && targetInfo.parent.children) {
    const insertAt = position === "before" ? targetInfo.index : targetInfo.index + 1;
    targetInfo.parent.children.splice(
      Math.max(0, Math.min(targetInfo.parent.children.length, insertAt)),
      0,
      ...extracted
    );
  }

  return next;
}

export function detachToFloating(
  doc: MindMapDocument,
  nodeId: string,
  x: number,
  y: number
): MindMapDocument {
  const next = cloneDoc(doc);
  if (nodeId === next.root.id) return next;
  const info = findNodeParent(next, nodeId);
  if (!info) return next;

  if (info.isFloatingRoot && next.floatingNodes) {
    const fn = next.floatingNodes[info.floatingIndex];
    fn.x = x;
    fn.y = y;
    return next;
  }

  if (info.parent && info.parent.children) {
    const [removed] = info.parent.children.splice(info.index, 1);
    if (removed) {
      if (!next.floatingNodes) next.floatingNodes = [];
      next.floatingNodes.push({ ...removed, x, y });
    }
  }
  return next;
}

export function attachFloatingToNode(
  doc: MindMapDocument,
  floatingId: string,
  targetParentId: string,
  index?: number
): MindMapDocument {
  const next = cloneDoc(doc);
  if (!next.floatingNodes) return next;

  const floatingIdx = next.floatingNodes.findIndex(f => f.id === floatingId);
  if (floatingIdx === -1) return next;

  const targetParent = findNode(next, targetParentId);
  if (!targetParent) return next;

  const floatingNode = next.floatingNodes[floatingIdx];
  if (floatingNode.id === targetParentId || isDescendant(floatingNode, targetParentId)) {
    return next;
  }

  next.floatingNodes.splice(floatingIdx, 1);
  const plainNode = cloneNode(floatingNode);
  targetParent.expanded = true;
  if (!targetParent.children) targetParent.children = [];
  if (index === undefined) {
    targetParent.children.push(plainNode);
  } else {
    const clamped = Math.max(0, Math.min(targetParent.children.length, index));
    targetParent.children.splice(clamped, 0, plainNode);
  }
  return next;
}

export function setNodeExpanded(
  doc: MindMapDocument,
  nodeId: string,
  expanded: boolean
): MindMapDocument {
  return updateNode(doc, nodeId, { expanded });
}

export function expandAllNodes(doc: MindMapDocument): MindMapDocument {
  const next = cloneDoc(doc);
  walkNodes(next.root, node => {
    if (node.children && node.children.length > 0) {
      node.expanded = true;
    }
  });
  if (next.floatingNodes) {
    for (const fn of next.floatingNodes) {
      walkNodes(fn, node => {
        if (node.children && node.children.length > 0) {
          node.expanded = true;
        }
      });
    }
  }
  return next;
}

export function collapseAllNodes(doc: MindMapDocument): MindMapDocument {
  return expandToLevel(doc, 1);
}

export function expandToLevel(doc: MindMapDocument, level: number): MindMapDocument {
  const next = cloneDoc(doc);
  const clampedLevel = Math.max(0, Math.floor(level));
  walkNodes(next.root, (node, _parent, depth) => {
    if (node.children && node.children.length > 0) {
      node.expanded = depth < clampedLevel;
    }
  });
  if (next.floatingNodes) {
    for (const fn of next.floatingNodes) {
      walkNodes(fn, (node, _parent, depth) => {
        if (node.children && node.children.length > 0) {
          node.expanded = depth < clampedLevel;
        }
      });
    }
  }
  return next;
}

export function getDocMaxDepth(doc: MindMapDocument): number {
  let maxDepth = 0;
  walkNodes(doc.root, (_node, _parent, depth) => {
    if (depth > maxDepth) maxDepth = depth;
  });
  if (doc.floatingNodes) {
    for (const fn of doc.floatingNodes) {
      walkNodes(fn, (_node, _parent, depth) => {
        if (depth > maxDepth) maxDepth = depth;
      });
    }
  }
  return Math.max(1, maxDepth);
}

export function addRelation(
  doc: MindMapDocument,
  relation: Omit<MindMapRelation, "id"> & { id?: string }
): { doc: MindMapDocument; relationId: string } {
  const next = cloneDoc(doc);
  if (!next.relations) next.relations = [];
  const id = relation.id ?? createUid("rel");
  next.relations.push({ ...relation, id });
  return { doc: next, relationId: id };
}

export function updateRelation(
  doc: MindMapDocument,
  id: string,
  patch: Partial<MindMapRelation>
): MindMapDocument {
  const next = cloneDoc(doc);
  if (!next.relations) return next;
  const rel = next.relations.find(r => r.id === id);
  if (!rel) return next;
  Object.assign(rel, patch, { id: rel.id });
  return next;
}

export function deleteRelation(doc: MindMapDocument, id: string): MindMapDocument {
  const next = cloneDoc(doc);
  if (!next.relations) return next;
  next.relations = next.relations.filter(r => r.id !== id);
  return next;
}

export function addSummary(
  doc: MindMapDocument,
  summary: Omit<MindMapSummary, "id"> & { id?: string }
): { doc: MindMapDocument; summaryId: string } {
  const next = cloneDoc(doc);
  if (!next.summaries) next.summaries = [];
  const id = summary.id ?? createUid("sum");
  next.summaries.push({ ...summary, id });
  return { doc: next, summaryId: id };
}

export function updateSummary(
  doc: MindMapDocument,
  id: string,
  patch: Partial<MindMapSummary>
): MindMapDocument {
  const next = cloneDoc(doc);
  if (!next.summaries) return next;
  const item = next.summaries.find(s => s.id === id);
  if (!item) return next;
  Object.assign(item, patch, { id: item.id });
  return next;
}

export function deleteSummary(doc: MindMapDocument, id: string): MindMapDocument {
  const next = cloneDoc(doc);
  if (!next.summaries) return next;
  next.summaries = next.summaries.filter(s => s.id !== id);
  return next;
}

export function addBoundary(
  doc: MindMapDocument,
  boundary: Omit<MindMapBoundary, "id"> & { id?: string }
): { doc: MindMapDocument; boundaryId: string } {
  const next = cloneDoc(doc);
  if (!next.boundaries) next.boundaries = [];
  const id = boundary.id ?? createUid("bnd");
  next.boundaries.push({ ...boundary, id });
  return { doc: next, boundaryId: id };
}

export function updateBoundary(
  doc: MindMapDocument,
  id: string,
  patch: Partial<MindMapBoundary>
): MindMapDocument {
  const next = cloneDoc(doc);
  if (!next.boundaries) return next;
  const item = next.boundaries.find(b => b.id === id);
  if (!item) return next;
  Object.assign(item, patch, { id: item.id });
  return next;
}

export function deleteBoundary(doc: MindMapDocument, id: string): MindMapDocument {
  const next = cloneDoc(doc);
  if (!next.boundaries) return next;
  next.boundaries = next.boundaries.filter(b => b.id !== id);
  return next;
}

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

function normalizeNode(raw: unknown, seenIds: Set<string>, nestDepth = 0): MindMapNode {
  const rec = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  let id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : createUid();
  while (seenIds.has(id)) {
    id = createUid();
  }
  seenIds.add(id);

  const node: MindMapNode = {
    id,
    topic: typeof rec.topic === "string" ? rec.topic : mmText("未命名主题", "Untitled"),
    expanded: typeof rec.expanded === "boolean" ? rec.expanded : true,
  };

  if (rec.direction === "left" || rec.direction === "right") {
    node.direction = rec.direction;
  }
  if (rec.style && typeof rec.style === "object") {
    node.style = { ...(rec.style as MindMapNode["style"]) };
  }
  if (typeof rec.note === "string") {
    node.note = rec.note;
  }
  if (Array.isArray(rec.icons)) {
    node.icons = rec.icons.filter((x): x is string => typeof x === "string");
  }
  if (typeof rec.hyperlink === "string") {
    const safeLink = sanitizeHref(rec.hyperlink);
    if (safeLink) node.hyperlink = safeLink;
  }
  if (rec.image && typeof rec.image === "object") {
    const img = rec.image as Record<string, unknown>;
    const safeSrc = typeof img.src === "string" ? sanitizeImageSrc(img.src) : null;
    if (safeSrc) {
      node.image = {
        src: safeSrc,
        ...(typeof img.width === "number" ? { width: img.width } : {}),
        ...(typeof img.height === "number" ? { height: img.height } : {}),
        ...(typeof img.alt === "string" ? { alt: img.alt } : {}),
      };
    }
  }
  if (rec.formula && typeof rec.formula === "object") {
    const f = rec.formula as Record<string, unknown>;
    if (typeof f.tex === "string" && f.tex.trim()) {
      node.formula = {
        tex: f.tex,
        ...(typeof f.displayMode === "boolean" ? { displayMode: f.displayMode } : {}),
        ...(typeof f.mathml === "string" ? { mathml: sanitizeMathMl(f.mathml) } : {}),
      };
    }
  }
  if (rec.code && typeof rec.code === "object") {
    const c = rec.code as Record<string, unknown>;
    if (typeof c.code === "string") {
      node.code = {
        code: c.code,
        ...(typeof c.lang === "string" ? { lang: c.lang } : {}),
        ...(typeof c.title === "string" ? { title: c.title } : {}),
        ...(typeof c.lineNumbers === "boolean" ? { lineNumbers: c.lineNumbers } : {}),
        ...(Array.isArray(c.tokens) ? { tokens: c.tokens as NodeCodeToken[][] } : {}),
      };
    }
  }
  // Enforce strict nestedMap depth cap (< 2) to prevent unbounded recursion
  if (rec.nestedMap && typeof rec.nestedMap === "object" && nestDepth < 2) {
    const nm = rec.nestedMap as Record<string, unknown>;
    const hasSrc = typeof nm.src === "string" && nm.src.trim().length > 0;
    const hasDoc = Boolean(nm.doc && typeof nm.doc === "object");
    if (hasSrc || hasDoc) {
      node.nestedMap = {
        ...(hasSrc ? { src: String(nm.src).trim() } : {}),
        ...(hasDoc ? { doc: normalizeDocument(nm.doc, nestDepth + 1) } : {}),
        ...(typeof nm.expanded === "boolean" ? { expanded: nm.expanded } : {}),
        ...(typeof nm.maxHeight === "number" && Number.isFinite(nm.maxHeight)
          ? { maxHeight: nm.maxHeight }
          : {}),
      };
    }
  }
  if (Array.isArray(rec.children) && rec.children.length > 0) {
    node.children = rec.children.map(child => normalizeNode(child, seenIds, nestDepth));
  }
  return node;
}

export function normalizeDocument(raw: unknown, nestDepth = 0): MindMapDocument {
  const rec = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const seenIds = new Set<string>();

  const structure = VALID_STRUCTURES.has(rec.structure as MindMapStructure)
    ? (rec.structure as MindMapStructure)
    : "mindmap";
  const theme = VALID_THEMES.has(rec.theme as MindMapThemeId)
    ? (rec.theme as MindMapThemeId)
    : "auto";
  const root = normalizeNode(
    rec.root ?? { id: "root", topic: mmText("中心主题", "Central Topic") },
    seenIds,
    nestDepth
  );

  const doc: MindMapDocument = {
    format: "folio-mindmap-v1",
    structure,
    theme,
    root,
  };

  if (typeof rec.id === "string") doc.id = rec.id;
  if (typeof rec.title === "string") doc.title = rec.title;

  if (Array.isArray(rec.floatingNodes)) {
    doc.floatingNodes = rec.floatingNodes.map(item => {
      const fRec = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const base = normalizeNode(fRec, seenIds, nestDepth);
      return {
        ...base,
        x: typeof fRec.x === "number" && Number.isFinite(fRec.x) ? fRec.x : 0,
        y: typeof fRec.y === "number" && Number.isFinite(fRec.y) ? fRec.y : 0,
      };
    });
  }

  if (Array.isArray(rec.relations)) {
    doc.relations = rec.relations
      .filter((r): r is MindMapRelation => Boolean(r && typeof r === "object"))
      .map(r => ({
        ...r,
        id: typeof r.id === "string" && r.id ? r.id : createUid("rel"),
      }));
  }

  if (Array.isArray(rec.summaries)) {
    doc.summaries = rec.summaries
      .filter((s): s is MindMapSummary => Boolean(s && typeof s === "object"))
      .map(s => ({
        ...s,
        id: typeof s.id === "string" && s.id ? s.id : createUid("sum"),
      }));
  }

  if (Array.isArray(rec.boundaries)) {
    doc.boundaries = rec.boundaries
      .filter((b): b is MindMapBoundary => Boolean(b && typeof b === "object"))
      .map(b => ({
        ...b,
        id: typeof b.id === "string" && b.id ? b.id : createUid("bnd"),
      }));
  }

  return doc;
}
