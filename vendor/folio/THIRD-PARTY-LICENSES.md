# Third-Party Licenses

`starlight-theme-folio` itself is licensed under the [MIT License](LICENSE). This file records the provenance, license terms, and distribution obligations for bundled and referenced third-party assets.

## Summary

| Asset | Upstream | License | Bundled in npm package | Key obligations |
| --- | --- | --- | --- | --- |
| Starlight vendor components & processors | [@astrojs/starlight](https://github.com/withastro/starlight) (0.43.x) | MIT | Yes (derived) | Retain copyright and MIT notice |
| Maple Mono NL (Latin WOFF2) | [subframe7536/maple-font](https://github.com/subframe7536/maple-font) | SIL OFL 1.1 | Yes (Regular & Bold WOFF2 + `LICENSE.txt`) | Ship `LICENSE.txt`; do not sell font alone; rename before altering glyphs |
| Latin Modern Math (WOFF2) | [GUST e-foundry](https://www.gust.org.pl/projects/e-foundry/lm-math) | GUST Font License (LPPL 1.3c) | Yes (`latin-modern-math.woff2` + `GUST-FONT-LICENSE.txt`) | Retain license notice; rename before modifying glyphs |
| LXGW Neo ZhiSong (霞鹜新致宋) | [lxgw/LxgwNeoZhiSong](https://github.com/lxgw/LxgwNeoZhiSong) | IPA Font License 1.0 | Optional (on-demand sliced CDN or site-provided subset) | Ship full IPA 1.0 text; subsetting counts as a modification and must be stated while keeping IPA 1.0 terms |
| LXGW Neo XiHei (霞鹜新晰黑) | [lxgw/LxgwNeoXiHei](https://github.com/lxgw/LxgwNeoXiHei) | IPA Font License 1.0 | Optional (on-demand sliced CDN or site-provided subset) | Ship full IPA 1.0 text; subsetting counts as a modification and must be stated while keeping IPA 1.0 terms |
| LXGW WenKai (霞鹜文楷) | [lxgw/LxgwWenKai](https://github.com/lxgw/LxgwWenKai) | SIL OFL 1.1 (with RFN web-subset addendum) | Optional (on-demand sliced CDN or site-provided subset) | Ship `OFL.txt`; Reserved Font Name permitted only for web subsetting/format conversion, not desktop redistribution |
| UI, Callout & MindMap SVG icons | [Lucide Icons](https://github.com/lucide-icons/lucide) | ISC | Yes (`assets/icons/*.svg`, including `callout-*` and `mm-*`) | Retain copyright and ISC notice |
| AI brand SVG icons | [LobeHub Icons](https://github.com/lobehub/lobe-icons) (`@lobehub/icons`) | MIT | Yes (`assets/icons/ai-*.svg`) | Retain copyright and MIT notice; brand trademarks belong to their respective owners |
| FileTree seti file icons | [jesseweed/seti-ui](https://github.com/jesseweed/seti-ui) via Starlight | MIT | Yes (`components/kit/file-tree-icons.js`) | Retain copyright and MIT notice |
| Expressive Code plugins | [expressive-code/expressive-code](https://github.com/expressive-code/expressive-code) | MIT | Dependency | Standard MIT dependency attribution |
| Shiki syntax highlighter & themes | [shikijs/shiki](https://github.com/shikijs/shiki) | MIT | Dependency | Standard MIT dependency attribution |
| fflate ZIP compression library | [101arrowz/fflate](https://github.com/101arrowz/fflate) | MIT | Dependency | Standard MIT dependency attribution |

> Note: All Markdown plugins in `packages/starlight-theme-folio/markdown/` (`remark-includes`, `remark-marker`, `remark-abbreviations`, `remark-code-tabs`, `remark-table`, `remark-mindmap`, `rehype-image-zoom`, `rehype-table-layout`, `rehype-card-grid`) and the SVG MindMap engine in `packages/starlight-theme-folio/lib/mindmap/` are original MIT implementations written for this package; no unlicensed external code is vendored.

---

## Detailed Notices

### 1. Astro & Starlight Derived Components (MIT)

Derived components and processors (`PageFrame.astro`, `MobileMenuToggle.astro`, `SidebarSublist.astro`, `Badge.astro`, `FileTree.astro`, `LinkCard.astro`, `Steps.astro`, `Tabs.astro`, and their build-time processors) originate from `@astrojs/starlight` `0.43.x`.

```text
MIT License

Copyright (c) 2023 Astro contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### 2. Maple Mono NL / CN (SIL OFL 1.1)

Copyright 2022 The Maple Mono Project Authors (<https://github.com/subframe7536/maple-font>).

Licensed under the SIL Open Font License, Version 1.1. The full license text is distributed alongside the bundled WOFF2 files at `packages/starlight-theme-folio/assets/fonts/MapleMonoNormalNL/LICENSE.txt`.

### 2b. Latin Modern Math (GUST Font License / LPPL 1.3c)

Copyright (c) 2003–2014 Bogusław Jackowski and Janusz M. Nowacki (GUST — Polish TeX Users Group, <https://www.gust.org.pl/projects/e-foundry/lm-math>).

Licensed under the GUST Font License (LPPL 1.3c). Distributed unmodified alongside `packages/starlight-theme-folio/assets/fonts/LatinModernMath/GUST-FONT-LICENSE.txt` for zero-JS native MathML typesetting and MindMap SVG/HTML formula rendering.

### 3. LXGW Neo ZhiSong / 霞鹜新致宋 & LXGW Neo XiHei / 霞鹜新晰黑 (IPA Font License 1.0)

Upstreams: <https://github.com/lxgw/LxgwNeoZhiSong>, <https://github.com/lxgw/LxgwNeoXiHei>.

- License: **IPA Font License Agreement v1.0** (<https://opensource.org/licenses/IPA>).
- Not included in the default npm tarball to keep package size small; referenced on demand via `cn-font-split` sliced stylesheets or site-configured subsets. Sites that bundle a WOFF2 subset must ship the full IPA Font License 1.0 text, must not sell the font standalone, and must note that the web subset is a Modified Program derived from the original font under IPA Font License 1.0.

### 4. LXGW WenKai / 霞鹜文楷 (SIL OFL 1.1 + Web Subset Addendum)

Upstream: <https://github.com/lxgw/LxgwWenKai>.

- License: **SIL Open Font License 1.1** with Reserved Font Name ("LXGW WenKai") and upstream's explicit web-subsetting / format-conversion allowance.
- Not included in the default npm tarball. Sites bundling WOFF2 subsets must ship `OFL.txt` and must not redistribute subsetted files as desktop fonts under the Reserved Font Name.

### 5. Lucide-Style Icons (ISC)

Applies to bundled UI, Callout (`callout-*.svg`), and MindMap toolbar (`mm-*.svg`) monochrome SVG icons under `assets/icons/`.

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT).
All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### 6. LobeHub Icons (MIT)

Upstream: <https://github.com/lobehub/lobe-icons> (`@lobehub/icons`).

Monochrome `currentColor` AI provider and protocol icons (`assets/icons/ai-*.svg`) are distributed under the MIT License; product names and brand marks remain the property of their respective trademark holders.

### 7. Shiki & fflate (MIT)

- **Shiki** (<https://github.com/shikijs/shiki>): MIT License. Used at build time for semantic code-block highlighting (`styles/code-themes.css`) and MindMap code-node syntax highlighting.
- **fflate** (<https://github.com/101arrowz/fflate>): MIT License. Used for client-side `.xmind` ZIP parsing and packaging in the MindMap workbench.
