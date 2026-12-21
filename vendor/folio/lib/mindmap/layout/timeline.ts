import type { MindMapStructure, MindMapThemeTokens, SpineDecoration } from "../types.js";
import {
  addCollapseAnchorForBox,
  fmt,
  getEdgeStrokeWidth,
  registerBox,
  smoothHorizontalPath,
  smoothVerticalPath,
  type LayoutContext,
  type LayoutItem,
} from "./shared.js";
import { layoutHorizontalBranch, measureOrgSpan, placeOrgBranch } from "./tree.js";

const AXIS_STEM = 44;
const MILESTONE_STEP_MIN = 56;
const MILESTONE_GAP = 28;
const CHILD_GAP = 32;
const LEAF_GAP = 14;

interface HorizontalSpanNode {
  item: LayoutItem;
  span: number;
  children: HorizontalSpanNode[];
}

function measureHSpan(item: LayoutItem): HorizontalSpanNode {
  if (item.children.length === 0) {
    return { item, span: item.measured.height, children: [] };
  }
  const children = item.children.map(measureHSpan);
  const childrenSpan = children.reduce((s, c) => s + c.span, 0) + (children.length - 1) * LEAF_GAP;
  return {
    item,
    span: Math.max(item.measured.height, childrenSpan),
    children,
  };
}

function layoutHorizontalTimeline(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  theme: MindMapThemeTokens,
  decorations: SpineDecoration[]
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
    { x: rootX, y: 0 },
    { x: rootX + rw, y: 0 }
  );

  if (rootItem.hasChildren && !rootItem.expanded) {
    addCollapseAnchorForBox(ctx, rootBox, 11, 0);
  }

  let axisEndX = rootX + rw + 120;

  if (rootItem.children.length > 0) {
    let lastTopRight = rootX + rw + 24;
    let lastBottomRight = rootX + rw + 24;
    let lastStemX = rootX + rw + 12;

    for (let i = 0; i < rootItem.children.length; i++) {
      const milestone = rootItem.children[i];
      const isTop = i % 2 === 0;
      const spanTree = measureOrgSpan(milestone);
      const halfSpan = spanTree.span / 2;
      const sidePrevRight = isTop ? lastTopRight : lastBottomRight;
      const centerX = Math.max(
        lastStemX + MILESTONE_STEP_MIN,
        sidePrevRight + MILESTONE_GAP + halfSpan
      );

      const dir: -1 | 1 = isTop ? -1 : 1;
      const edgeY = dir * AXIS_STEM;
      const mw = milestone.measured.width;
      const mh = milestone.measured.height;
      const mx = centerX - mw / 2;
      const my = dir === -1 ? edgeY - mh : edgeY;
      const inY = dir === -1 ? my + mh : my;
      const outY = dir === -1 ? my : my + mh;

      const mBox = registerBox(
        ctx,
        milestone,
        mx,
        my,
        isTop ? "top" : "bottom",
        { x: centerX, y: inY },
        { x: centerX, y: outY }
      );
      addCollapseAnchorForBox(ctx, mBox, 0, dir * 11);

      ctx.edges.push({
        id: `e:${rootBox.id}->${mBox.id}`,
        fromId: rootBox.id,
        toId: mBox.id,
        d: smoothVerticalPath(centerX, 0, centerX, inY),
        color: mBox.branchColor,
        strokeWidth: getEdgeStrokeWidth(1, theme),
        isMain: true,
      });

      if (spanTree.children.length > 0) {
        const childEdgeY = outY + dir * CHILD_GAP;
        const totalChildSpan =
          spanTree.children.reduce((s, c) => s + c.span, 0) + (spanTree.children.length - 1) * 20;
        let curX = centerX - totalChildSpan / 2;
        for (const child of spanTree.children) {
          const cx = curX + child.span / 2;
          placeOrgBranch(ctx, child, cx, childEdgeY, dir, mBox.id, centerX, outY, theme);
          curX += child.span + 20;
        }
      }

      if (isTop) {
        lastTopRight = centerX + halfSpan;
      } else {
        lastBottomRight = centerX + halfSpan;
      }
      lastStemX = centerX;
      axisEndX = Math.max(axisEndX, centerX + halfSpan + 48);
    }
  }

  const startX = rootX + rw;
  const arrowSize = 8;
  const d = [
    `M ${fmt(startX)} 0 L ${fmt(axisEndX)} 0`,
    `M ${fmt(axisEndX - arrowSize)} ${fmt(-arrowSize * 0.6)}`,
    `L ${fmt(axisEndX)} 0`,
    `L ${fmt(axisEndX - arrowSize)} ${fmt(arrowSize * 0.6)}`,
  ].join(" ");
  decorations.push({
    kind: "timeline-axis",
    d,
    stroke: theme.accentColor,
  });
}

