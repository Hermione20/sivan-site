/**
 * Starlight Folio MindMap core type definitions (`folio-mindmap-v1`).
 *
 * Zero DOM / browser API dependencies — shared by the SVG engine, workbench editor,
 * import/export pipelines, offline HTML viewer, and Node conversion CLI.
 */

export type MindMapStructure =
  | "mindmap"
  | "logic-right"
  | "logic-left"
  | "org-down"
  | "org-up"
  | "tree-right"
  | "tree-left"
  | "timeline-h"
  | "timeline-v"
  | "fishbone-left"
  | "fishbone-right"
  | "brace-right"
  | "brace-left"
  | "radial";

export type MindMapThemeId =
  | "auto"
  | "classic"
  | "fresh"
  | "business"
  | "rainbow"
  | "sketch"
  | "night";

export type NodeShape = "rounded" | "rect" | "pill" | "underline" | "none";

export interface NodeStyle {
  color?: string;
  background?: string;
  borderColor?: string;
  borderStyle?: "solid" | "dashed" | "dotted";
  shape?: NodeShape;
  fontSize?: number;
  fontWeight?: "normal" | "bold";
  fontStyle?: "normal" | "italic";
  textDecoration?: "none" | "line-through";
  branchColor?: string;
}

export interface NodeImage {
  /** External/same-origin URL, data URL, or IndexedDB local reference `idb://<id>`. */
  src: string;
  width?: number;
  height?: number;
  alt?: string;
}

export interface NodeFormula {
  /** LaTeX source expression. */
  tex: string;
  /** Display mode centering (default `true`). */
  displayMode?: boolean;
  /** Build-time or client-rendered MathML markup. */
  mathml?: string;
}

export interface NodeCodeToken {
  text: string;
  color?: string;
  darkColor?: string;
  fontStyle?: "normal" | "italic" | "bold";
}

export interface NodeCodeBlock {
  code: string;
  lang?: string;
  title?: string;
  lineNumbers?: boolean;
  /** Pre-tokenized light/dark syntax tokens from Shiki or fallback tokenizer. */
  tokens?: NodeCodeToken[][];
}

export interface NodeNestedMindMap {
  /** Reference to `src/content/mindmaps/<src>.json`. */
  src?: string;
  /** Inline or resolved nested MindMap document (capped to depth < 2). */
  doc?: MindMapDocument;
  /** Whether the nested preview is expanded by default (default `true`). */
  expanded?: boolean;
  /** Max preview canvas height in px. */
  maxHeight?: number;
}

export interface MindMapNode {
  id: string;
  topic: string;
  expanded?: boolean;
  /** Primary branch side in bidirectional `"mindmap"` layout. */
  direction?: "left" | "right";
  style?: NodeStyle;
  /** Optional node note text. */
  note?: string;
  /** Icon / emoji tokens: `priority:1`, `progress:50`, `flag:red`, `star:#eab308`, `emoji:🔥`. */
  icons?: string[];
  hyperlink?: string;
  image?: NodeImage;
  formula?: NodeFormula;
  code?: NodeCodeBlock;
  nestedMap?: NodeNestedMindMap;
  children?: MindMapNode[];
}

export interface FloatingNode extends MindMapNode {
  x: number;
  y: number;
}

export interface MindMapRelationStyle {
  stroke?: string;
  strokeWidth?: number;
  strokeDasharray?: string;
  labelColor?: string;
}

export interface MindMapRelation {
  id: string;
  from: string;
  to: string;
  label?: string;
  bidirectional?: boolean;
  delta1?: { x: number; y: number };
  delta2?: { x: number; y: number };
  style?: MindMapRelationStyle;
}

export interface MindMapSummaryStyle {
  stroke?: string;
  labelColor?: string;
}

export interface MindMapSummary {
  id: string;
  parentId: string;
  start: number;
  end: number;
  label: string;
  style?: MindMapSummaryStyle;
}

export interface MindMapBoundaryStyle {
  stroke?: string;
  fill?: string;
  dash?: boolean;
  labelColor?: string;
}

export interface MindMapBoundary {
  id: string;
  targetId?: string;
  parentId?: string;
  start?: number;
  end?: number;
  label?: string;
  style?: MindMapBoundaryStyle;
}

export interface MindMapDocument {
  format: "folio-mindmap-v1" | "brushup-mindmap-v1";
  id?: string;
  title?: string;
  structure: MindMapStructure;
  theme: MindMapThemeId;
  root: MindMapNode;
  floatingNodes?: FloatingNode[];
  relations?: MindMapRelation[];
  summaries?: MindMapSummary[];
  boundaries?: MindMapBoundary[];
}

export interface MindMapThemeTokens {
  id: MindMapThemeId;
  label: string;
  mode: "light" | "dark";
  background: string;
  gridColor: string;
  rootBackground: string;
  rootColor: string;
  rootBorder: string;
  mainBackground: string;
  mainColor: string;
  mainBorder: string;
  nodeColor: string;
  nodeBackground: string;
  nodeBorder: string;
  selectionColor: string;
  accentColor: string;
  relationColor: string;
  summaryColor: string;
  boundaryStroke: string;
  boundaryFill: string;
  panelBackground: string;
  panelColor: string;
  panelBorder: string;
  palette: string[];
  sketch?: boolean;
}

export type LayoutSide = "center" | "left" | "right" | "top" | "bottom";

export interface MeasuredFormulaBox {
  width: number;
  height: number;
  fontSize: number;
  y: number;
}

export interface MeasuredCodeBox {
  width: number;
  height: number;
  y: number;
  lines: NodeCodeToken[][];
  lineHeight: number;
  headerHeight: number;
  gutterWidth: number;
  showLineNumbers: boolean;
}

