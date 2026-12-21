import type { APIRoute } from "astro";
import folioConfig from "virtual:starlight-theme-folio/config";

export const GET: APIRoute = ({ site }) => {
  const lines = ["User-agent: *", "Allow: /"];
  const extra = folioConfig.seo.robots ? folioConfig.seo.robots.extraRules : [];
  if (extra.length > 0) {
    lines.push("", ...extra);
  }
  if (site) {
    const sitemapUrl = new URL("sitemap-index.xml", site);
    lines.push("", `Sitemap: ${sitemapUrl.href}`);
  }
  return new Response(`${lines.join("\n")}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
