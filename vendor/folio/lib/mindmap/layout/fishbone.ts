import type {
  EdgePath,
  MindMapStructure,
  MindMapThemeTokens,
  NodeBox,
  SpineDecoration,
} from "../types.js";
import {
  addCollapseAnchorForBox,
  fmt,
  getEdgeStrokeWidth,
  smoothHorizontalPath,
  type LayoutContext,
  type LayoutItem,
} from "./shared.js";

const COS60 = 0.5;
const SIN60 = Math.sqrt(3) / 2;
const RIB_V_GAP = 16;
const RIB_H_OFFSET = 26;
const SUBTREE_H_GAP = 28;
const SUBTREE_V_GAP = 10;

interface LocalNode {
  item: LayoutItem;
  x: number;
  y: number;
  side: "top" | "bottom" | "left" | "right";
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  parentId: string;
  edgeFromX: number;
  edgeFromY: number;
  edgeToX: number;
  edgeToY: number;
  isMain: boolean;
  collapseOffsetX: number;
  collapseOffsetY: number;
}

interface SubSpan {
  item: LayoutItem;
  span: number;
  children: SubSpan[];
}

function measureSubSpan(item: LayoutItem): SubSpan {
  if (item.children.length === 0) {
    return { item, span: item.measured.height, children: [] };
  }
  const children = item.children.map(measureSubSpan);
  const childrenSpan =
    children.reduce((s, c) => s + c.span, 0) + (children.length - 1) * SUBTREE_V_GAP;
  return {
    item,
    span: Math.max(item.measured.height, childrenSpan),
    children,
  };
}

function placeSubSpanNodes(
  spanNode: SubSpan,
  anchorX: number,
  centerY: number,
  dir: 1 | -1,
  parentId: string,
  parentOutX: number,
  parentOutY: number,
  outNodes: LocalNode[]
): void {
  const { item } = spanNode;
  const w = item.measured.width;
  const h = item.measured.height;
  const x = dir === 1 ? anchorX : anchorX - w;
  const y = centerY - h / 2;
  const inX = dir === 1 ? x : x + w;
  const outX = dir === 1 ? x + w : x;

  outNodes.push({
    item,
    x,
    y,
    side: dir === 1 ? "right" : "left",
    inX,
    inY: centerY,
    outX,
    outY: centerY,
    parentId,
    edgeFromX: parentOutX,
    edgeFromY: parentOutY,
    edgeToX: inX,
    edgeToY: centerY,
    isMain: false,
    collapseOffsetX: dir * 10,
    collapseOffsetY: 0,
  });

  if (spanNode.children.length === 0) return;

  const childAnchorX = outX + dir * SUBTREE_H_GAP;
  const totalSpan =
    spanNode.children.reduce((s, c) => s + c.span, 0) +
    (spanNode.children.length - 1) * SUBTREE_V_GAP;
  let curY = centerY - totalSpan / 2;

  for (const child of spanNode.children) {
    const cy = curY + child.span / 2;
    placeSubSpanNodes(child, childAnchorX, cy, dir, item.node.id, outX, centerY, outNodes);
    curY += child.span + SUBTREE_V_GAP;
  }
}

function buildLocalRib(
  boneItem: LayoutItem,
  rootId: string,
  dir: 1 | -1,
  ySign: -1 | 1
): {
  nodes: LocalNode[];
  minX: number;
  maxX: number;
  tipX: number;
  tipY: number;
} {
  const nodes: LocalNode[] = [];
  const subSpans = boneItem.children.map(measureSubSpan);

  let curT = 54;
  const subPlacements: Array<{
    spanNode: SubSpan;
    t: number;
    ribX: number;
    ribY: number;
  }> = [];

  for (const sub of subSpans) {
    const neededVertical = sub.span + RIB_V_GAP;
    const stepT = Math.max(40, neededVertical / SIN60);
    const t = curT + stepT * 0.45;
    const ribX = dir * t * COS60;
    const ribY = ySign * t * SIN60;
    subPlacements.push({ spanNode: sub, t, ribX, ribY });
    curT += stepT;
  }

  const tipT = Math.max(104, curT + 28);
  const tipCenterX = dir * tipT * COS60;
  const tipCenterY = ySign * tipT * SIN60;
  const bw = boneItem.measured.width;
  const bh = boneItem.measured.height;
  const bx = tipCenterX - bw / 2;
  const by = ySign === -1 ? tipCenterY - bh : tipCenterY;
  const bInX = dir * (tipT - 12) * COS60;
  const bInY = ySign === -1 ? by + bh : by;
  const bOutY = ySign === -1 ? by : by + bh;

  nodes.push({
    item: boneItem,
    x: bx,
    y: by,
    side: ySign === -1 ? "top" : "bottom",
    inX: bInX,
    inY: bInY,
    outX: tipCenterX,
    outY: bOutY,
    parentId: rootId,
    edgeFromX: 0,
    edgeFromY: 0,
    edgeToX: tipCenterX,
    edgeToY: bInY,
    isMain: true,
    collapseOffsetX: 0,
    collapseOffsetY: ySign * 12,
  });

  for (const sp of subPlacements) {
    const anchorX = sp.ribX + dir * RIB_H_OFFSET;
    placeSubSpanNodes(
      sp.spanNode,
      anchorX,
      sp.ribY,
      dir,
      boneItem.node.id,
      sp.ribX,
      sp.ribY,
      nodes
    );
  }

  let minX = Math.min(0, bx);
  let maxX = Math.max(0, bx + bw);
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x + n.item.measured.width > maxX) {
      maxX = n.x + n.item.measured.width;
    }
  }

  return {
    nodes,
    minX,
    maxX,
    tipX: tipCenterX,
    tipY: bInY,
  };
}

