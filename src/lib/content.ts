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

export const inDirectory = (e: Entry, directory: string) =>
  e.directory === directory || e.directory.startsWith(directory + '/');
