import type { MindMapThemeTokens, NodeBox } from "../types.js";
import {
  addCollapseAnchorForBox,
  fmt,
  getEdgeStrokeWidth,
  registerBox,
  type LayoutContext,
  type LayoutItem,
} from "./shared.js";

function countLeaves(item: LayoutItem): number {
  if (item.children.length === 0) return 1;
  return item.children.reduce((sum, c) => sum + countLeaves(c), 0);
}

interface PolarCandidate {
  item: LayoutItem;
  parentId: string;
  angle: number;
  depth: number;
  radius: number;
  parentAngle: number;
  parentRadius: number;
}

function boxesOverlap(a: NodeBox, b: NodeBox, pad = 12): boolean {
  return (
    a.x - pad < b.x + b.width &&
    a.x + a.width + pad > b.x &&
    a.y - pad < b.y + b.height &&
    a.y + a.height + pad > b.y
  );
}

function collectByDepth(item: LayoutItem, depth: number, out: Map<number, LayoutItem[]>): void {
  const arr = out.get(depth) ?? [];
  arr.push(item);
  out.set(depth, arr);
  for (const child of item.children) {
    collectByDepth(child, depth + 1, out);
  }
}

export function layoutRadialStructure(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  theme: MindMapThemeTokens
): void {
  const rw = rootItem.measured.width;
  const rh = rootItem.measured.height;
  const rootBox = registerBox(
    ctx,
    rootItem,
    -rw / 2,
    -rh / 2,
    "center",
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    0
  );

  if (rootItem.hasChildren && !rootItem.expanded) {
    addCollapseAnchorForBox(ctx, rootBox, rw / 2 + 12, 0);
  }

  if (rootItem.children.length === 0) return;

  // Compute ring radii per depth
  const depthMap = new Map<number, LayoutItem[]>();
  for (const child of rootItem.children) {
    collectByDepth(child, 1, depthMap);
  }

  const maxDepth = Math.max(...depthMap.keys());
  const ringRadius = new Map<number, number>();
  ringRadius.set(0, 0);

  const rootDiag = Math.hypot(rw, rh) / 2;
  let prevR = Math.max(120, rootDiag + 84);

  for (let d = 1; d <= maxDepth; d++) {
    const itemsAtDepth = depthMap.get(d) ?? [];
    const totalArcNeed = itemsAtDepth.reduce(
      (sum, it) => sum + Math.max(it.measured.width * 0.68, it.measured.height) + 20,
      0
    );
    const circMinR = totalArcNeed / (2 * Math.PI);
    const r = Math.max(prevR + (d === 1 ? 40 : 140), circMinR);
    ringRadius.set(d, r);
    prevR = r;
  }

  const candidates: PolarCandidate[] = [];

  const assignSectors = (
    items: LayoutItem[],
    parentId: string,
    startAngle: number,
    endAngle: number,
    parentAngle: number,
    parentRadius: number
  ): void => {
    if (items.length === 0) return;
    const totalLeaves = items.reduce((sum, it) => sum + countLeaves(it), 0);
    const span = endAngle - startAngle;
    let curAngle = startAngle;

    for (const item of items) {
      const weight = countLeaves(item) / Math.max(1, totalLeaves);
      const sectorSpan = span * weight;
      const midAngle = curAngle + sectorSpan / 2;
      const r = ringRadius.get(item.depth) ?? item.depth * 140;

      candidates.push({
        item,
        parentId,
        angle: midAngle,
        depth: item.depth,
        radius: r,
        parentAngle,
        parentRadius,
      });

      if (item.children.length > 0) {
        assignSectors(item.children, item.node.id, curAngle, curAngle + sectorSpan, midAngle, r);
      }
      curAngle += sectorSpan;
    }
  };

  assignSectors(rootItem.children, rootBox.id, -Math.PI, Math.PI, 0, 0);

  // Place candidates level by level and nudge radially to avoid AABB overlaps
  candidates.sort((a, b) => a.depth - b.depth);
  const finalCoords = new Map<string, { cx: number; cy: number; r: number }>();
  finalCoords.set(rootBox.id, { cx: 0, cy: 0, r: 0 });

  for (const cand of candidates) {
    const cos = Math.cos(cand.angle);
    const sin = Math.sin(cand.angle);
    const parentCoord = finalCoords.get(cand.parentId);
    let r = Math.max(cand.radius, (parentCoord?.r ?? 0) + 110);

    const w = cand.item.measured.width;
    const h = cand.item.measured.height;
    let cx = r * cos;
    let cy = r * sin;

    for (let iter = 0; iter < 18; iter++) {
      const probe: NodeBox = {
        id: cand.item.node.id,
        node: cand.item.node,
        parentId: cand.parentId,
        depth: cand.depth,
        side: cos >= 0 ? "right" : "left",
        branchIndex: cand.item.branchIndex,
        branchColor: cand.item.branchColor,
        x: cx - w / 2,
        y: cy - h / 2,
        width: w,
        height: h,
        measured: cand.item.measured,
        hiddenChildCount: cand.item.hiddenChildCount,
        hasChildren: cand.item.hasChildren,
        expanded: cand.item.expanded,
        anchorIn: { x: cx, y: cy },
        anchorOut: { x: cx, y: cy },
      };

      const collided = ctx.nodes.some(existing => boxesOverlap(probe, existing, 12));
      if (!collided) break;
      r += 28;
      cx = r * cos;
      cy = r * sin;
    }

    finalCoords.set(cand.item.node.id, { cx, cy, r });

    const side =
      Math.abs(cos) >= Math.abs(sin) ? (cos >= 0 ? "right" : "left") : sin >= 0 ? "bottom" : "top";

    const inX = cx - cos * (w * 0.35);
    const inY = cy - sin * (h * 0.35);
    const outX = cx + cos * (w * 0.5);
    const outY = cy + sin * (h * 0.5);

    const box = registerBox(
      ctx,
      cand.item,
      cx - w / 2,
      cy - h / 2,
      side,
      { x: inX, y: inY },
      { x: outX, y: outY },
      (cand.angle * 180) / Math.PI
    );

    addCollapseAnchorForBox(ctx, box, cos * 11, sin * 11);

    const pBox = ctx.nodeMap.get(cand.parentId);
    const pCx = pBox ? pBox.x + pBox.width / 2 : 0;
    const pCy = pBox ? pBox.y + pBox.height / 2 : 0;
    const dist = Math.hypot(cx - pCx, cy - pCy);
    const pAngle = cand.parentId === rootBox.id ? cand.angle : cand.parentAngle;
    const ctrlLen = Math.max(24, dist * 0.36);

    const c1x = pCx + Math.cos(pAngle) * ctrlLen;
    const c1y = pCy + Math.sin(pAngle) * ctrlLen;
    const c2x = cx - cos * ctrlLen;
    const c2y = cy - sin * ctrlLen;

    ctx.edges.push({
      id: `e:${cand.parentId}->${box.id}`,
      fromId: cand.parentId,
      toId: box.id,
      d: `M ${fmt(pCx)} ${fmt(pCy)} C ${fmt(c1x)} ${fmt(c1y)}, ${fmt(c2x)} ${fmt(c2y)}, ${fmt(cx)} ${fmt(cy)}`,
      color: box.branchColor,
      strokeWidth: getEdgeStrokeWidth(cand.depth, theme),
      isMain: cand.depth === 1,
    });
  }
}
