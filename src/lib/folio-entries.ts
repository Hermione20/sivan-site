import { getCollection } from 'astro:content';
import pages from '../data/pages.json';

/** Folio lists get the same metadata for standalone vault HTML and Markdown.
 * No duplicate article route is generated. The HTML file keeps its own scripts.
 */
export async function folioEntries() {
  const docs = await getCollection('docs');
  const ids = new Set(docs.map(d => d.id));
  const standalone = pages.map(page => ({
    id: page.href.replace(/^\/+|\/+$/g, ''),
    data: {
      title: page.title,
      pubDatetime: page.date ? new Date(page.date) : undefined,
      tags: [] as string[],
      description: undefined,
    },
  })).filter(page => !ids.has(page.id));
  return [...docs, ...standalone];
}
