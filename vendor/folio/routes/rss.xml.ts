import type { APIRoute } from "astro";
import { folioEntries } from "../../../src/lib/folio-entries";
import folioConfig from "virtual:starlight-theme-folio/config";

function escapeXml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function docUrlPath(id: string): string {
  const clean = id.replace(/\/index$/, "").replace(/^\/+|\/+$/g, "");
  return clean ? `/${clean}/` : "/";
}

export const GET: APIRoute = async ({ site }) => {
  const rssCfg = folioConfig.seo.rss;
  const baseSite = site ?? new URL("https://example.com/");
  const feedTitle = (rssCfg && rssCfg.title) || folioConfig.site.title || "Starlight Folio";
  const feedDesc = (rssCfg && rssCfg.description) || folioConfig.site.description || feedTitle;
  const limit = rssCfg ? rssCfg.limit : 50;
  const prefix = rssCfg ? rssCfg.contentPrefix : "";

  const rawDocs = (await folioEntries()) as Array<{
    id: string;
    data: {
      title?: string;
      description?: string;
      draft?: boolean;
      unlisted?: boolean;
      template?: string;
      contentPassword?: string;
      pubDatetime?: Date;
      modDatetime?: Date | null;
      lastUpdated?: Date | boolean;
      tags?: string[];
    };
  }>;

  const eligible = rawDocs
    .filter(doc => {
      if (doc.data.draft === true) return false;
      if (doc.data.unlisted === true) return false;
      if (doc.data.template === "splash") return false;
      if (typeof doc.data.contentPassword === "string" && doc.data.contentPassword.trim()) {
        return false;
      }
      if (prefix && !doc.id.startsWith(`${prefix}/`)) return false;
      return Boolean(doc.data.title);
    })
    .map(doc => {
      const date =
        doc.data.modDatetime ??
        doc.data.pubDatetime ??
        (doc.data.lastUpdated instanceof Date ? doc.data.lastUpdated : undefined);
      return { doc, date };
    })
    .sort((a, b) => {
      const ta = a.date ? a.date.getTime() : 0;
      const tb = b.date ? b.date.getTime() : 0;
      if (tb !== ta) return tb - ta;
      return a.doc.id.localeCompare(b.doc.id);
    })
    .slice(0, limit);

  const feedUrl = new URL("rss.xml", baseSite).href;
  const siteHref = new URL("/", baseSite).href;
  const itemsXml = eligible
    .map(({ doc, date }) => {
      const link = new URL(docUrlPath(doc.id), baseSite).href;
      const title = escapeXml(doc.data.title ?? doc.id);
      const desc = doc.data.description ? escapeXml(doc.data.description) : "";
      const categories = (doc.data.tags ?? [])
        .map(tag => `      <category>${escapeXml(String(tag))}</category>`)
        .join("\n");
      return [
        "    <item>",
        `      <title>${title}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        ...(desc ? [`      <description>${desc}</description>`] : []),
        ...(date ? [`      <pubDate>${date.toUTCString()}</pubDate>`] : []),
        ...(categories ? [categories] : []),
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(feedTitle)}</title>`,
    `    <link>${escapeXml(siteHref)}</link>`,
    `    <description>${escapeXml(feedDesc)}</description>`,
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml"/>`,
    `    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>`,
    ...(itemsXml ? [itemsXml] : []),
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");

  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
};
