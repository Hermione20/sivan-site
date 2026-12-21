import type { MindMapStructure, MindMapThemeTokens } from "../types.js";
import {
  addCollapseAnchorForBox,
  elbowTreePath,
  fmt,
  getEdgeStrokeWidth,
  orthoVerticalPath,
  registerBox,
  smoothHorizontalPath,
  type LayoutContext,
  type LayoutItem,
} from "./shared.js";

const H_GAP_ROOT = 54;
const H_GAP_CHILD = 38;
const V_GAP_LEAF = 14;
const H_GAP_ORG = 22;
const V_GAP_ORG = 46;
const TREE_INDENT = 34;
const TREE_V_GAP = 14;
const BRACE_GAP = 56;

interface SpanNode {
  item: LayoutItem;
  span: number;
  children: SpanNode[];
}

function measureHorizontalSpan(item: LayoutItem): SpanNode {
  if (item.children.length === 0) {
    return { item, span: item.measured.height, children: [] };
  }
  const children = item.children.map(measureHorizontalSpan);
  const childrenSpan =
    children.reduce((sum, c) => sum + c.span, 0) + (children.length - 1) * V_GAP_LEAF;
  return {
    item,
    span: Math.max(item.measured.height, childrenSpan),
    children,
  };
}

export function layoutHorizontalBranch(
  ctx: LayoutContext,
  spanNode: SpanNode,
  anchorX: number,
  centerY: number,
  dir: 1 | -1,
  parentId: string,
  parentOutX: number,
  parentOutY: number,
  theme: MindMapThemeTokens,
  useBrace = false
): void {
  const { item } = spanNode;
  const w = item.measured.width;
  const h = item.measured.height;
  const x = dir === 1 ? anchorX : anchorX - w;
  const y = centerY - h / 2;
  const side = dir === 1 ? "right" : "left";

  const inX = dir === 1 ? x : x + w;
  const inY = centerY;
  const outX = dir === 1 ? x + w : x;
  const outY = centerY;

  const box = registerBox(ctx, item, x, y, side, { x: inX, y: inY }, { x: outX, y: outY });
  addCollapseAnchorForBox(ctx, box, dir * 11, 0);

  if (useBrace) {
    const midX = (parentOutX + inX) / 2;
    const d = `M ${fmt(parentOutX)} ${fmt(parentOutY)} C ${fmt(midX)} ${fmt(parentOutY)}, ${fmt(midX)} ${fmt(inY)}, ${fmt(inX)} ${fmt(inY)}`;
    ctx.edges.push({
      id: `e:${parentId}->${box.id}`,
      fromId: parentId,
      toId: box.id,
      d,
      color: box.branchColor,
      strokeWidth: getEdgeStrokeWidth(item.depth, theme),
      isMain: item.depth === 1,
    });
  } else {
    ctx.edges.push({
      id: `e:${parentId}->${box.id}`,
      fromId: parentId,
      toId: box.id,
      d: smoothHorizontalPath(parentOutX, parentOutY, inX, inY),
      color: box.branchColor,
      strokeWidth: getEdgeStrokeWidth(item.depth, theme),
      isMain: item.depth === 1,
    });
  }

  if (spanNode.children.length === 0) return;

  const gap = useBrace ? BRACE_GAP : H_GAP_CHILD;
  const childAnchorX = outX + dir * gap;
  const totalChildrenSpan =
    spanNode.children.reduce((sum, c) => sum + c.span, 0) +
    (spanNode.children.length - 1) * V_GAP_LEAF;
  let curY = centerY - totalChildrenSpan / 2;

  for (const child of spanNode.children) {
    const childCenterY = curY + child.span / 2;
    layoutHorizontalBranch(
      ctx,
      child,
      childAnchorX,
      childCenterY,
      dir,
      box.id,
      outX,
      outY,
      theme,
      useBrace
    );
    curY += child.span + V_GAP_LEAF;
  }
}