export interface MeasuredNestedBox {
  width: number;
  height: number;
  y: number;
  headerHeight: number;
  expanded: boolean;
  nodeCount: number;
  scale: number;
  layout?: LayoutResult;
}

export interface MeasuredNodeSize {
  width: number;
  height: number;
  lines: string[];
  lineHeight: number;
  fontSize: number;
  fontWeight: "normal" | "bold";
  fontStyle: "normal" | "italic";
  textX: number;
  textY: number;
  iconsWidth: number;
  imageBox?: { width: number; height: number };
  formulaBox?: MeasuredFormulaBox;
  codeBox?: MeasuredCodeBox;
  nestedBox?: MeasuredNestedBox;
  badgesWidth: number;
}

export interface NodeBox {
  id: string;
  node: MindMapNode;
  parentId: string | null;
  depth: number;
  side: LayoutSide;
  branchIndex: number;
  branchColor: string;
  x: number;
  y: number;
  width: number;
  height: number;
  measured: MeasuredNodeSize;
  isFloating?: boolean;
  hiddenChildCount: number;
  hasChildren: boolean;
  expanded: boolean;
  anchorIn: { x: number; y: number };
  anchorOut: { x: number; y: number };
  angle?: number;
}

export interface EdgePath {
  id: string;
  fromId: string;
  toId: string;
  d: string;
  color: string;
  strokeWidth: number;
  isMain?: boolean;
  dash?: string;
}

export interface CollapseAnchor {
  nodeId: string;
  x: number;
  y: number;
  expanded: boolean;
  hiddenCount: number;
  color: string;
}

export interface SummaryLayout {
  summary: MindMapSummary;
  d: string;
  labelX: number;
  labelY: number;
  textAnchor: "start" | "end" | "middle";
  color: string;
}

export interface BoundaryLayout {
  boundary: MindMapBoundary;
  x: number;
  y: number;
  width: number;
  height: number;
  labelX: number;
  labelY: number;
  stroke: string;
  fill: string;
  dash: boolean;
  labelColor: string;
}

export interface RelationLayout {
  relation: MindMapRelation;
  d: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  c1X: number;
  c1Y: number;
  c2X: number;
  c2Y: number;
  labelX: number;
  labelY: number;
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  labelColor: string;
  bidirectional: boolean;
}

export interface SpineDecoration {
  kind: "fishbone-spine" | "timeline-axis";
  d: string;
  stroke: string;
  fill?: string;
}

export interface LayoutBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface LayoutResult {
  structure: MindMapStructure;
  nodes: NodeBox[];
  nodeMap: Map<string, NodeBox>;
  edges: EdgePath[];
  collapseAnchors: CollapseAnchor[];
  summaries: SummaryLayout[];
  boundaries: BoundaryLayout[];
  relations: RelationLayout[];
  decorations: SpineDecoration[];
  bounds: LayoutBounds;
}

export type MeasureNodeFn = (
  node: MindMapNode,
  depth: number,
  isRoot: boolean,
  theme: MindMapThemeTokens,
  nestedLayout?: LayoutResult
) => MeasuredNodeSize;

export interface MindMapPermissions {
  allowStructuredExport: boolean;
  allowImageExport: boolean;
  allowOpenEditor: boolean;
}

export const STRUCTURE_OPTIONS: ReadonlyArray<{
  value: MindMapStructure;
  label: string;
  enLabel: string;
}> = [
  { value: "mindmap", label: "思维导图（双向）", enLabel: "Mind Map (Two-sided)" },
  { value: "logic-right", label: "逻辑图（向右）", enLabel: "Logic Chart (Right)" },
  { value: "logic-left", label: "逻辑图（向左）", enLabel: "Logic Chart (Left)" },
  { value: "org-down", label: "组织结构图（向下）", enLabel: "Org Chart (Down)" },
  { value: "org-up", label: "组织结构图（向上）", enLabel: "Org Chart (Up)" },
  { value: "tree-right", label: "树形图（向右）", enLabel: "Tree Chart (Right)" },
  { value: "tree-left", label: "树形图（向左）", enLabel: "Tree Chart (Left)" },
  { value: "timeline-h", label: "时间轴（横向）", enLabel: "Timeline (Horizontal)" },
  { value: "timeline-v", label: "时间轴（纵向）", enLabel: "Timeline (Vertical)" },
  { value: "fishbone-left", label: "鱼骨图（鱼头向左）", enLabel: "Fishbone (Head Left)" },
  { value: "fishbone-right", label: "鱼骨图（鱼头向右）", enLabel: "Fishbone (Head Right)" },
  { value: "brace-right", label: "括号图（向右）", enLabel: "Brace Map (Right)" },
  { value: "brace-left", label: "括号图（向左）", enLabel: "Brace Map (Left)" },
  { value: "radial", label: "放射 / 扇形图", enLabel: "Radial Map" },
];

export const THEME_OPTIONS: ReadonlyArray<{
  value: MindMapThemeId;
  label: string;
  enLabel: string;
}> = [
  { value: "auto", label: "跟随站点主题", enLabel: "Follow Site Theme" },
  { value: "classic", label: "经典学院", enLabel: "Classic Academy" },
  { value: "fresh", label: "清新草木", enLabel: "Fresh Botanical" },
  { value: "business", label: "商务蓝灰", enLabel: "Business Slate" },
  { value: "rainbow", label: "彩虹活力", enLabel: "Rainbow Vivid" },
  { value: "sketch", label: "手绘纸本", enLabel: "Paper Sketch" },
  { value: "night", label: "暗夜霓虹", enLabel: "Night Neon" },
];
