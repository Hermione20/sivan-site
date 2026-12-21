import { estimateTextWidthFallback, measureNode } from "../measure.js";
import { findNode } from "../operations.js";
import type {
  BoundaryLayout,
  LayoutBounds,
  LayoutResult,
  MeasureNodeFn,
  MindMapDocument,
  MindMapNode,
  MindMapThemeTokens,
  NodeBox,
  RelationLayout,
  SpineDecoration,
  SummaryLayout,
} from "../types.js";
import { layoutFishboneStructure } from "./fishbone.js";
import { layoutRadialStructure } from "./radial.js";
import { createLayoutContext, fmt, type LayoutItem } from "./shared.js";
import { layoutTimelineStructure } from "./timeline.js";
import { layoutHorizontalSubtreeFromRoot, layoutTreeStructure } from "./tree.js";

export interface ComputeLayoutOptions {
  forceExpandAll?: boolean;
  measure?: MeasureNodeFn;
  nestDepth?: number;
}

function countDescendants(node: MindMapNode): number {
  if (!node.children || node.children.length === 0) return 0;
  let total = node.children.length;
  for (const child of node.children) {
    total += countDescendants(child);
  }
  return total;
}

function buildLayoutTree(
  node: MindMapNode,
  depth: number,
  parentId: string | null,
  branchIndex: number,
  parentBranchColor: string,
  theme: MindMapThemeTokens,
  measure: MeasureNodeFn,
  forceExpandAll: boolean,
  isFloating = false,
  nestDepth = 0
): LayoutItem {
  const palette = theme.palette.length > 0 ? theme.palette : [theme.accentColor];
  let branchColor = parentBranchColor;
  if (depth === 0) {
    branchColor = node.style?.branchColor ?? theme.accentColor;
  } else if (depth === 1) {
    branchColor = node.style?.branchColor ?? palette[branchIndex % palette.length];
  } else if (node.style?.branchColor) {
    branchColor = node.style.branchColor;
  }

  let nestedLayout: LayoutResult | undefined;
  if (node.nestedMap?.doc && node.nestedMap.expanded !== false && nestDepth < 2) {
    nestedLayout = computeLayout(node.nestedMap.doc, theme, {
      forceExpandAll,
      measure,
      nestDepth: nestDepth + 1,
    });
  }

  const measured = measure(node, depth, depth === 0 && !isFloating, theme, nestedLayout);
  const rawChildren = node.children ?? [];
  const hasChildren = rawChildren.length > 0;
  const expanded = forceExpandAll ? true : node.expanded !== false;
  const hiddenChildCount = !expanded && hasChildren ? countDescendants(node) : 0;

  const children =
    expanded && hasChildren
      ? rawChildren.map((child, idx) =>
          buildLayoutTree(
            child,
            depth + 1,
            node.id,
            depth === 0 ? idx : branchIndex,
            branchColor,
            theme,
            measure,
            forceExpandAll,
            isFloating,
            nestDepth
          )
        )
      : [];

  return {
    node,
    depth,
    parentId,
    branchIndex,
    branchColor,
    measured,
    hasChildren,
    expanded,
    hiddenChildCount,
    children,
    isFloating,
  };
}

function collectVisibleSubtreeBoxes(
  rootId: string,
  childrenByParent: Map<string, NodeBox[]>,
  nodeMap: Map<string, NodeBox>,
  out: NodeBox[]
): void {
  const rootBox = nodeMap.get(rootId);
  if (!rootBox) return;
  out.push(rootBox);
  const kids = childrenByParent.get(rootId);
  if (kids) {
    for (const k of kids) {
      collectVisibleSubtreeBoxes(k.id, childrenByParent, nodeMap, out);
    }
  }
}

