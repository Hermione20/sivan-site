# starlight-theme-folio

A paper-and-ink long-form reading theme and high-performance documentation framework for [Starlight](https://starlight.astro.build/). Built for Astro 7 and Starlight 0.43+, Folio pairs calm editorial typography with large-document engineering: four paper-and-ink schemes (`gray`, `green`, `cream`, `dark`) plus `system`, 12 zero-JS Shiki code themes with a styled/plain split copy button, a reader-settings panel with unicode-isolated CJK/Latin font switching (6 CJK + 3 Latin) and 3-state table display, locale-isolated Pagefind 1.6 `/search`, multi-level `/categories`, opt-in `/archives` and `/tags`, optional `<details data-answer>` folding, white-paper `/print/...` export, unified configurable watermarks, a pure-SVG MindMap engine with `/mindmap` fullscreen workbench (`FullscreenShell`), 30 zero-framework MDX Kit components (including `RichTable`, `Columns`, `Callout`, `Card`, `MindMap`, and arbitrary nesting), Markdown extensions (8-color highlighters, ```` ```table ```` DSL, ```` ```mindmap ````, smart table layout, and 0-JS native MathML with bundled `Latin Modern Math`), built-in SEO & GEO (`llms.txt`, `/raw/*.md`, MCP corpus), and opt-in build performance optimizations.

## Quick start

```bash
bun add starlight-theme-folio
```

```ts
// astro.config.mjs
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import folio from "starlight-theme-folio";

export default defineConfig({
  scopedStyleStrategy: "where",
  integrations: [
    starlight({
      title: "Docs",
      plugins: [folio()],
    }),
  ],
});
```

Extend Starlight's content schema to preserve Folio front matter fields (`tocCompact`, `printable`, `watermark`, `copyable`, `cover`, `foldQuestionHeadings`, `contentPassword`):

```ts
// src/content.config.ts
import { defineCollection } from "astro:content";
import { docsLoader } from "@astrojs/starlight/loaders";
import { docsSchema } from "@astrojs/starlight/schema";
import { folioSchema } from "starlight-theme-folio/schema";

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({ extend: folioSchema }),
  }),
};
```

## Subpaths

- `starlight-theme-folio` — Starlight plugin default export and shared helpers
- `starlight-theme-folio/schema` — `folioSchema` front matter extension
- `starlight-theme-folio/kit` — all 30 zero-framework MDX components (`RichTable`, `Columns`, `Callout`, `Card`, `MindMap`, `Tabs`, `Steps`, `SelectDropdown`, etc.)
- `starlight-theme-folio/answers` & `starlight-theme-folio/answers.css` — collapsible answers and end-of-page appendix
- `starlight-theme-folio/print` & `starlight-theme-folio/print.css` — standalone white-paper print shell
- `starlight-theme-folio/categories` — multi-level category tree and sidebar builder
- `starlight-theme-folio/locale` — unified locale resolution and 404 chrome sync
- `starlight-theme-folio/i18n` — built-in `en` / `zh-CN` dictionaries and helpers
- `starlight-theme-folio/build` — prose selector patch, data-store externalizer, SVG optimizer, OG, `llms.txt`, and MCP corpus generators
- `starlight-theme-folio/components/FullscreenShell.astro` — standalone fullscreen workspace shell (used by `/mindmap` and custom fullscreen tools)

## License

MIT. Third-party asset notices are listed in `THIRD-PARTY-LICENSES.md`.
