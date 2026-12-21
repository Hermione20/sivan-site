import { z } from "astro/zod";

/**
 * Optional front matter fields supported by `starlight-theme-folio`.
 *
 * Wire in `src/content.config.ts`:
 *   schema: docsSchema({ extend: folioSchema })
 */
export function folioSchema({ image }: { image: () => z.ZodTypeAny }) {
  return z.object({
    author: z.string().optional(),
    pubDatetime: z.coerce.date().optional(),
    modDatetime: z.coerce.date().optional().nullable(),
    featured: z.boolean().optional(),
    tags: z.array(z.string()).default([]),
    ogImage: image().or(z.string()).optional(),
    cover: image().or(z.string()).optional(),
    printable: z.boolean().optional(),
    watermark: z.boolean().optional(),
    copyable: z.boolean().optional().default(true).catch(true),
    aiReadHref: z.string().optional(),
    contentPassword: z.string().optional().catch(undefined),
    canonicalURL: z.string().optional(),
    tocCompact: z
      .tuple([z.number().int().min(0).max(6), z.number().int().min(2)])
      .optional()
      .catch(undefined),
    foldQuestionHeadings: z.boolean().optional().default(false),
    unlisted: z.boolean().optional().default(false),
  });
}

export default folioSchema;