export function layoutHorizontalSubtreeFromRoot(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  originX: number,
  originY: number,
  dir: 1 | -1,
  theme: MindMapThemeTokens,
  centeredAtOrigin: boolean,
  useBrace = false
): void {
  const w = rootItem.measured.width;
  const h = rootItem.measured.height;
  const rootX = centeredAtOrigin ? originX - w / 2 : originX;
  const rootY = centeredAtOrigin ? originY - h / 2 : originY;
  const rootCenterY = rootY + h / 2;
  const outX = dir === 1 ? rootX + w : rootX;
  const inX = dir === 1 ? rootX : rootX + w;

  const rootBox = registerBox(
    ctx,
    rootItem,
    rootX,
    rootY,
    "center",
    { x: inX, y: rootCenterY },
    { x: outX, y: rootCenterY }
  );

  if (rootItem.hasChildren && !rootItem.expanded) {
    addCollapseAnchorForBox(ctx, rootBox, dir * 11, 0);
  }

  if (rootItem.children.length === 0) return;

  const spanChildren = rootItem.children.map(measureHorizontalSpan);
  const totalSpan =
    spanChildren.reduce((sum, c) => sum + c.span, 0) + (spanChildren.length - 1) * V_GAP_LEAF;
  const gap = useBrace ? BRACE_GAP : H_GAP_ROOT;
  const childAnchorX = outX + dir * gap;
  let curY = rootCenterY - totalSpan / 2;

  for (const child of spanChildren) {
    const childCenterY = curY + child.span / 2;
    layoutHorizontalBranch(
      ctx,
      child,
      childAnchorX,
      childCenterY,
      dir,
      rootBox.id,
      outX,
      rootCenterY,
      theme,
      useBrace
    );
    curY += child.span + V_GAP_LEAF;
  }
}

function layoutMindMapBidirectional(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  theme: MindMapThemeTokens
): void {
  const rw = rootItem.measured.width;
  const rh = rootItem.measured.height;
  const rootX = -rw / 2;
  const rootY = -rh / 2;

  const rootBox = registerBox(
    ctx,
    rootItem,
    rootX,
    rootY,
    "center",
    { x: 0, y: 0 },
    { x: 0, y: 0 }
  );

  if (rootItem.hasChildren && !rootItem.expanded) {
    addCollapseAnchorForBox(ctx, rootBox, rw / 2 + 11, 0);
  }

  if (rootItem.children.length === 0) return;

  const measuredChildren = rootItem.children.map(measureHorizontalSpan);
  const rightItems: SpanNode[] = [];
  const leftItems: SpanNode[] = [];
  let rightHeight = 0;
  let leftHeight = 0;

  for (const child of measuredChildren) {
    const dir = child.item.node.direction;
    if (dir === "left") {
      leftItems.push(child);
      leftHeight += child.span + V_GAP_LEAF;
    } else if (dir === "right") {
      rightItems.push(child);
      rightHeight += child.span + V_GAP_LEAF;
    } else if (rightHeight <= leftHeight) {
      rightItems.push(child);
      rightHeight += child.span + V_GAP_LEAF;
    } else {
      leftItems.push(child);
      leftHeight += child.span + V_GAP_LEAF;
    }
  }

  const placeSide = (items: SpanNode[], dir: 1 | -1): void => {
    if (items.length === 0) return;
    const totalSpan = items.reduce((sum, c) => sum + c.span, 0) + (items.length - 1) * V_GAP_LEAF;
    const outX = dir === 1 ? rw / 2 : -rw / 2;
    const childAnchorX = outX + dir * H_GAP_ROOT;
    let curY = -totalSpan / 2;

    for (const child of items) {
      const childCenterY = curY + child.span / 2;
      layoutHorizontalBranch(
        ctx,
        child,
        childAnchorX,
        childCenterY,
        dir,
        rootBox.id,
        outX,
        0,
        theme
      );
      curY += child.span + V_GAP_LEAF;
    }
  };

  placeSide(rightItems, 1);
  placeSide(leftItems, -1);
}

export function measureOrgSpan(item: LayoutItem): SpanNode {
  if (item.children.length === 0) {
    return { item, span: item.measured.width, children: [] };
  }
  const children = item.children.map(measureOrgSpan);
  const childrenSpan =
    children.reduce((sum, c) => sum + c.span, 0) + (children.length - 1) * H_GAP_ORG;
  return {
    item,
    span: Math.max(item.measured.width, childrenSpan),
    children,
  };
}