function unionBoxes(
  boxes: NodeBox[]
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (boxes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  return { minX, minY, maxX, maxY };
}

function buildChildrenIndex(nodes: NodeBox[]): Map<string, NodeBox[]> {
  const map = new Map<string, NodeBox[]>();
  for (const box of nodes) {
    if (box.parentId) {
      const list = map.get(box.parentId) ?? [];
      list.push(box);
      map.set(box.parentId, list);
    }
  }
  return map;
}

/**
 * Resolves visible child boxes in the parent's **document child order** (not layout-split order),
 * fixing summary & boundary range misalignment in bidirectional `"mindmap"` layouts where
 * root children are partitioned across left and right branches.
 */
function resolveOrderedChildren(
  doc: MindMapDocument,
  parentId: string,
  nodeMap: Map<string, NodeBox>,
  childrenByParent: Map<string, NodeBox[]>
): NodeBox[] {
  const parentNode = findNode(doc, parentId);
  if (parentNode?.children && parentNode.children.length > 0) {
    const ordered: NodeBox[] = [];
    for (const child of parentNode.children) {
      const box = nodeMap.get(child.id);
      if (box) ordered.push(box);
    }
    return ordered;
  }
  return childrenByParent.get(parentId) ?? [];
}

function computeBoundaries(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  nodeMap: Map<string, NodeBox>,
  childrenByParent: Map<string, NodeBox[]>
): BoundaryLayout[] {
  if (!doc.boundaries || doc.boundaries.length === 0) return [];
  const results: BoundaryLayout[] = [];
  const pad = 14;

  for (const b of doc.boundaries) {
    const collected: NodeBox[] = [];
    if (b.targetId) {
      collectVisibleSubtreeBoxes(b.targetId, childrenByParent, nodeMap, collected);
    } else if (b.parentId) {
      const kids = resolveOrderedChildren(doc, b.parentId, nodeMap, childrenByParent);
      if (kids.length === 0) continue;
      const start = Math.max(0, b.start ?? 0);
      const end = Math.min(kids.length - 1, b.end ?? kids.length - 1);
      for (let i = start; i <= end; i++) {
        collectVisibleSubtreeBoxes(kids[i].id, childrenByParent, nodeMap, collected);
      }
    }

    const rect = unionBoxes(collected);
    if (!rect) continue;

    const topPad = b.label ? pad + 18 : pad;
    const x = fmt(rect.minX - pad);
    const y = fmt(rect.minY - topPad);
    const width = fmt(rect.maxX - rect.minX + pad * 2);
    const height = fmt(rect.maxY - rect.minY + pad + topPad);

    results.push({
      boundary: b,
      x,
      y,
      width,
      height,
      labelX: fmt(x + 12),
      labelY: fmt(y + 15),
      stroke: b.style?.stroke ?? theme.boundaryStroke,
      fill: b.style?.fill ?? theme.boundaryFill,
      dash: b.style?.dash ?? true,
      labelColor: b.style?.labelColor ?? b.style?.stroke ?? theme.boundaryStroke,
    });
  }
  return results;
}

function computeSummaries(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  nodeMap: Map<string, NodeBox>,
  childrenByParent: Map<string, NodeBox[]>
): SummaryLayout[] {
  if (!doc.summaries || doc.summaries.length === 0) return [];
  const results: SummaryLayout[] = [];

  for (const s of doc.summaries) {
    const kids = resolveOrderedChildren(doc, s.parentId, nodeMap, childrenByParent);
    if (kids.length === 0) continue;
    const start = Math.max(0, Math.min(s.start, kids.length - 1));
    const end = Math.max(start, Math.min(s.end, kids.length - 1));

    const collected: NodeBox[] = [];
    for (let i = start; i <= end; i++) {
      collectVisibleSubtreeBoxes(kids[i].id, childrenByParent, nodeMap, collected);
    }

    const rect = unionBoxes(collected);
    if (!rect) continue;

    const firstSide = kids[start].side;
    const color = s.style?.stroke ?? theme.summaryColor;

    if (firstSide === "bottom" || firstSide === "top") {
      const isTop = firstSide === "top";
      const sign = isTop ? -1 : 1;
      const baseY = isTop ? rect.minY - 10 : rect.maxY + 10;
      const tipY = baseY + sign * 16;
      const midX = (rect.minX + rect.maxX) / 2;
      const braceY = baseY + sign * 8;
      const d = [
        `M ${fmt(rect.minX)} ${fmt(baseY)}`,
        `Q ${fmt(rect.minX)} ${fmt(braceY)} ${fmt(Math.min(midX, rect.minX + 12))} ${fmt(braceY)}`,
        `L ${fmt(Math.max(rect.minX, midX - 8))} ${fmt(braceY)}`,
        `Q ${fmt(midX)} ${fmt(braceY)} ${fmt(midX)} ${fmt(tipY)}`,
        `Q ${fmt(midX)} ${fmt(braceY)} ${fmt(Math.min(rect.maxX, midX + 8))} ${fmt(braceY)}`,
        `L ${fmt(Math.max(midX, rect.maxX - 12))} ${fmt(braceY)}`,
        `Q ${fmt(rect.maxX)} ${fmt(braceY)} ${fmt(rect.maxX)} ${fmt(baseY)}`,
      ].join(" ");
      results.push({
        summary: s,
        d,
        labelX: fmt(midX),
        labelY: fmt(tipY + (isTop ? -8 : 16)),
        textAnchor: "middle",
        color: s.style?.labelColor ?? color,
      });
    } else {
      const isLeft = firstSide === "left";
      const sign = isLeft ? -1 : 1;
      const baseX = isLeft ? rect.minX - 10 : rect.maxX + 10;
      const tipX = baseX + sign * 16;
      const braceX = baseX + sign * 8;
      const midY = (rect.minY + rect.maxY) / 2;
      const d = [
        `M ${fmt(baseX)} ${fmt(rect.minY)}`,
        `Q ${fmt(braceX)} ${fmt(rect.minY)} ${fmt(braceX)} ${fmt(Math.min(midY, rect.minY + 12))}`,
        `L ${fmt(braceX)} ${fmt(Math.max(rect.minY, midY - 8))}`,
        `Q ${fmt(braceX)} ${fmt(midY)} ${fmt(tipX)} ${fmt(midY)}`,
        `Q ${fmt(braceX)} ${fmt(midY)} ${fmt(braceX)} ${fmt(Math.min(rect.maxY, midY + 8))}`,
        `L ${fmt(braceX)} ${fmt(Math.max(midY, rect.maxY - 12))}`,
        `Q ${fmt(braceX)} ${fmt(rect.maxY)} ${fmt(baseX)} ${fmt(rect.maxY)}`,
      ].join(" ");
      results.push({
        summary: s,
        d,
        labelX: fmt(tipX + sign * 8),
        labelY: fmt(midY + 4),
        textAnchor: isLeft ? "end" : "start",
        color: s.style?.labelColor ?? color,
      });
    }
  }
  return results;
}

function intersectRectEdge(
  box: NodeBox,
  targetX: number,
  targetY: number
): { x: number; y: number } {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = targetX - cx;
  const dy = targetY - cy;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    return { x: cx, y: cy };
  }
  const hw = box.width / 2;
  const hh = box.height / 2;
  const tx = Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Infinity;
  const ty = Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return {
    x: cx + dx * t,
    y: cy + dy * t,
  };
}