function layoutVerticalTimeline(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  theme: MindMapThemeTokens,
  decorations: SpineDecoration[]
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
    { x: 0, y: rootY },
    { x: 0, y: rootY + rh }
  );

  if (rootItem.hasChildren && !rootItem.expanded) {
    addCollapseAnchorForBox(ctx, rootBox, 0, 11);
  }

  let axisEndY = rootY + rh + 120;

  if (rootItem.children.length > 0) {
    let lastLeftBottom = rootY + rh + 24;
    let lastRightBottom = rootY + rh + 24;
    let lastStemY = rootY + rh + 12;

    for (let i = 0; i < rootItem.children.length; i++) {
      const milestone = rootItem.children[i];
      const isRight = i % 2 === 0;
      const spanTree = measureHSpan(milestone);
      const halfSpan = spanTree.span / 2;
      const sidePrevBottom = isRight ? lastRightBottom : lastLeftBottom;
      const centerY = Math.max(
        lastStemY + MILESTONE_STEP_MIN,
        sidePrevBottom + MILESTONE_GAP + halfSpan
      );

      const dir: 1 | -1 = isRight ? 1 : -1;
      const mw = milestone.measured.width;
      const mh = milestone.measured.height;
      const mx = dir === 1 ? AXIS_STEM : -AXIS_STEM - mw;
      const my = centerY - mh / 2;
      const inX = dir === 1 ? mx : mx + mw;
      const outX = dir === 1 ? mx + mw : mx;

      const mBox = registerBox(
        ctx,
        milestone,
        mx,
        my,
        isRight ? "right" : "left",
        { x: inX, y: centerY },
        { x: outX, y: centerY }
      );
      addCollapseAnchorForBox(ctx, mBox, dir * 11, 0);

      ctx.edges.push({
        id: `e:${rootBox.id}->${mBox.id}`,
        fromId: rootBox.id,
        toId: mBox.id,
        d: smoothHorizontalPath(0, centerY, inX, centerY),
        color: mBox.branchColor,
        strokeWidth: getEdgeStrokeWidth(1, theme),
        isMain: true,
      });

      if (spanTree.children.length > 0) {
        const childAnchorX = outX + dir * CHILD_GAP;
        const totalSpan =
          spanTree.children.reduce((s, c) => s + c.span, 0) +
          (spanTree.children.length - 1) * LEAF_GAP;
        let curY = centerY - totalSpan / 2;
        for (const child of spanTree.children) {
          const cy = curY + child.span / 2;
          layoutHorizontalBranch(ctx, child, childAnchorX, cy, dir, mBox.id, outX, centerY, theme);
          curY += child.span + LEAF_GAP;
        }
      }

      if (isRight) {
        lastRightBottom = centerY + halfSpan;
      } else {
        lastLeftBottom = centerY + halfSpan;
      }
      lastStemY = centerY;
      axisEndY = Math.max(axisEndY, centerY + halfSpan + 48);
    }
  }

  const startY = rootY + rh;
  const arrowSize = 8;
  const d = [
    `M 0 ${fmt(startY)} L 0 ${fmt(axisEndY)}`,
    `M ${fmt(-arrowSize * 0.6)} ${fmt(axisEndY - arrowSize)}`,
    `L 0 ${fmt(axisEndY)}`,
    `L ${fmt(arrowSize * 0.6)} ${fmt(axisEndY - arrowSize)}`,
  ].join(" ");
  decorations.push({
    kind: "timeline-axis",
    d,
    stroke: theme.accentColor,
  });
}

export function layoutTimelineStructure(
  ctx: LayoutContext,
  rootItem: LayoutItem,
  structure: MindMapStructure,
  theme: MindMapThemeTokens,
  decorations: SpineDecoration[]
): void {
  if (structure === "timeline-v") {
    layoutVerticalTimeline(ctx, rootItem, theme, decorations);
  } else {
    layoutHorizontalTimeline(ctx, rootItem, theme, decorations);
  }
}
