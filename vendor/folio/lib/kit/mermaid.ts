/**
 * 文档正文 Mermaid 图表客户端渲染 + 缩放/平移/复制工具栏。
 *
 * - 动态 import('mermaid')：静态引入会把 ~1.5MB 渲染引擎打进每个文档页的
 *   运行时 chunk，而多数页面根本没有图表；改在检测到 `.folio-mermaid` 容器时才
 *   按需加载（mermaid 是运行期按内容决定的插件，无法静态瘦身）。
 * - 渲染后注入 `.folio-mermaid-scene > svg`，由 createMermaidPanZoom 接管
 *   滚轮缩放 / 指针拖动平移 / 按钮 API。
 * - 工具栏（放大 / 缩小 / 适应宽度 / 复位 / 复制代码）收进一个 Dropdown 菜单，
 *   复用 Docs Kit 的 dropdown()/dropdownItem()；开合交互由全局 initDropdowns 的
 *   事件委托接管（动态注入的菜单无需重复挂载监听）。
 * - 深浅色主题跟随：监听 <html data-folio-theme> 变化，重设 mermaid theme 后重渲染。
 *
 * 服务端配合：src/lib/markdown/remark-mermaid.ts 把 ```mermaid 代码块替换为
 * `<div class="folio-mermaid" data-folio-mermaid>` + 内嵌 JSON 源码。
 */

import { Icon } from "./icons";
import { createMermaidPanZoom, type PanZoomApi } from "./mermaid-pan-zoom";
import type { MermaidConfig, RenderResult } from "mermaid";

/**
 * 运行期按需加载的渲染器最小接口（mermaid 未具名导出 Mermaid 接口本身，
 * 用已导出的 MermaidConfig / RenderResult 构造结构类型即可）。
 */
interface MermaidRenderer {
  initialize(config: MermaidConfig): void;
  render(id: string, text: string, container?: Element | null): Promise<RenderResult>;
}

interface MermaidInstanceState {
  source: string;
  viewport: HTMLElement;
  panzoom: PanZoomApi;
}

const state = new WeakMap<HTMLElement, MermaidInstanceState>();
const deferredSources = new WeakMap<HTMLElement, string>();

let renderCounter = 0;
let mermaidRevealBound = false;
let cachedMermaid: MermaidRenderer | null = null;

function isContainerVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.closest("[hidden]")) return false;
  const closedDetails = el.closest("details:not([open])");
  if (closedDetails) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0;
}

const isDark = (): boolean => document.documentElement.getAttribute("data-theme") === "dark";

const isZh = (): boolean => document.documentElement.lang.toLowerCase().startsWith("zh");

/* ---------------- 配色（令牌驱动 + 对比度校验） ---------------- */