export function placeOrgBranch(
  ctx: LayoutContext,
  spanNode: SpanNode,
  centerX: number,
  edgeY: number,
  dir: 1 | -1,
  parentId: string | null,
  parentOutX: number,
  parentOutY: number,
  theme: MindMapThemeTokens
): void {
  const { item } = spanNode;
  const w = item.measured.width;
  const h = item.measured.height;
  const x = centerX - w / 2;
  const y = dir === 1 ? edgeY : edgeY - h;
  const side = parentId === null ? "center" : dir === 1 ? "bottom" : "top";

  const inY = dir === 1 ? y : y + h;
  const outY = dir === 1 ? y + h : y;

  const box = registerBox(ctx, item, x, y, side, { x: centerX, y: inY }, { x: centerX, y: outY });

  if (item.hasChildren && (parentId !== null || !item.expanded)) {
    addCollapseAnchorForBox(ctx, box, 0, dir * 11);
  }

  if (parentId !== null) {
    ctx.edges.push({
      id: `e:${parentId}->${box.id}`,
      fromId: parentId,
      toId: box.id,
      d: orthoVerticalPath(parentOutX, parentOutY, centerX, inY),
      color: box.branchColor,
      strokeWidth: getEdgeStrokeWidth(item.depth, theme),
      isMain: item.depth === 1,
    });
  }

  if (spanNode.children.length === 0) return;

  const childEdgeY = outY + dir * V_GAP_ORG;
  const totalChildrenSpan =
    spanNode.children.reduce((sum, c) => sum + c.span, 0) +
    (spanNode.children.length - 1) * H_GAP_ORG;
  let curX = centerX - totalChildrenSpan / 2;

  for (const child of spanNode.children) {
    const childCenterX = curX + child.span / 2;
    placeOrgBranch(ctx, child, childCenterX, childEdgeY, dir, box.id, centerX, outY, theme);
    curX += child.span + H_GAP_ORG;
  }
}

function layoutOrgChart(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  dir: 1 | -1,
  theme: MindMapThemeTokens
): void {
  const spanRoot = measureOrgSpan(rootItem);
  const edgeY = dir === 1 ? -rootItem.measured.height / 2 : rootItem.measured.height / 2;
  placeOrgBranch(ctx, spanRoot, 0, edgeY, dir, null, 0, 0, theme);
}

function layoutIndentedTree(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  dir: 1 | -1,
  theme: MindMapThemeTokens
): void {
  let cursorY = -rootItem.measured.height / 2;

  const visit = (
    item: LayoutItem,
    indentX: number,
    parentId: string | null,
    spineX: number,
    parentBottomY: number
  ): void => {
    const w = item.measured.width;
    const h = item.measured.height;
    const x = dir === 1 ? indentX : indentX - w;
    const y = cursorY;
    cursorY += h + TREE_V_GAP;

    const side = parentId === null ? "center" : dir === 1 ? "right" : "left";
    const inX = dir === 1 ? x : x + w;
    const inY = y + h / 2;
    const mySpineX = dir === 1 ? x + 16 : x + w - 16;
    const outY = y + h;

    const box = registerBox(ctx, item, x, y, side, { x: inX, y: inY }, { x: mySpineX, y: outY });

    if (item.hasChildren && (parentId !== null || !item.expanded)) {
      addCollapseAnchorForBox(ctx, box, 0, 10);
    }

    if (parentId !== null) {
      ctx.edges.push({
        id: `e:${parentId}->${box.id}`,
        fromId: parentId,
        toId: box.id,
        d: elbowTreePath(spineX, parentBottomY, inX, inY),
        color: box.branchColor,
        strokeWidth: getEdgeStrokeWidth(item.depth, theme),
        isMain: item.depth === 1,
      });
    }

    const nextIndent = indentX + dir * TREE_INDENT;
    for (const child of item.children) {
      visit(child, nextIndent, box.id, mySpineX, outY);
    }
  };

  const rootAnchorX = dir === 1 ? -rootItem.measured.width / 2 : rootItem.measured.width / 2;
  visit(rootItem, rootAnchorX, null, 0, 0);
}

function layoutBraceDiagram(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  dir: 1 | -1,
  theme: MindMapThemeTokens
): void {
  layoutHorizontalSubtreeFromRoot(ctx, rootItem, 0, 0, dir, theme, true, true);
}

export function layoutTreeStructure(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  structure: MindMapStructure,
  theme: MindMapThemeTokens
): void {
  switch (structure) {
    case "mindmap":
      layoutMindMapBidirectional(ctx, rootItem, theme);
      break;
    case "logic-right":
      layoutHorizontalSubtreeFromRoot(ctx, rootItem, 0, 0, 1, theme, true);
      break;
    case "logic-left":
      layoutHorizontalSubtreeFromRoot(ctx, rootItem, 0, 0, -1, theme, true);
      break;
    case "org-down":
      layoutOrgChart(ctx, rootItem, 1, theme);
      break;
    case "org-up":
      layoutOrgChart(ctx, rootItem, -1, theme);
      break;
    case "tree-right":
      layoutIndentedTree(ctx, rootItem, 1, theme);
      break;
    case "tree-left":
      layoutIndentedTree(ctx, rootItem, -1, theme);
      break;
    case "brace-right":
      layoutBraceDiagram(ctx, rootItem, 1, theme);
      break;
    case "brace-left":
      layoutBraceDiagram(ctx, rootItem, -1, theme);
      break;
    default:
      layoutMindMapBidirectional(ctx, rootItem, theme);
      break;
  }
}
