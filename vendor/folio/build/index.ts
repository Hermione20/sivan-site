export {
  createStarlightProsePerfPatchPlugin,
  patchStarlightProseCss,
  type ProsePatchMode,
} from "./prose-patch.js";
export {
  createDataStoreExternalizerPlugin,
  type DataStoreDirs,
  type DataStoreMode,
} from "./data-store.js";
export { optimizeDistSvg, type BuildLogger, type OptimizeSvgStats } from "./optimize-svg.js";
export {
  buildOgTree,
  collectOgItemsFromDist,
  generateAnthropicColorFromTitle,
  generateOgImages,
  type EditorialPalette,
  type OgItem,
  type OgRenderOptions,
} from "./og.js";
export {
  cleanMarkdownBody,
  collectIndexedDocs,
  demoteHeadings,
  flattenCategories,
  isRestrictedFrontMatter,
  parseFrontMatter,
  resolveRestrictedPolicy,
  type FlatCategorySummary,
  type IndexedDoc,
} from "./content-index.js";
export { degradeMdxBody, degradeMdxDocument, type DegradeMdxOptions } from "./mdx-degrade.js";
export { generateLlmsFiles, type GenerateLlmsResult } from "./llms.js";
export { generateMcpIndexFiles, type GenerateMcpIndexResult } from "./mcp-index.js";