interface Rect2D {
  x: number;
  y: number;
  w: number;
  h: number;
}

function rectsOverlap(a: Rect2D, b: Rect2D, pad = 4): boolean {
  return (
    a.x - pad < b.x + b.w && a.x + a.w + pad > b.x && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y
  );
}

function evalCubicPoint(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  p3: { x: number; y: number },
  t: number
): { x: number; y: number } {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
  };
}

function estimateRelationLabelWidth(label: string): number {
  let units = 0;
  for (const ch of label) {
    const cp = ch.codePointAt(0) ?? 0;
    units += cp >= 0x2e80 ? 12 : 6.8;
  }
  return Math.max(36, Math.ceil(units) + 14);
}

function computeRelations(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  nodeMap: Map<string, NodeBox>,
  allNodes: NodeBox[]
): RelationLayout[] {
  if (!doc.relations || doc.relations.length === 0) return [];
  const results: RelationLayout[] = [];
  const placedLabelRects: Rect2D[] = [];

  let cxSum = 0;
  let cySum = 0;
  for (const n of allNodes) {
    cxSum += n.x + n.width / 2;
    cySum += n.y + n.height / 2;
  }
  const graphCx = allNodes.length > 0 ? cxSum / allNodes.length : 0;
  const graphCy = allNodes.length > 0 ? cySum / allNodes.length : 0;

  for (const rel of doc.relations) {
    const fromBox = nodeMap.get(rel.from);
    const toBox = nodeMap.get(rel.to);
    if (!fromBox || !toBox) continue;

    const fromCx = fromBox.x + fromBox.width / 2;
    const fromCy = fromBox.y + fromBox.height / 2;
    const toCx = toBox.x + toBox.width / 2;
    const toCy = toBox.y + toBox.height / 2;

    const dx = toCx - fromCx;
    const dy = toCy - fromCy;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const baseBend = Math.min(100, Math.max(36, dist * 0.25));

    const hasCustomDelta =
      (rel.delta1 && (rel.delta1.x !== 0 || rel.delta1.y !== 0)) ||
      (rel.delta2 && (rel.delta2.x !== 0 || rel.delta2.y !== 0));

    const otherBoxes = allNodes.filter(b => b.id !== fromBox.id && b.id !== toBox.id);
    const labelW = rel.label ? estimateRelationLabelWidth(rel.label) : 0;
    const labelH = rel.label ? 20 : 0;

    const midX = (fromCx + toCx) / 2;
    const midY = (fromCy + toCy) / 2;
    const outDot = (midX - graphCx) * nx + (midY - graphCy) * ny;
    const prefSign = outDot >= 0 ? 1 : -1;

    const candidates = hasCustomDelta
      ? [{ sign: 1, mult: 1 }]
      : [
          { sign: prefSign, mult: 1 },
          { sign: -prefSign, mult: 1 },
          { sign: prefSign, mult: 1.55 },
          { sign: -prefSign, mult: 1.55 },
          { sign: prefSign, mult: 2.2 },
          { sign: -prefSign, mult: 2.2 },
          { sign: prefSign, mult: 2.9 },
        ];

    let bestScore = Infinity;
    let bestStart = { x: fromCx, y: fromCy };
    let bestEnd = { x: toCx, y: toCy };
    let bestC1 = { x: fromCx, y: fromCy };
    let bestC2 = { x: toCx, y: toCy };
    let bestLabel = { x: midX, y: midY };

    for (const cand of candidates) {
      const bend = baseBend * cand.mult * cand.sign;
      const c1 = {
        x: fromCx + dx * 0.28 + nx * bend + (rel.delta1?.x ?? 0),
        y: fromCy + dy * 0.28 + ny * bend + (rel.delta1?.y ?? 0),
      };
      const c2 = {
        x: fromCx + dx * 0.72 + nx * bend + (rel.delta2?.x ?? 0),
        y: fromCy + dy * 0.72 + ny * bend + (rel.delta2?.y ?? 0),
      };
      const startPt = intersectRectEdge(fromBox, c1.x, c1.y);
      const endPt = intersectRectEdge(toBox, c2.x, c2.y);

      let curveHits = 0;
      for (const t of [0.16, 0.28, 0.4, 0.5, 0.6, 0.72, 0.84]) {
        const pt = evalCubicPoint(startPt, c1, c2, endPt, t);
        for (const nb of otherBoxes) {
          if (
            pt.x >= nb.x - 4 &&
            pt.x <= nb.x + nb.width + 4 &&
            pt.y >= nb.y - 4 &&
            pt.y <= nb.y + nb.height + 4
          ) {
            curveHits += 1;
            break;
          }
        }
      }

      let chosenLabel = evalCubicPoint(startPt, c1, c2, endPt, 0.5);
      let minLabelPenalty = 0;

      if (rel.label) {
        let bestLPen = Infinity;
        for (const lt of [0.5, 0.4, 0.6, 0.32, 0.68]) {
          const basePt = evalCubicPoint(startPt, c1, c2, endPt, lt);
          for (const dyOff of [0, -18 * cand.sign, 18 * cand.sign]) {
            const lx = basePt.x;
            const ly = basePt.y + dyOff;
            const lRect: Rect2D = {
              x: lx - labelW / 2,
              y: ly - labelH / 2,
              w: labelW,
              h: labelH,
            };
            let pen = Math.abs(lt - 0.5) * 40 + Math.abs(dyOff) * 1.2;
            for (const nb of allNodes) {
              if (rectsOverlap(lRect, { x: nb.x, y: nb.y, w: nb.width, h: nb.height }, 3)) {
                pen += 600;
              }
            }
            for (const pr of placedLabelRects) {
              if (rectsOverlap(lRect, pr, 4)) {
                pen += 450;
              }
            }
            if (pen < bestLPen) {
              bestLPen = pen;
              chosenLabel = { x: lx, y: ly };
            }
          }
        }
        minLabelPenalty = bestLPen;
      }

      const score = curveHits * 900 + minLabelPenalty + (cand.mult - 1) * 35;
      if (score < bestScore) {
        bestScore = score;
        bestStart = startPt;
        bestEnd = endPt;
        bestC1 = c1;
        bestC2 = c2;
        bestLabel = chosenLabel;
        if (score === 0) break;
      }
    }

    if (rel.label) {
      placedLabelRects.push({
        x: bestLabel.x - labelW / 2,
        y: bestLabel.y - labelH / 2,
        w: labelW,
        h: labelH,
      });
    }

    const stroke = rel.style?.stroke ?? theme.relationColor;
    const d = `M ${fmt(bestStart.x)} ${fmt(bestStart.y)} C ${fmt(bestC1.x)} ${fmt(bestC1.y)}, ${fmt(bestC2.x)} ${fmt(bestC2.y)}, ${fmt(bestEnd.x)} ${fmt(bestEnd.y)}`;

    results.push({
      relation: rel,
      d,
      startX: fmt(bestStart.x),
      startY: fmt(bestStart.y),
      endX: fmt(bestEnd.x),
      endY: fmt(bestEnd.y),
      c1X: fmt(bestC1.x),
      c1Y: fmt(bestC1.y),
      c2X: fmt(bestC2.x),
      c2Y: fmt(bestC2.y),
      labelX: fmt(bestLabel.x),
      labelY: fmt(bestLabel.y),
      stroke,
      strokeWidth: rel.style?.strokeWidth ?? 2,
      strokeDasharray: rel.style?.strokeDasharray ?? "5 4",
      labelColor: rel.style?.labelColor ?? stroke,
      bidirectional: Boolean(rel.bidirectional),
    });
  }
  return results;
}

