/**
 * TOC flattening and `tocCompact` compaction — single source of truth shared by
 * the desktop BlockToc and the mobile header TOC pill.
 */

export interface TocNode {
  depth: number;
  slug: string;
  text: string;
  children?: TocNode[];
}

export interface TocEntry {
  depth: number;
  slug: string;
  text: string;
  parentDepth?: number;
}

/** DFS flatten preserving document order; drops the synthetic `_top` root while keeping its children. */
export function flattenToc(
  items: TocNode[] = [],
  out: TocEntry[] = [],
  parentDepth?: number
): TocEntry[] {
  for (const { depth, slug, text, children } of items) {
    const isRoot = slug === "_top" || !slug;
    if (!isRoot) out.push({ depth, slug, text, parentDepth });
    flattenToc(children, out, isRoot ? parentDepth : depth);
  }
  return out;
}

/**
 * Merges first and last labels in a compacted range by collapsing the shared numeric segment.
 * Example: "Q 1" .. "Q 10" -> "Q 1 ~ 10".
 */
export function mergeTocLabel(first: string, last: string): string {
  const ma = first.match(/^(.*?)(\d+)(\s*)(.*)$/);
  const mb = last.match(/^(.*?)(\d+)(\s*)(.*)$/);
  if (ma && mb && ma[1] === mb[1] && ma[4] === mb[4]) {
    return `${ma[1]}${ma[2]} ~ ${mb[2]}${ma[3]}${ma[4]}`;
  }
  return `${first} ~ ${last}`;
}

/**
 * Compacts contiguous headings at `level` into groups of `every` entries.
 */
export function compactToc(entries: TocEntry[], level: number, every: number): TocEntry[] {
  if (!entries.length) return entries;
  const out: TocEntry[] = [];
  let run: TocEntry[] = [];

  const flush = () => {
    for (let i = 0; i < run.length; ) {
      const group = run.slice(i, i + every);
      const isTail = group.length < every;
      if (isTail && group.length < 2) {
        out.push(...run.slice(i));
        break;
      }
      const first = group[0];
      const last = group[group.length - 1];
      out.push({
        depth: first.depth,
        slug: first.slug,
        text: mergeTocLabel(first.text, last.text),
        parentDepth: first.parentDepth,
      });
      i += every;
    }
    run = [];
  };

  for (const entry of entries) {
    if (entry.depth === level) {
      run.push(entry);
      continue;
    }
    flush();
    out.push(entry);
  }
  flush();
  return out;
}

/** Validates and normalizes frontmatter `tocCompact: [level, every]`. */
export function parseCompact(raw: unknown): [number, number] | undefined {
  return Array.isArray(raw) &&
    raw.length === 2 &&
    Number.isInteger(raw[0]) &&
    (raw[0] as number) >= 0 &&
    (raw[0] as number) <= 6 &&
    Number.isInteger(raw[1]) &&
    (raw[1] as number) >= 2
    ? ([raw[0], raw[1]] as [number, number])
    : undefined;
}

/** Flattens and optionally compacts a Starlight TOC tree. */
export function buildTocEntries(items: TocNode[], rawCompact: unknown): TocEntry[] {
  let entries = flattenToc(items ?? []);
  const compact = parseCompact(rawCompact);
  if (compact && entries.length > 0) {
    const level = compact[0] === 0 ? Math.max(...entries.map(e => e.depth)) : compact[0];
    entries = compactToc(entries, level, compact[1]);
  }
  return entries;
}
