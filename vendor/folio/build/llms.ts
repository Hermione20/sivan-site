import fs from "node:fs";
import path from "node:path";
import {
  cleanMarkdownBody,
  collectIndexedDocs,
  demoteHeadings,
  flattenCategories,
  resolveRestrictedPolicy,
  type FlatCategorySummary,
  type IndexedDoc,
} from "./content-index.js";
import type { BuildLogger } from "./optimize-svg.js";
import type { ResolvedFolioOptions } from "../options.js";

export interface GenerateLlmsResult {
  docsCount: number;
  slicesCount: number;
  llmsTxtPath: string;
  llmsFullPath: string;
}

const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

function pushPolicyBlock(lines: string[], summary: string[]): void {
  lines.push("## Content Usage Policy (AI / Agent Notice)", "");
  for (const item of summary) lines.push(`- ${item}`);
  lines.push("");
}

function renderGroup(
  groupName: string,
  docs: IndexedDoc[],
  siteOrigin: string,
  restrictedNotice: string,
  authorContact: string,
  rootDir: string,
  mindmapDataDir: string
): string[] {
  const lines: string[] = [];
  lines.push(`## ${groupName} (${docs.length})`, "");
  for (const doc of docs) {
    lines.push(`### ${doc.title}`, "");
    lines.push(`- URL: ${siteOrigin}${doc.url}`);
    if (doc.pubDatetime) lines.push(`- Published: ${isoDate(doc.pubDatetime)}`);
    if (doc.modDatetime) lines.push(`- Updated: ${isoDate(doc.modDatetime)}`);
    if (doc.tags.length) lines.push(`- Tags: ${doc.tags.join(", ")}`);
    lines.push("");
    if (doc.description) {
      lines.push(doc.description, "");
    }
    lines.push("---", "");
    if (doc.restricted) {
      lines.push("> **Restricted Content (copying / printing disabled)**", ">");
      for (const line of restrictedNotice.split("\n")) lines.push(`> ${line}`);
      if (authorContact) lines.push("", `> Contact: ${authorContact}`);
      lines.push("");
    } else {
      lines.push(
        demoteHeadings(
          cleanMarkdownBody(doc.body, {
            siteUrl: siteOrigin,
            lang: doc.lang,
            rootDir,
            mindmapDataDir,
          }).trim()
        ),
        ""
      );
    }
  }
  return lines;
}

/**
 * Generates `/llms.txt`, `/llms-full.txt`, and per-top-level-category `/llms/{category}.txt`
 * into the built `outDir` (typically `dist/`).
 */