function computeGlobalBounds(
  nodes: NodeBox[],
  boundaries: BoundaryLayout[],
  summaries: SummaryLayout[],
  relations: RelationLayout[],
  decorations: SpineDecoration[]
): LayoutBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const n of nodes) {
    expand(n.x - 16, n.y - 12);
    expand(n.x + n.width + 16, n.y + n.height + 12);
  }
  for (const b of boundaries) {
    expand(b.x, b.y);
    expand(b.x + b.width, b.y + b.height);
    if (b.boundary.label) {
      const lblW = estimateTextWidthFallback(b.boundary.label, 12, "bold") + 16;
      expand(b.labelX, b.labelY - 14);
      expand(b.labelX + lblW, b.labelY + 4);
    }
  }
  for (const s of summaries) {
    const lblW = Math.max(48, estimateTextWidthFallback(s.summary.label, 13, "bold") + 16);
    if (s.textAnchor === "start") {
      expand(s.labelX - 8, s.labelY - 14);
      expand(s.labelX + lblW, s.labelY + 14);
    } else if (s.textAnchor === "end") {
      expand(s.labelX - lblW, s.labelY - 14);
      expand(s.labelX + 8, s.labelY + 14);
    } else {
      expand(s.labelX - lblW / 2, s.labelY - 14);
      expand(s.labelX + lblW / 2, s.labelY + 14);
    }
  }
  for (const r of relations) {
    expand(r.startX, r.startY);
    expand(r.endX, r.endY);
    expand(r.c1X, r.c1Y);
    expand(r.c2X, r.c2Y);
    if (r.relation.label) {
      const pillW = estimateRelationLabelWidth(r.relation.label);
      expand(r.labelX - pillW / 2 - 4, r.labelY - 14);
      expand(r.labelX + pillW / 2 + 4, r.labelY + 14);
    } else {
      expand(r.labelX, r.labelY);
    }
  }
  for (const dec of decorations) {
    const nums = dec.d.match(/-?\d+(?:\.\d+)?/g);
    if (nums) {
      for (let i = 0; i + 1 < nums.length; i += 2) {
        expand(Number(nums[i]), Number(nums[i + 1]));
      }
    }
  }

  if (!Number.isFinite(minX)) {
    return {
      minX: -100,
      minY: -60,
      maxX: 100,
      maxY: 60,
      width: 200,
      height: 120,
    };
  }

  return {
    minX: fmt(minX),
    minY: fmt(minY),
    maxX: fmt(maxX),
    maxY: fmt(maxY),
    width: fmt(Math.max(1, maxX - minX)),
    height: fmt(Math.max(1, maxY - minY)),
  };
}

