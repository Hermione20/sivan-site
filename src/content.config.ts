import { folioSchema } from 'starlight-theme-folio/schema';
import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { z } from 'astro/zod';

// Folio cards and feeds expect plain text, not Obsidian markup.
function plainSummary(raw?: string) {
  if (!raw) return raw;
  const text = raw.replace(/\*\*|`/g, '').trim();
  if (raw.length < 100) return text;
  const complete = text.match(/^.{12,}?[。！？][”’"]?/u);
  return complete?.[0] ?? text;
}

const noteSchema = docsSchema({
  extend: context => folioSchema(context).extend({
    printable: z.boolean().default(true),
    pubDate: z.string().optional(),
  }),
});

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: context => noteSchema(context).transform(data => ({
      ...data,
      description: plainSummary(data.description),
      pubDatetime: data.pubDatetime ?? (data.pubDate && Number.isFinite(Date.parse(data.pubDate))
        ? new Date(data.pubDate) : undefined),
    })),
  }),
};