export function generateLlmsFiles(
  rootDir: string,
  outDir: string,
  siteUrl: string,
  options: ResolvedFolioOptions,
  logger?: BuildLogger
): GenerateLlmsResult | null {
  const llmsCfg = options.geo.llms;
  if (!llmsCfg) return null;

  const siteOrigin = siteUrl.replace(/\/+$/, "");
  const siteName = llmsCfg.siteName || options.site.title || "Starlight Folio";
  const tagline = llmsCfg.tagline || options.site.description || `${siteName} documentation.`;
  const categories = flattenCategories(options);
  const topLevels = categories.filter(c => c.depth === 1);
  const docs = collectIndexedDocs(rootDir, options, llmsCfg.contentPrefix, llmsCfg.extraSources);
  const generatedAt = isoDate(new Date());
  const { notice: restrictedNotice, summary: policySummary } = resolveRestrictedPolicy(options);

  const author = options.geo.author;
  const authorContact = [author.email, author.github, author.url].filter(Boolean).join(" · ");

  const order = categories.map(c => c.fullPath);
  const byPath = new Map<string, FlatCategorySummary>(categories.map(c => [c.fullPath, c]));
  const groups: Array<{ name: string; docs: IndexedDoc[] }> = [];
  for (const fullPath of order) {
    const matched = docs.filter(d => d.cata === fullPath);
    if (matched.length) {
      groups.push({ name: byPath.get(fullPath)?.name ?? fullPath, docs: matched });
    }
  }
  const leftover = docs.filter(d => !order.includes(d.cata));
  if (leftover.length) groups.push({ name: "Other", docs: leftover });

  const mindmapDataDir = "src/content/mindmaps";

  const slicesDir = path.join(outDir, "llms");
  fs.mkdirSync(slicesDir, { recursive: true });
  const slices: Array<{ file: string; name: string; count: number }> = [];

  for (const top of topLevels) {
    const sliceDocs = docs.filter(
      d => d.cata === top.fullPath || d.cata.startsWith(`${top.fullPath}/`)
    );
    if (!sliceDocs.length) continue;
    const file = `${top.path}.txt`;
    const sliceLines: string[] = [
      `# ${siteName} — ${top.name}`,
      "",
      `> Full export of published documents under "${top.name}" on ${siteOrigin}/ (generated ${generatedAt}). Collapsible answer blocks are expanded; restricted entries omit body text.`,
      "",
    ];
    pushPolicyBlock(sliceLines, policySummary);
    sliceLines.push(
      ...renderGroup(
        top.name,
        sliceDocs,
        siteOrigin,
        restrictedNotice,
        authorContact,
        rootDir,
        mindmapDataDir
      )
    );
    fs.writeFileSync(path.join(slicesDir, file), sliceLines.join("\n"), "utf8");
    slices.push({ file, name: top.name, count: sliceDocs.length });
  }

  const indexLines: string[] = [`# ${siteName}`, "", `> ${tagline}`, ""];
  if (llmsCfg.summary) {
    indexLines.push(llmsCfg.summary, "");
  }
  if (llmsCfg.whenToUse?.length) {
    indexLines.push("## When to use", "");
    for (const item of llmsCfg.whenToUse) indexLines.push(`- ${item}`);
    indexLines.push("");
  }
  if (llmsCfg.notFor) {
    indexLines.push(`Not suitable for: ${llmsCfg.notFor}`, "");
  }
  if (options.geo.rawMarkdown) {
    indexLines.push(
      'Clean raw Markdown for each document is available at `/raw/{docId}.md` (advertised via `<link rel="alternate" type="text/markdown">`). Restricted documents return a policy notice instead of body text.',
      ""
    );
  }
  if (options.geo.mcp) {
    const mcpEndpoint = options.geo.mcp.endpoint ?? `${siteOrigin}/mcp`;
    const mcpDocUrl = `${siteOrigin}${options.geo.mcp.docHref}`;
    indexLines.push(
      `MCP-compatible agents can connect to \`${mcpEndpoint}\` (Streamable HTTP, read-only tools: \`search_posts\`, \`get_post\`, \`list_categories\`, \`get_llms_index\`). Connection guide: ${mcpDocUrl}`,
      ""
    );
  }

  pushPolicyBlock(indexLines, policySummary);

  const navLinks = llmsCfg.navLinks ?? [
    { label: "Home", href: "/" },
    ...(options.categories
      ? [{ label: "Categories", href: options.categories.basePath || "/categories" }]
      : []),
    ...(options.search === "page" ? [{ label: "Search", href: "/search" }] : []),
  ];
  if (navLinks.length) {
    indexLines.push("## Navigation", "");
    for (const link of navLinks) {
      const href = /^https?:\/\//i.test(link.href) ? link.href : `${siteOrigin}${link.href}`;
      indexLines.push(`- [${link.label}](${href})`);
    }
    indexLines.push("");
  }

  if (topLevels.length && options.categories) {
    const basePath = options.categories.basePath || "/categories";
    indexLines.push("## Categories", "");
    for (const top of topLevels) {
      const children = categories.filter(c => c.parent === top.fullPath);
      if (children.length) {
        indexLines.push(`### ${top.name}`, "");
        for (const child of children) {
          indexLines.push(`- [${child.name}](${siteOrigin}${basePath}/${child.fullPath}/)`);
        }
        indexLines.push("");
      } else {
        indexLines.push(`- [${top.name}](${siteOrigin}${basePath}/${top.fullPath}/)`);
      }
    }
    if (indexLines[indexLines.length - 1] !== "") indexLines.push("");
  }

  const recent = docs.slice(0, llmsCfg.recentLimit);
  if (recent.length) {
    indexLines.push("## Recent Updates", "");
    for (const doc of recent) {
      const flag = doc.restricted ? " · restricted" : "";
      indexLines.push(`- [${doc.title}](${siteOrigin}${doc.url}) — ${isoDate(doc.date)}${flag}`);
    }
    indexLines.push("");
  }

  indexLines.push("## Full Exports", "");
  indexLines.push(`- [llms-full.txt](${siteOrigin}/llms-full.txt) — Complete document export`);
  for (const slice of slices) {
    indexLines.push(
      `- [llms/${slice.file}](${siteOrigin}/llms/${slice.file}) — ${slice.name} (${slice.count} docs)`
    );
  }
  indexLines.push("");

  const fullLines: string[] = [
    `# ${siteName} — Full Export`,
    "",
    `> Full text export of published documents on ${siteOrigin}/ (generated ${generatedAt}). Collapsible answer blocks are expanded; restricted entries omit body text.`,
    "",
  ];
  pushPolicyBlock(fullLines, policySummary);
  for (const group of groups) {
    fullLines.push(
      ...renderGroup(
        group.name,
        group.docs,
        siteOrigin,
        restrictedNotice,
        authorContact,
        rootDir,
        mindmapDataDir
      )
    );
  }

  const llmsTxtPath = path.join(outDir, "llms.txt");
  const llmsFullPath = path.join(outDir, "llms-full.txt");
  const llmsTxt = indexLines.join("\n");
  const llmsFull = fullLines.join("\n");

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(llmsTxtPath, llmsTxt, "utf8");
  fs.writeFileSync(llmsFullPath, llmsFull, "utf8");

  logger?.info(
    `[folio/llms] ${docs.length} docs → llms.txt (${(Buffer.byteLength(llmsTxt, "utf8") / 1024).toFixed(1)} KB), llms-full.txt (${(Buffer.byteLength(llmsFull, "utf8") / 1024).toFixed(1)} KB), ${slices.length} category slices`
  );

  return {
    docsCount: docs.length,
    slicesCount: slices.length,
    llmsTxtPath,
    llmsFullPath,
  };
}