export function computeLayout(
  doc: MindMapDocument,
  theme: MindMapThemeTokens,
  options: ComputeLayoutOptions = {}
): LayoutResult {
  const forceExpandAll = options.forceExpandAll ?? false;
  const measure = options.measure ?? measureNode;
  const nestDepth = options.nestDepth ?? 0;
  const ctx = createLayoutContext();
  const decorations: SpineDecoration[] = [];

  const rootItem = buildLayoutTree(
    doc.root,
    0,
    null,
    0,
    theme.accentColor,
    theme,
    measure,
    forceExpandAll,
    false,
    nestDepth
  );

  if (doc.structure === "timeline-h" || doc.structure === "timeline-v") {
    layoutTimelineStructure(ctx, rootItem, doc.structure, theme, decorations);
  } else if (doc.structure === "fishbone-left" || doc.structure === "fishbone-right") {
    layoutFishboneStructure(ctx, rootItem, doc.structure, theme, decorations);
  } else if (doc.structure === "radial") {
    layoutRadialStructure(ctx, rootItem, theme);
  } else {
    layoutTreeStructure(ctx, rootItem, doc.structure, theme);
  }

  if (doc.floatingNodes && doc.floatingNodes.length > 0) {
    for (let i = 0; i < doc.floatingNodes.length; i++) {
      const fn = doc.floatingNodes[i];
      const floatingItem = buildLayoutTree(
        fn,
        1,
        null,
        i,
        theme.accentColor,
        theme,
        measure,
        forceExpandAll,
        true,
        nestDepth
      );
      floatingItem.depth = 0;
      layoutHorizontalSubtreeFromRoot(ctx, floatingItem, fn.x, fn.y, 1, theme, false);
    }
  }

  const childrenByParent = buildChildrenIndex(ctx.nodes);
  const boundaries = computeBoundaries(doc, theme, ctx.nodeMap, childrenByParent);
  const summaries = computeSummaries(doc, theme, ctx.nodeMap, childrenByParent);
  const relations = computeRelations(doc, theme, ctx.nodeMap, ctx.nodes);
  const bounds = computeGlobalBounds(ctx.nodes, boundaries, summaries, relations, decorations);

  return {
    structure: doc.structure,
    nodes: ctx.nodes,
    nodeMap: ctx.nodeMap,
    edges: ctx.edges,
    collapseAnchors: ctx.collapseAnchors,
    summaries,
    boundaries,
    relations,
    decorations,
    bounds,
  };
}
