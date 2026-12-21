import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { unified } from '@astrojs/markdown-remark';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { readFileSync } from 'node:fs';

const groups = JSON.parse(
  readFileSync(new URL('./src/data/sidebar.json', import.meta.url), 'utf8'),
);

export default defineConfig({
  site: 'https://sivan-vault.1210438366.workers.dev',
  integrations: [
    starlight({
      title: 'Sivan',
      description: '由 Obsidian 笔记自动构建的个人知识站',
      defaultLocale: 'root',
      locales: {
        root: { label: '简体中文', lang: 'zh-CN' },
      },
      sidebar: groups.map((g) => ({
        label: g.label,
        items: [{ autogenerate: { directory: g.directory } }],
      })),
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 4 },
      customCss: ['./src/styles/custom.css', 'katex/dist/katex.min.css'],
    }),
  ],
  markdown: {
    processor: unified({
      remarkPlugins: [remarkMath],
      rehypePlugins: [rehypeKatex],
    }),
  },
});
