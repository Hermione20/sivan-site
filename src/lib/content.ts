import navigation from '../data/nav.json';
import { getCollection, type CollectionEntry } from 'astro:content';
import pages from '../data/pages.json';

export type Entry = {
  title: string;
  href: string;
  date: string;
  words: number;
  directory: string;
};

export const urlOf = (id: string) => '/' + id.replace(/\.mdx?$/, '').toLowerCase() + '/';

/** Every published article: markdown notes + standalone HTML articles, treated alike. */
export async function getAllEntries(notes?: CollectionEntry<'docs'>[]): Promise<Entry[]> {
  const docs = notes ?? await getCollection('docs');

  const mdEntries: Entry[] = docs.map((d) => {
    const id = d.id.replace(/\.mdx?$/, '').toLowerCase();
    const dir = id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '';
    return {
      title: d.data.title,
      href: urlOf(d.id),
      date: String(d.data.pubDate ?? ''),
      words: d.body?.length ?? 0,
      directory: dir,
    };
  });

  const htmlEntries: Entry[] = pages.map(
    (p: { title: string; href: string; date?: string; words?: number; directory?: string }) => ({
      title: p.title,
      href: p.href,
      date: p.date ?? '',
      words: p.words ?? 0,
      directory: p.directory ?? '',
    }),
  );

  return [...mdEntries, ...htmlEntries];
}

export const sortByDateDesc = (entries: Entry[]) =>
  [...entries].sort((a, b) => (b.date || '0000').localeCompare(a.date || '0000'));

type NavNode = { label: string; link?: string; items?: NavNode[] };

/** Use the original vault labels, never the hashed directory names. */
export function groupEntries(entries: Entry[]) {
  const paths = new Map<string, string[]>();
  function visit(nodes: NavNode[], parents: string[] = []) {
    for (const node of nodes) {
      if (node.items) visit(node.items, [...parents, node.label]);
      if (node.link) paths.set(node.link, parents);
    }
  }
  visit(navigation);
  const groups = new Map<string, Map<string, Entry[]>>();
  for (const entry of entries) {
    const [label = '其他', ...nested] = paths.get(entry.href) ?? [];
    const folder = nested.join(' / ');
    if (!groups.has(label)) groups.set(label, new Map());
    const folders = groups.get(label)!;
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder)!.push(entry);
  }
  return [...groups].map(([label, folders]) => ({
    label,
    count: [...folders.values()].reduce((sum, items) => sum + items.length, 0),
    folders: [...folders].map(([name, items]) => ({ name, items: sortByDateDesc(items) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
  })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
}
