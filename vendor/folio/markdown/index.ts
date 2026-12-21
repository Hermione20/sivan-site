import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import type { ResolvedFolioOptions } from "../options.js";
import { remarkIncludes } from "./remark-includes.js";
import { remarkMarker } from "./remark-marker.js";
import { remarkAbbreviations } from "./remark-abbreviations.js";
import { remarkMermaid } from "./remark-mermaid.js";
import { remarkMindmap } from "./remark-mindmap.js";
import { remarkCodeTabs } from "./remark-code-tabs.js";
import { remarkTable } from "./remark-table.js";
import { rehypeImageZoom } from "./rehype-image-zoom.js";
import { rehypeImageAttrs } from "./rehype-image-attrs.js";
import { rehypeFigureMath } from "./rehype-figure-math.js";
import { rehypeTableLayout } from "./rehype-table-layout.js";
import { rehypeCardGrid } from "./rehype-card-grid.js";

export {
  remarkIncludes,
  remarkMarker,
  remarkAbbreviations,
  remarkMermaid,
  remarkMindmap,
  remarkCodeTabs,
  remarkTable,
  rehypeImageZoom,
  rehypeImageAttrs,
  rehypeFigureMath,
  rehypeTableLayout,
  rehypeCardGrid,
};

export interface FolioMarkdownPluginSet {
  remarkPlugins: unknown[];
  rehypePlugins: unknown[];
}

/**
 * Builds the remark and rehype plugin arrays according to Folio's `markdown` and `perf` options.
 */
export function createFolioMarkdownPlugins(
  options: Pick<ResolvedFolioOptions, "markdown" | "perf">,
  rootDir?: string,
  baseUrl?: string
): FolioMarkdownPluginSet {
  const remarkPlugins: unknown[] = [];
  const rehypePlugins: unknown[] = [];

  if (options.markdown.includes) remarkPlugins.push([remarkIncludes, { rootDir }]);
  if (options.markdown.richTable) remarkPlugins.push(remarkTable);
  if (options.markdown.mermaid) remarkPlugins.push(remarkMermaid);
  if (options.markdown.mindmap) remarkPlugins.push([remarkMindmap, { rootDir, baseUrl }]);
  remarkPlugins.push(remarkCodeTabs);
  if (options.markdown.marker) remarkPlugins.push(remarkMarker);
  if (options.markdown.abbreviations) remarkPlugins.push(remarkAbbreviations);
  remarkPlugins.push(remarkMath);

  if (options.markdown.figureMath) {
    rehypePlugins.push([rehypeFigureMath, { katexOutput: options.perf.katexOutput }]);
  }
  if (options.markdown.tableLayout) rehypePlugins.push(rehypeTableLayout);
  rehypePlugins.push([rehypeKatex, { strict: false, output: options.perf.katexOutput }]);
  if (options.perf.imageAttrs) rehypePlugins.push(rehypeImageAttrs);
  if (options.markdown.imageZoom) rehypePlugins.push(rehypeImageZoom);
  rehypePlugins.push(rehypeCardGrid);

  return { remarkPlugins, rehypePlugins };
}