export function layoutFishboneStructure(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  structure: MindMapStructure,
  theme: MindMapThemeTokens,
  decorations: SpineDecoration[]
): void {
  const dir: 1 | -1 = structure === "fishbone-right" ? -1 : 1;
  const rw = rootItem.measured.width;
  const rh = rootItem.measured.height;
  const rootX = -rw / 2;
  const rootY = -rh / 2;
  const spineStartX = dir === 1 ? rootX + rw : rootX;

  const rootBox: NodeBox = {
    id: rootItem.node.id,
    node: rootItem.node,
    parentId: null,
    depth: 0,
    side: "center",
    branchIndex: 0,
    branchColor: rootItem.branchColor,
    x: fmt(rootX),
    y: fmt(rootY),
    width: fmt(rw),
    height: fmt(rh),
    measured: rootItem.measured,
    hiddenChildCount: rootItem.hiddenChildCount,
    hasChildren: rootItem.hasChildren,
    expanded: rootItem.expanded,
    anchorIn: { x: fmt(spineStartX), y: 0 },
    anchorOut: { x: fmt(spineStartX), y: 0 },
  };
  ctx.nodes.push(rootBox);
  ctx.nodeMap.set(rootBox.id, rootBox);

  if (rootItem.hasChildren && !rootItem.expanded) {
    addCollapseAnchorForBox(ctx, rootBox, dir * 11, 0);
  }

  let spineEndX = spineStartX + dir * 140;

  if (rootItem.children.length > 0) {
    let lastTopBound = spineStartX + dir * 24;
    let lastBottomBound = spineStartX + dir * 24;
    let lastSpineAttachX = spineStartX + dir * 16;

    for (let i = 0; i < rootItem.children.length; i++) {
      const bone = rootItem.children[i];
      const ySign: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const rib = buildLocalRib(bone, rootBox.id, dir, ySign);

      let attachX: number;
      if (dir === 1) {
        const sideBound = ySign === -1 ? lastTopBound : lastBottomBound;
        attachX = Math.max(lastSpineAttachX + 52, sideBound + 24 - rib.minX);
        if (ySign === -1) {
          lastTopBound = attachX + rib.maxX;
        } else {
          lastBottomBound = attachX + rib.maxX;
        }
        spineEndX = Math.max(spineEndX, attachX + rib.maxX + 44, attachX + 72);
      } else {
        const sideBound = ySign === -1 ? lastTopBound : lastBottomBound;
        attachX = Math.min(lastSpineAttachX - 52, sideBound - 24 - rib.maxX);
        if (ySign === -1) {
          lastTopBound = attachX + rib.minX;
        } else {
          lastBottomBound = attachX + rib.minX;
        }
        spineEndX = Math.min(spineEndX, attachX + rib.minX - 44, attachX - 72);
      }
      lastSpineAttachX = attachX;

      for (const ln of rib.nodes) {
        const wx = attachX + ln.x;
        const wy = ln.y;
        const box: NodeBox = {
          id: ln.item.node.id,
          node: ln.item.node,
          parentId: ln.parentId,
          depth: ln.item.depth,
          side: ln.side,
          branchIndex: ln.item.branchIndex,
          branchColor: ln.item.branchColor,
          x: fmt(wx),
          y: fmt(wy),
          width: fmt(ln.item.measured.width),
          height: fmt(ln.item.measured.height),
          measured: ln.item.measured,
          hiddenChildCount: ln.item.hiddenChildCount,
          hasChildren: ln.item.hasChildren,
          expanded: ln.item.expanded,
          anchorIn: { x: fmt(attachX + ln.inX), y: fmt(ln.inY) },
          anchorOut: { x: fmt(attachX + ln.outX), y: fmt(ln.outY) },
          angle: ln.isMain ? (ySign === -1 ? -60 : 60) : 0,
        };
        ctx.nodes.push(box);
        ctx.nodeMap.set(box.id, box);
        addCollapseAnchorForBox(ctx, box, ln.collapseOffsetX, ln.collapseOffsetY);

        const edgePath: EdgePath = ln.isMain
          ? {
              id: `e:${ln.parentId}->${box.id}`,
              fromId: ln.parentId,
              toId: box.id,
              d: `M ${fmt(attachX)} 0 L ${fmt(attachX + ln.edgeToX)} ${fmt(ln.edgeToY)}`,
              color: box.branchColor,
              strokeWidth: getEdgeStrokeWidth(ln.item.depth, theme),
              isMain: true,
            }
          : {
              id: `e:${ln.parentId}->${box.id}`,
              fromId: ln.parentId,
              toId: box.id,
              d: smoothHorizontalPath(
                attachX + ln.edgeFromX,
                ln.edgeFromY,
                attachX + ln.edgeToX,
                ln.edgeToY
              ),
              color: box.branchColor,
              strokeWidth: getEdgeStrokeWidth(ln.item.depth, theme),
              isMain: false,
            };
        ctx.edges.push(edgePath);
      }
    }
  }

  // Horizontal spine + tail fin
  const tailTipX = spineEndX + dir * 28;
  const tailWingY = 26;
  const spineD = [
    `M ${fmt(spineStartX)} 0 L ${fmt(spineEndX)} 0`,
    `M ${fmt(spineEndX)} 0 L ${fmt(tailTipX)} ${fmt(-tailWingY)}`,
    `L ${fmt(spineEndX + dir * 10)} 0`,
    `L ${fmt(tailTipX)} ${fmt(tailWingY)} Z`,
  ].join(" ");

  decorations.push({
    kind: "fishbone-spine",
    d: spineD,
    stroke: theme.accentColor,
    fill: theme.accentColor,
  });
}
