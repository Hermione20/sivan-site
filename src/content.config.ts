import { folioSchema } from 'starlight-theme-folio/schema';
import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { z } from 'astro/zod';

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: (context) => folioSchema(context).extend({
        printable: z.boolean().default(true),
        pubDate: z.string().optional(),
      }),
    }),
  }),
};
