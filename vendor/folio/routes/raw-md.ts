import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import folioConfig from "virtual:starlight-theme-folio/config";
import { getFolioLabels } from "../i18n/index.js";
import { degradeMdxDocument } from "../build/mdx-degrade.js";
import { isBodyRestricted } from "../lib/ai-prompts.js";

interface RawRouteProps {
  docId: string;
  filePath?: string;
  body?: string;
  restricted: boolean;
  title: string;
  url: string;
  lang: string;
}

function detectLang(docId: string): string {
  const firstSeg = docId.split("/")[0] ?? "";
  const locales = folioConfig.site.locales;
  if (firstSeg && Object.hasOwn(locales, firstSeg)) {
    return locales[firstSeg].lang ?? firstSeg;
  }
  const rootLoc = locales.root;
  return rootLoc?.lang ?? "en";
}

function restrictedNotice(title: string, pathname: string, siteUrl: string, lang: string): string {
  const labels = getFolioLabels(lang);
  const canonical = new URL(pathname, siteUrl).href;
  const author = folioConfig.geo.author;
  const policyText = (folioConfig.geo.restrictedPolicy || labels["folio.geo.restrictedPolicy"])
    .split("\n")
    .map(line => `> ${line}`)
    .join("\n");

  const isZh = lang.toLowerCase().startsWith("zh");
  const lines = [
    `# ${labels["folio.geo.restrictedTitle"]}: ${title}`,
    "",
    `- ${isZh ? "原文链接" : "Canonical URL"}: ${canonical}`,
    `- ${isZh ? "内容政策" : "Content policy"}: ai-content-policy=restricted`,
    "",
    policyText,
    "",
  ];

  if (author.name) lines.push(`- ${isZh ? "作者" : "Author"}: ${author.name}`);
  if (author.email) lines.push(`- ${isZh ? "邮箱" : "Email"}: ${author.email}`);
  if (author.github) lines.push(`- GitHub: ${author.github}`);
  if (author.url) lines.push(`- ${isZh ? "主页" : "Website"}: ${author.url}`);

  lines.push("");
  return lines.join("\n");
}

export async function getStaticPaths() {
  const rawDocs = (await getCollection("docs")) as Array<{
    id: string;
    filePath?: string;
    body?: string;
    data: {
      title?: string;
      draft?: boolean;
      template?: string;
      copyable?: boolean;
      printable?: boolean;
      contentPassword?: string;
    };
  }>;

  const seen = new Set<string>();
  const paths: Array<{ params: { id: string }; props: RawRouteProps }> = [];

  for (const doc of rawDocs) {
    const cleanId = doc.id.replace(/^\/+|\/+$/g, "");
    if (!cleanId || seen.has(cleanId)) continue;
    if (doc.data.draft === true) continue;
    if (doc.data.template === "splash") continue;
    if (typeof doc.data.contentPassword === "string" && doc.data.contentPassword.trim()) continue;

    seen.add(cleanId);
    const urlPath = `/${cleanId.replace(/\/index$/, "")}/`.replace(/\/+/g, "/");
    paths.push({
      params: { id: cleanId },
      props: {
        docId: cleanId,
        filePath: doc.filePath,
        body: doc.body,
        restricted: isBodyRestricted(doc.data),
        title: doc.data.title ?? cleanId,
        url: urlPath,
        lang: detectLang(cleanId),
      },
    });
  }

  return paths;
}

export const GET: APIRoute<RawRouteProps> = async ({ props, site }) => {
  const siteUrl = (site ?? new URL("https://example.com/")).href;

  if (props.restricted) {
    const notice = restrictedNotice(props.title, props.url, siteUrl, props.lang);
    const digest = createHash("sha256").update(notice).digest("hex");
    return new Response(notice, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        ETag: `"${digest.slice(0, 16)}"`,
        "X-Content-Digest": `sha256-${digest}`,
      },
    });
  }

  const candidates = [
    props.filePath,
    props.filePath?.replace(/\.mdx?$/, ".md"),
    props.filePath?.replace(/\.mdx?$/, ".mdx"),
    `src/content/docs/${props.docId}.md`,
    `src/content/docs/${props.docId}.mdx`,
    `src/content/docs/${props.docId}/index.md`,
    `src/content/docs/${props.docId}/index.mdx`,
  ].filter(
    (value, index, list): value is string => Boolean(value) && list.indexOf(value) === index
  );

  let text = "";
  let matchedCandidate = "";
  for (const candidate of candidates) {
    try {
      const abs = path.isAbsolute(candidate) ? candidate : path.join(process.cwd(), candidate);
      text = await readFile(abs, "utf8");
      if (text) {
        matchedCandidate = candidate;
        break;
      }
    } catch {
      // Try next candidate path
    }
  }

  if (!text && typeof props.body === "string") {
    text = `# ${props.title}\n\n${props.body}\n`;
  }

  if (!text) {
    return new Response(`Raw Markdown source unavailable for ${props.docId}.\n`, {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const isMdx =
    matchedCandidate.toLowerCase().endsWith(".mdx") ||
    Boolean(props.filePath && props.filePath.toLowerCase().endsWith(".mdx"));
  const output = isMdx
    ? degradeMdxDocument(text, {
        unwrapDetails: false,
        siteUrl,
        lang: props.lang,
        rootDir: process.cwd(),
        mindmapDataDir: "src/content/mindmaps",
      })
    : text;

  const digest = createHash("sha256").update(output).digest("hex");
  return new Response(output, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      ETag: `"${digest.slice(0, 16)}"`,
      "X-Content-Digest": `sha256-${digest}`,
    },
  });
};
