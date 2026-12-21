# Sivan 知识库

使用 Astro、Starlight 和 Folio 构建的中文静态站点。支持 Markdown 笔记、独立 HTML 文章、KaTeX 公式、Mermaid 图表、全文检索和 RSS。

## 本地开发

安装 Node.js 24，在项目根目录运行以下命令。

```sh
npm ci
npm run dev
```

打开终端显示的地址。发布前运行 `npm run verify` 检查类型并生成 `dist/`，然后用 `npm run preview` 验证搜索和链接。

| 修改目标 | 文件 |
| --- | --- |
| 标题、语言、站点地址与组件 | `astro.config.mjs` |
| 首页与文章列表 | `src/pages/index.astro`、`src/pages/articles/index.astro` |
| 导航和页脚 | `src/data/top-nav.json` 和 `astro.config.mjs` 的 Folio 配置 |
| 颜色、字体、间距 | `src/styles/custom.css` |
| 笔记字段与校验 | `src/content.config.ts` |
| 笔记导入与路径映射 | `scripts/sync_vault.py` |

## Folio 主题

本站内置 [Starlight Folio](https://github.com/excniesNIED/starlight-theme-folio/tree/c344c50cd7b2c18b60886414b2be22f6b651b6b6/packages/starlight-theme-folio) 0.1.0。源码位于 `vendor/folio`，通过 npm 本地依赖加载，保留 MIT 许可证与第三方声明。升级时请同时更新锁文件并重新验证。

- 右上角的阅读设置和调色盘用于调整字体、正文宽度与纸张颜色。
- 通过 `/search/` 搜索正文。通过 `/mindmap/` 打开思维导图工作台。
- Markdown 文档默认显示打印入口。独立 HTML 练习册沿用原有页面和脚本。
- 分类、标签详情、归档和 RSS 使用 Folio 原生路由，文章页使用 Folio 的 PostRows。页脚由主题负责，移动端导航由 `src/components/PageTitle.astro` 在 Folio 标题旁补充。
- 升级 Folio 时，保留 `vendor/folio/routes/` 中分类总览、分类分支、归档和 RSS 对 `src/lib/folio-entries.ts` 的数据适配，确保独立 HTML 练习册也在列表中。
- `npm run verify` 检查仓库自带的样例。线上构建还会从 sivan-vault 同步笔记，修改主题后需要触发该仓库的 Workers Builds。

## 使用笔记目录

首页输入关键词可筛选标题、标签、目录名和章节，按回车搜索全文。点击篇目右侧的章节数可跳到正文小节。点击星标收藏，再点一次取消。笔记阅读位置和收藏仅保存在当前浏览器，清除站点数据后会消失。独立 HTML 页面沿用自己的交互方式。

## 更新笔记

**同步会重建输出目录。** 请在 Obsidian 源笔记中编辑需要长期保留的内容。先检查选定目录内的 Markdown、图片和 HTML 是否都可以公开。独立 HTML 会保留脚本，仅导入可信文件。

只修改主题时，直接运行开发服务器即可。需要导入笔记时，用 Python 3 在 PowerShell 中执行以下命令，将示例路径换成要发布的笔记目录。

```powershell
$env:OBSIDIAN_VAULT = 'D:\Notes\Public'
npm run sync
git status --short
npm run verify
```

导入会重建 `src/content/docs/`、`public/images/`、`public/notes/`，并更新 `src/data/` 中的 sidebar、nav、pages 和 stats 四份 JSON（`nav.json` 是侧边栏树，目录标签保留 Obsidian 原始文件夹名）。检查新增、修改和删除的文件后一起提交。外部脚本生成的文件不会触发 VS Code 的编辑器保存事件。

## 检查与发布

- 运行 `python -m unittest discover -s tests` 测试笔记导入。测试仅使用临时目录。
- 推送到 main 或发起拉取请求时，GitHub Actions 会运行同步测试、类型检查和静态构建，不执行部署。
- 线上地址由 `astro.config.mjs` 中的 `site` 指定。Cloudflare Workers 的构建触发条件由托管平台管理。
- `npm run publish:direct` 是独立的 Cloudflare Pages 发布脚本，执行时会先同步笔记。它会实际部署，使用前需核对项目与环境变量。
- 常规构建不需要云端账号。可选的云功能使用本机 `src/data/cloud-config.json`，仅可放入适合浏览器公开的配置。请勿提交该文件或 `.env`。
