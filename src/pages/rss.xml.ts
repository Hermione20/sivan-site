import type { APIRoute } from 'astro';
import { getAllEntries, sortByDateDesc } from '../lib/content';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const rfc822 = (d: string) => {
  const t = Date.parse(d);
  return Number.isNaN(t) ? '' : `<pubDate>${new Date(t).toUTCString()}</pubDate>`;
};

export const GET: APIRoute = async ({ site }) => {
  const base = (site?.toString() ?? 'https://sivan-vault.1210438366.workers.dev').replace(/\/$/, '');
  const entries = sortByDateDesc(await getAllEntries()).slice(0, 50);

  const items = entries
    .map(
      (e) => `    <item>
      <title>${esc(e.title)}</title>
      <link>${esc(new URL(e.href, base).href)}</link>
      <guid isPermaLink="true">${esc(new URL(e.href, base).href)}</guid>
      ${rfc822(e.date)}
    </item>`,
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Sivan</title>
    <link>${base}/</link>
    <description>由 Obsidian 笔记自动构建的个人知识站</description>
    <language>zh-CN</language>
${items}
  </channel>
</rss>
`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