/** 解析 hex/rgb/rgba/CSS Color4（color(srgb …)）为 [r,g,b]，失败返回 null */
function parseColor(color: string): [number, number, number] | null {
  const value = color.trim().toLowerCase();
  const hex = value.match(/^#([\da-f]{3}|[\da-f]{6})$/)?.[1];
  if (hex) {
    const expanded =
      hex.length === 3
        ? hex
            .split("")
            .map(c => c + c)
            .join("")
        : hex;
    return [
      Number.parseInt(expanded.slice(0, 2), 16),
      Number.parseInt(expanded.slice(2, 4), 16),
      Number.parseInt(expanded.slice(4, 6), 16),
    ];
  }
  const rgb = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  // 现代浏览器把 color-mix(...) 解析为 color(srgb r g b)（0–1 分量）
  const srgb = value.match(/^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
  if (srgb) {
    return [
      Math.round(Number(srgb[1]) * 255),
      Math.round(Number(srgb[2]) * 255),
      Math.round(Number(srgb[3]) * 255),
    ];
  }
  // oklch(l c h) → OKLab → 线性 sRGB → sRGB
  const oklch = value.match(/^oklch\(\s*([\d.]+)%?\s+([\d.]+)\s+([\d.]+)(?:deg)?/);
  if (oklch) {
    const l = Number(oklch[1]) > 1 ? Number(oklch[1]) / 100 : Number(oklch[1]);
    const c = Number(oklch[2]);
    const hDeg = (Number(oklch[3]) * Math.PI) / 180;
    const a = c * Math.cos(hDeg);
    const b = c * Math.sin(hDeg);
    const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = l - 0.0894841775 * a - 1.291485548 * b;
    const toLinear = (t: number): number => t * t * t;
    const lin = [toLinear(l_), toLinear(m_), toLinear(s_)].map(t => Math.max(0, Math.min(1, t)));
    const toSrgb = (t: number): number =>
      t <= 0.0031308 ? t * 12.92 : 1.055 * Math.pow(t, 1 / 2.4) - 0.055;
    return lin.map(t => Math.round(toSrgb(t) * 255)) as [number, number, number];
  }
  return null;
}

function relativeLuminance(color: string): number | null {
  const channels = parseColor(color);
  if (!channels) return null;
  const linear = channels.map(channel => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground: string, background: string): number {
  const fgLuminance = relativeLuminance(foreground);
  const bgLuminance = relativeLuminance(background);
  if (fgLuminance === null || bgLuminance === null) return 0;
  const lighter = Math.max(fgLuminance, bgLuminance);
  const darker = Math.min(fgLuminance, bgLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

/** 依对比度从候选色中取第一个达标色（文本 4.5:1、线条 3:1） */
function readableColor(background: string, candidates: string[], minRatio: number): string {
  for (const candidate of candidates) {
    if (contrastRatio(candidate, background) >= minRatio) return candidate;
  }
  return candidates[candidates.length - 1] ?? "#000000";
}

const MERMAID_TEXT_CONTRAST = 4.5;
const MERMAID_LINE_CONTRAST = 3;

/**
 * 解析 CSS 变量/表达式为 mermaid 可用的 rgb() 颜色串：
 * 未注册自定义属性不解析 color-mix，且现代浏览器给出 color(srgb …) 格式
 * （mermaid 解析器不认），故经探针取 resolved 值后统一归一化。
 */
function resolveColor(probe: HTMLElement, expression: string): string {
  probe.style.backgroundColor = "";
  probe.style.backgroundColor = expression;
  const resolved = getComputedStyle(probe).backgroundColor;
  probe.style.backgroundColor = "";
  const parsed = parseColor(resolved);
  if (!parsed) return "#808080";
  return `rgb(${parsed[0]}, ${parsed[1]}, ${parsed[2]})`;
}

function resolveCssVar(probe: HTMLElement, name: string): string {
  return resolveColor(probe, `var(${name})`);
}

interface MermaidTheme {
  [key: string]: string | boolean;
}

/** 由 Folio Kit 令牌构建 mermaid base 主题变量（每次渲染时解析，深浅自适应） */
function createThemeVariables(): MermaidTheme {
  const probe = document.createElement("div");
  probe.style.display = "none";
  document.body.appendChild(probe);
  try {
    const background = resolveCssVar(probe, "--folio-kit-background");
    const card = resolveCssVar(probe, "--folio-kit-card");
    const muted = resolveCssVar(probe, "--folio-kit-muted");
    const foreground = resolveCssVar(probe, "--folio-kit-foreground");
    const mutedForeground = resolveCssVar(probe, "--folio-kit-muted-foreground");
    const gold = resolveCssVar(probe, "--folio-kit-gold");
    const border = resolveCssVar(probe, "--folio-kit-border");
    const info = resolveCssVar(probe, "--folio-kit-info");
    const success = resolveCssVar(probe, "--folio-kit-success");

    // 节点底 = 淡金 16% 混卡片底；边框 = 淡金 45% 混边框（与 badge-gold 同构）
    const nodeFill = resolveColor(probe, `color-mix(in srgb, ${gold} 16%, ${card})`);
    const nodeBorder = resolveColor(probe, `color-mix(in srgb, ${gold} 45%, ${border})`);
    const noteFill = resolveColor(probe, `color-mix(in srgb, ${info} 14%, ${card})`);
    const stateFill = resolveColor(probe, `color-mix(in srgb, ${success} 14%, ${card})`);

    const canvasText = readableColor(
      background,
      [foreground, mutedForeground],
      MERMAID_TEXT_CONTRAST
    );
    const canvasLine = readableColor(
      background,
      [mutedForeground, foreground],
      MERMAID_LINE_CONTRAST
    );
    const nodeText = readableColor(nodeFill, [foreground, background], MERMAID_TEXT_CONTRAST);
    const noteText = readableColor(noteFill, [foreground, background], MERMAID_TEXT_CONTRAST);

    return {
      darkMode: isDark(),
      background,
      textColor: canvasText,
      fontFamily: getComputedStyle(document.body).fontFamily,
      // 主/节点：淡金容器
      primaryColor: nodeFill,
      primaryTextColor: nodeText,
      primaryBorderColor: nodeBorder,
      nodeBkg: nodeFill,
      nodeTextColor: nodeText,
      nodeBorder,
      // 次级：中性 muted
      secondaryColor: muted,
      secondaryTextColor: canvasText,
      secondaryBorderColor: border,
      tertiaryColor: muted,
      tertiaryTextColor: canvasText,
      tertiaryBorderColor: border,
      // 线与箭头
      lineColor: canvasLine,
      arrowheadColor: canvasLine,
      defaultLinkColor: canvasLine,
      // 簇与子图
      clusterBkg: muted,
      clusterBorder: canvasLine,
      titleColor: canvasText,
      // 边标签（须与画布底对比）
      edgeLabelBackground: background,
      labelBackground: background,
      labelTextColor: canvasText,
      // 时序图
      actorBkg: nodeFill,
      actorBorder: nodeBorder,
      actorTextColor: nodeText,
      actorLineColor: canvasLine,
      signalColor: canvasLine,
      signalTextColor: canvasText,
      noteBkgColor: noteFill,
      noteBorderColor: nodeBorder,
      noteTextColor: noteText,
      // 状态/类/ER
      labelBoxBkgColor: nodeFill,
      labelBoxBorderColor: nodeBorder,
      classText: canvasText,
      relationColor: canvasLine,
      attributeBackgroundColorOdd: muted,
      attributeBackgroundColorEven: card,
      // 甘特/状态
      sectionBkgColor: muted,
      sectionBkgColor2: card,
      altSectionBkgColor: background,
      taskBkgColor: nodeFill,
      taskBorderColor: nodeBorder,
      taskTextDarkColor: nodeText,
      taskTextLightColor: nodeText,
      activeTaskBkgColor: stateFill,
      activeTaskBorderColor: nodeBorder,
      doneTaskBkgColor: muted,
      doneTaskBorderColor: border,
      critBkgColor: nodeFill,
      critBorderColor: nodeBorder,
      todayLineColor: gold,
      // 饼图/ journey / timeline / git / kanban
      pie1: nodeFill,
      pie2: muted,
      pie3: stateFill,
      pieTitleTextSize: "1rem",
      pieTitleTextColor: canvasText,
      pieSectionTextColor: nodeText,
      journeySectionBackground: muted,
      journeySectionTextColor: canvasText,
      journeyTaskBackground: card,
      journeyTaskTextColor: canvasText,
      timelineNodeBackground: muted,
      timelineNodeTextColor: canvasText,
      gitBranchLabel: canvasText,
      gitLabelBackground: muted,
      gitLabelTextColor: canvasText,
      commitLabelBackground: muted,
      commitLabelColor: canvasText,
      kanbanColumnBackground: muted,
      kanbanColumnTextColor: canvasText,
      kanbanCardBackground: card,
      kanbanCardTextColor: canvasText,
      classEdgeLabelBackground: nodeFill,
      classEdgeLabelTextColor: nodeText,
      // 文本尺寸（正文尺度）
      fontSize: "0.875rem",
    };
  } finally {
    probe.remove();
  }
}

/** 渲染后的分图类型修正依赖的 scoped 自定义属性（注入到容器上） */
function applyDiagramThemeProps(target: HTMLElement): void {
  // 配对项全部为字符串键（darkMode 布尔值不参与注入）
  const vars = createThemeVariables() as Record<string, string>;
  const pairs: [string, string][] = [
    ["--folio-kit-mmd-text", vars.textColor],
    ["--folio-kit-mmd-line", vars.lineColor],
    ["--folio-kit-mmd-bg", vars.background],
    ["--folio-kit-mmd-node-text", vars.primaryTextColor],
    ["--folio-kit-mmd-node-bg", vars.primaryColor],
    ["--folio-kit-mmd-journey-section-bg", vars.journeySectionBackground],
    ["--folio-kit-mmd-journey-section-text", vars.journeySectionTextColor],
    ["--folio-kit-mmd-journey-task-bg", vars.journeyTaskBackground],
    ["--folio-kit-mmd-journey-task-text", vars.journeyTaskTextColor],
    ["--folio-kit-mmd-timeline-bg", vars.timelineNodeBackground],
    ["--folio-kit-mmd-timeline-text", vars.timelineNodeTextColor],
    ["--folio-kit-mmd-git-label-bg", vars.gitLabelBackground],
    ["--folio-kit-mmd-git-label-text", vars.gitLabelTextColor],
    ["--folio-kit-mmd-kanban-col-bg", vars.kanbanColumnBackground],
    ["--folio-kit-mmd-kanban-card-bg", vars.kanbanCardBackground],
    ["--folio-kit-mmd-kanban-card-text", vars.kanbanCardTextColor],
    ["--folio-kit-mmd-class-edge-bg", vars.classEdgeLabelBackground],
    ["--folio-kit-mmd-class-edge-text", vars.classEdgeLabelTextColor],
  ];
  for (const [name, value] of pairs) target.style.setProperty(name, String(value));
}

const mermaidConfig = (): MermaidConfig => ({
  startOnLoad: false,
  securityLevel: "strict",
  suppressErrorRendering: true,
  theme: "base",
  themeVariables: createThemeVariables(),
  fontFamily: "inherit",
  flowchart: { htmlLabels: true, curve: "basis" },
});

const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      textarea.remove();
      return ok;
    } catch {
      return false;
    }
  }
};

/* ---------------- 工具栏（Dropdown 菜单） ---------------- */

type ToolbarKey =
  | "tools"
  | "zoomIn"
  | "zoomOut"
  | "fit"
  | "reset"
  | "fullscreen"
  | "fullscreenTitle"
  | "copy"
  | "copied";

const TOOLBAR_COPY: Record<"en" | "zh", Record<ToolbarKey, string>> = {
  en: {
    tools: "Diagram tools",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    fit: "Fit to width",
    reset: "Reset",
    fullscreen: "Fullscreen",
    fullscreenTitle: "Open diagram fullscreen",
    copy: "Copy code",
    copied: "Copied",
  },
  zh: {
    tools: "图表工具",
    zoomIn: "放大",
    zoomOut: "缩小",
    fit: "适应宽度",
    reset: "复位",
    fullscreen: "全屏",
    fullscreenTitle: "全屏查看图表",
    copy: "复制代码",
    copied: "已复制",
  },
};

const t = (key: ToolbarKey): string => TOOLBAR_COPY[isZh() ? "zh" : "en"][key];

type ToolbarAction = "zoom-in" | "zoom-out" | "fit" | "reset" | "fullscreen" | "copy";

function buildToolbar(source: string, api: PanZoomApi, onFullscreen: () => void): HTMLElement {
  const button = (action: ToolbarAction, icon: string, title: string): string =>
    `<button type="button" class="folio-code-toolbtn folio-mermaid-toolbar-btn" data-folio-mermaid-action="${action}" title="${title}" aria-label="${title}">${icon}</button>`;

  const toolbar = document.createElement("div");
  toolbar.className = "folio-mermaid-toolbar";
  toolbar.setAttribute("aria-label", t("tools"));
  toolbar.innerHTML = [
    button("zoom-in", Icon.zoomIn({}), t("zoomIn")),
    button("zoom-out", Icon.zoomOut({}), t("zoomOut")),
    button("fit", Icon.maximize({}), t("fit")),
    button("reset", Icon.rotateCcw({}), t("reset")),
    button("fullscreen", Icon.maximize2({}), t("fullscreenTitle")),
    button(
      "copy",
      `${Icon.copy({ class: "folio-toolbtn-icon-idle" })}${Icon.check({ class: "folio-toolbtn-icon-active" })}`,
      t("copy")
    ),
  ].join("");

  toolbar.addEventListener("click", e => {
    const item = (e.target as HTMLElement).closest<HTMLElement>("[data-folio-mermaid-action]");
    if (!item) return;
    const act = item.dataset.folioMermaidAction;
    if (act === "zoom-in") {
      api.zoomIn();
    } else if (act === "zoom-out") {
      api.zoomOut();
    } else if (act === "fit") {
      api.fit();
    } else if (act === "reset") {
      api.reset();
    } else if (act === "fullscreen") {
      onFullscreen();
    } else if (act === "copy") {
      void copyText(source).then(ok => {
        if (ok) flashCopied(item, t("copied"));
      });
    }
  });

  return toolbar;
}

const mermaidCopyTimers = new WeakMap<HTMLElement, number>();

function flashCopied(item: HTMLElement, copiedLabel: string): void {
  const prevTimer = mermaidCopyTimers.get(item);
  if (prevTimer) window.clearTimeout(prevTimer);
  item.dataset.copied = "true";
  item.title = copiedLabel;
  const timer = window.setTimeout(() => {
    delete item.dataset.copied;
    item.title = t("copy");
    mermaidCopyTimers.delete(item);
  }, 1200);
  mermaidCopyTimers.set(item, timer);
}

/* ---------------- 全屏弹层（交互与 ImageZoom 一致） ---------------- */

interface BodyAttrs {
  overflow: string;
  width: string;
}

function bodyScrollDisable(): BodyAttrs {
  const bodyStyle = document.body.style;
  const prev = { overflow: bodyStyle.overflow, width: bodyStyle.width };
  bodyStyle.overflow = "hidden";
  bodyStyle.width = `${document.body.clientWidth}px`;
  return prev;
}

function bodyScrollEnable(prev: BodyAttrs): void {
  const bodyStyle = document.body.style;
  bodyStyle.width = prev.width;
  bodyStyle.overflow = prev.overflow;
}

/**
 * 把图表放到全屏 `<dialog>` 弹层里展示：深色遮罩 + 顶部关闭按钮 +
 * 滚轮缩放 / 拖动平移（独立 pan-zoom），Escape / 点遮罩 / 关闭按钮退出，
 * 打开期间锁定页面滚动 —— 交互与 ImageZoom 一致。
 */
async function openFullscreen(
  _container: HTMLElement,
  mermaid: MermaidRenderer,
  source: string
): Promise<void> {
  const dialog = document.createElement("dialog");
  dialog.className = "folio-mermaid-fs";
  dialog.setAttribute("aria-label", t("fullscreen"));

  const stage = document.createElement("div");
  stage.className = "folio-mermaid-fs-stage";

  const viewport = document.createElement("div");
  viewport.className = "folio-mermaid-fs-viewport folio-mermaid-viewport";
  viewport.dataset.folioMermaidViewport = "";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "folio-mermaid-fs-close";
  closeBtn.setAttribute("aria-label", isZh() ? "关闭" : "Close");
  closeBtn.title = isZh() ? "关闭" : "Close";
  closeBtn.innerHTML = Icon.x({});

  stage.appendChild(viewport);
  dialog.append(closeBtn, stage);
  document.body.appendChild(dialog);

  const prevBody = bodyScrollDisable();
  let panzoom: PanZoomApi | null = null;

  const cleanup = (): void => {
    if (dialog.dataset.closed) return;
    dialog.dataset.closed = "true";
    panzoom?.dispose();
    dialog.close();
    dialog.remove();
    bodyScrollEnable(prevBody);
  };

  closeBtn.addEventListener("click", cleanup);
  // 点遮罩关闭（图表区域内的点击交给 pan-zoom 平移，不关闭）
  dialog.addEventListener("click", e => {
    if (
      e.target === dialog ||
      (e.target as HTMLElement).classList.contains("folio-mermaid-fs-stage")
    ) {
      cleanup();
    }
  });
  // 原生 <dialog> 在 Escape 时会先发 cancel 再发 close
  dialog.addEventListener("cancel", cleanup);
  dialog.addEventListener("close", cleanup);

  dialog.showModal();

  try {
    const { svg, bindFunctions } = await mermaid.render(
      `folio-mermaid-fs-${renderCounter++}`,
      source
    );
    viewport.innerHTML = svg;
    bindFunctions?.(viewport);
    applyDiagramThemeProps(viewport);
    const svgEl = viewport.querySelector<SVGSVGElement>("svg");
    if (svgEl) {
      // 覆盖 mermaid 内联的 max-width（自然宽度封顶），全屏下铺满视口宽度
      svgEl.style.maxWidth = "none";
      panzoom = createMermaidPanZoom(viewport, svgEl, {});
      panzoom.contain();
    }
  } catch {
    const errBox = document.createElement("div");
    errBox.className = "folio-mermaid-error-box";
    const head = document.createElement("p");
    head.className = "folio-mermaid-error-head";
    head.textContent = isZh() ? "图表渲染失败：" : "Diagram failed to render:";
    const pre = document.createElement("pre");
    pre.className = "folio-mermaid-error-src";
    pre.textContent = source;
    errBox.append(head, pre);
    viewport.appendChild(errBox);
  }
}

/* ---------------- 渲染 ---------------- */

function extractSource(container: HTMLElement): string {
  const srcEl = container.querySelector<HTMLElement>("[data-folio-mermaid-src]");
  if (!srcEl) return "";
  try {
    const parsed = JSON.parse(srcEl.textContent ?? '""');
    return typeof parsed === "string" ? parsed : "";
  } catch {
    return "";
  }
}

async function renderDiagram(
  container: HTMLElement,
  mermaid: MermaidRenderer,
  sourceOverride?: string
): Promise<void> {
  const source = sourceOverride ?? deferredSources.get(container) ?? extractSource(container);
  if (!source) return;
  deferredSources.set(container, source);

  // Defer rendering when hidden (e.g. inside an inactive <TabItem>, collapsed <details>,
  // or locked <EncryptedContent>) to avoid Mermaid measuring 0×0 bounding boxes.
  if (!isContainerVisible(container)) {
    container.dataset.folioMermaidDeferred = "1";
    return;
  }
  delete container.dataset.folioMermaidDeferred;

  container.innerHTML = "";
  container.classList.add("folio-mermaid-ready");
  container.classList.remove("folio-mermaid-error");

  const viewport = document.createElement("div");
  viewport.className = "folio-mermaid-viewport";
  viewport.dataset.folioMermaidViewport = "";
  container.appendChild(viewport);

  try {
    const { svg, bindFunctions } = await mermaid.render(`folio-mermaid-${renderCounter++}`, source);
    viewport.innerHTML = svg;
    bindFunctions?.(viewport);
  } catch {
    container.classList.add("folio-mermaid-error");
    const errBox = document.createElement("div");
    errBox.className = "folio-mermaid-error-box";
    const head = document.createElement("p");
    head.className = "folio-mermaid-error-head";
    head.textContent = isZh() ? "图表渲染失败：" : "Diagram failed to render:";
    const pre = document.createElement("pre");
    pre.className = "folio-mermaid-error-src";
    pre.textContent = source;
    errBox.append(head, pre);
    viewport.appendChild(errBox);
    return;
  }

  const svgEl = viewport.querySelector<SVGSVGElement>("svg");
  if (!svgEl) return;

  applyDiagramThemeProps(container);

  const panzoom = createMermaidPanZoom(viewport, svgEl, {});
  state.set(container, { source, viewport, panzoom });
  container.appendChild(
    buildToolbar(source, panzoom, () => void openFullscreen(container, mermaid, source))
  );
}

/** Re-render on theme change; if hidden, defer cleanly until the container is revealed. */
function watchTheme(container: HTMLElement, mermaid: MermaidRenderer): void {
  if (container.dataset.folioMermaidThemeWatched) return;
  container.dataset.folioMermaidThemeWatched = "true";
  const observer = new MutationObserver(() => {
    if (!container.isConnected) {
      observer.disconnect();
      return;
    }
    const prev = state.get(container);
    const source = prev?.source ?? deferredSources.get(container);
    prev?.panzoom.dispose();
    state.delete(container);
    if (!isContainerVisible(container)) {
      if (source) deferredSources.set(container, source);
      container.dataset.folioMermaidDeferred = "1";
      return;
    }
    mermaid.initialize(mermaidConfig());
    void renderDiagram(container, mermaid, source);
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-folio-theme"],
  });
}

function flushRevealedMermaid(scope: ParentNode = document): void {
  const mermaid = cachedMermaid;
  if (!mermaid) return;
  const targets = Array.from(scope.querySelectorAll<HTMLElement>("[data-folio-mermaid]"));
  if (scope instanceof HTMLElement && scope.hasAttribute("data-folio-mermaid")) {
    targets.unshift(scope);
  }
  let reinitDone = false;
  for (const container of targets) {
    if (!isContainerVisible(container)) continue;
    if (container.dataset.folioMermaidDeferred === "1") {
      if (!reinitDone) {
        mermaid.initialize(mermaidConfig());
        reinitDone = true;
      }
      void renderDiagram(container, mermaid);
    } else if (!container.dataset.folioMermaidReady) {
      container.dataset.folioMermaidReady = "true";
      if (!reinitDone) {
        mermaid.initialize(mermaidConfig());
        reinitDone = true;
      }
      void renderDiagram(container, mermaid);
      watchTheme(container, mermaid);
    }
  }
}

function ensureRevealListeners(): void {
  if (mermaidRevealBound) return;
  mermaidRevealBound = true;

  const scheduleFlush = (target?: ParentNode | null) => {
    const scope = target ?? document;
    requestAnimationFrame(() => flushRevealedMermaid(scope));
  };

  document.addEventListener("folio:container-reveal", event => {
    const detail = (event as CustomEvent<{ container?: HTMLElement }>).detail;
    scheduleFlush(detail?.container ?? document);
  });
  document.addEventListener("folio:content-unlocked", () => {
    void initMermaidDiagrams(document);
  });
  document.addEventListener(
    "toggle",
    event => {
      const target = event.target;
      if (target instanceof HTMLDetailsElement && target.open) {
        scheduleFlush(target);
      }
    },
    true
  );
}

export async function initMermaidDiagrams(root: ParentNode = document): Promise<void> {
  const containers = Array.from(root.querySelectorAll<HTMLElement>("[data-folio-mermaid]"));
  if (containers.length === 0) return;

  // Lazy-load the mermaid bundle only on pages containing diagrams.
  const mermaid = cachedMermaid ?? (await import("./mermaid-engine")).default;
  cachedMermaid = mermaid;
  mermaid.initialize(mermaidConfig());
  ensureRevealListeners();

  for (const container of containers) {
    if (container.dataset.folioMermaidReady && container.dataset.folioMermaidDeferred !== "1") {
      continue;
    }
    container.dataset.folioMermaidReady = "true";
    void renderDiagram(container, mermaid);
    watchTheme(container, mermaid);
  }
}
