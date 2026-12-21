import type {
  CollapseAnchor,
  EdgePath,
  LayoutSide,
  MeasuredNodeSize,
  MindMapNode,
  MindMapThemeTokens,
  NodeBox,
} from "../types.js";

export interface LayoutItem {
  node: MindMapNode;
  depth: number;
  parentId: string | null;
  branchIndex: number;
  branchColor: string;
  measured: MeasuredNodeSize;
  hasChildren: boolean;
  expanded: boolean;
  hiddenChildCount: number;
  children: LayoutItem[];
  isFloating?: boolean;
}

export interface LayoutContext {
  nodes: NodeBox[];
  nodeMap: Map<string, NodeBox>;
  edges: EdgePath[];
  collapseAnchors: CollapseAnchor[];
}

export function createLayoutContext(): LayoutContext {
  return {
    nodes: [],
    nodeMap: new Map<string, NodeBox>(),
    edges: [],
    collapseAnchors: [],
  };
}

export function fmt(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function smoothHorizontalPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = x2 - x1;
  const c1x = fmt(x1 + dx * 0.48);
  const c2x = fmt(x1 + dx * 0.52);
  return `M ${fmt(x1)} ${fmt(y1)} C ${c1x} ${fmt(y1)}, ${c2x} ${fmt(y2)}, ${fmt(x2)} ${fmt(y2)}`;
}

export function smoothVerticalPath(x1: number, y1: number, x2: number, y2: number): string {
  const dy = y2 - y1;
  const c1y = fmt(y1 + dy * 0.48);
  const c2y = fmt(y1 + dy * 0.52);
  return `M ${fmt(x1)} ${fmt(y1)} C ${fmt(x1)} ${c1y}, ${fmt(x2)} ${c2y}, ${fmt(x2)} ${fmt(y2)}`;
}

export function orthoVerticalPath(x1: number, y1: number, x2: number, y2: number): string {
  if (Math.abs(x1 - x2) < 1) {
    return `M ${fmt(x1)} ${fmt(y1)} L ${fmt(x2)} ${fmt(y2)}`;
  }
  const midY = (y1 + y2) / 2;
  const r = Math.min(8, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 4);
  const sx = x2 > x1 ? 1 : -1;
  const sy = y2 > y1 ? 1 : -1;
  if (r < 1) {
    return `M ${fmt(x1)} ${fmt(y1)} V ${fmt(midY)} H ${fmt(x2)} V ${fmt(y2)}`;
  }
  return [
    `M ${fmt(x1)} ${fmt(y1)}`,
    `L ${fmt(x1)} ${fmt(midY - sy * r)}`,
    `Q ${fmt(x1)} ${fmt(midY)} ${fmt(x1 + sx * r)} ${fmt(midY)}`,
    `L ${fmt(x2 - sx * r)} ${fmt(midY)}`,
    `Q ${fmt(x2)} ${fmt(midY)} ${fmt(x2)} ${fmt(midY + sy * r)}`,
    `L ${fmt(x2)} ${fmt(y2)}`,
  ].join(" ");
}

export function elbowTreePath(x1: number, y1: number, x2: number, y2: number): string {
  const r = Math.min(8, Math.abs(x2 - x1) * 0.4, Math.abs(y2 - y1) * 0.4);
  const sx = x2 >= x1 ? 1 : -1;
  const sy = y2 >= y1 ? 1 : -1;
  if (r < 1) {
    return `M ${fmt(x1)} ${fmt(y1)} V ${fmt(y2)} H ${fmt(x2)}`;
  }
  return [
    `M ${fmt(x1)} ${fmt(y1)}`,
    `L ${fmt(x1)} ${fmt(y2 - sy * r)}`,
    `Q ${fmt(x1)} ${fmt(y2)} ${fmt(x1 + sx * r)} ${fmt(y2)}`,
    `L ${fmt(x2)} ${fmt(y2)}`,
  ].join(" ");
}

export function addCollapseAnchorForBox(
  ctx: LayoutContext,
  box: NodeBox,
  offsetX: number,
  offsetY: number
): void {
  if (!box.hasChildren) return;
  ctx.collapseAnchors.push({
    nodeId: box.id,
    x: fmt(box.anchorOut.x + offsetX),
    y: fmt(box.anchorOut.y + offsetY),
    expanded: box.expanded,
    hiddenCount: box.hiddenChildCount,
    color: box.branchColor,
  });
}

export function registerBox(
  ctx: LayoutContext,
  item: LayoutItem,
  x: number,
  y: number,
  side: LayoutSide,
  anchorIn: { x: number; y: number },
  anchorOut: { x: number; y: number },
  angle?: number
): NodeBox {
  const box: NodeBox = {
    id: item.node.id,
    node: item.node,
    parentId: item.parentId,
    depth: item.depth,
    side,
    branchIndex: item.branchIndex,
    branchColor: item.branchColor,
    x: fmt(x),
    y: fmt(y),
    width: fmt(item.measured.width),
    height: fmt(item.measured.height),
    measured: item.measured,
    isFloating: item.isFloating,
    hiddenChildCount: item.hiddenChildCount,
    hasChildren: item.hasChildren,
    expanded: item.expanded,
    anchorIn: { x: fmt(anchorIn.x), y: fmt(anchorIn.y) },
    anchorOut: { x: fmt(anchorOut.x), y: fmt(anchorOut.y) },
    ...(angle !== undefined ? { angle: fmt(angle) } : {}),
  };
  ctx.nodes.push(box);
  ctx.nodeMap.set(box.id, box);
  return box;
}

export function getEdgeStrokeWidth(depth: number, theme: MindMapThemeTokens): number {
  if (depth <= 1) return theme.sketch ? 2.6 : 2.8;
  if (depth === 2) return 2;
  return 1.6;
}
