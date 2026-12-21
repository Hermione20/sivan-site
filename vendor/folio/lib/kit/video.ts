/**
 * 视频嵌入 — 校验、播放器 URL 与 Facade HTML 构建（Bilibili + YouTube）。
 *
 * Facade 模式：SSR 只渲染「封面占位 + 播放按钮 + 题注」，
 * 构建期零请求、零 iframe；用户点击（或 `preload="auto"` 视口临近）后才由
 * 客户端创建播放器 iframe（见 runtime.ts initVideoFacades）。
 *
 * 共用属性：`title` 必填（无障碍描述与题注）、`preload` ∈ `none`（默认）| `auto`。
 * - Bilibili：`bvid`（`^BV[1-9A-HJ-NP-Za-km-z]{10}$`）、`p`（正整数，默认 1）
 * - YouTube：`id`（`^[A-Za-z0-9_-]{11}$`）
 */

export const BILIBILI_BVID_PATTERN = /^BV[1-9A-HJ-NP-Za-km-z]{10}$/;
export const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;

export type VideoPreload = "none" | "auto";

export interface BilibiliEmbedData {
  bvid: string;
  title: string;
  part: number;
  preload: VideoPreload;
  aid?: number;
  cid?: number;
  cover?: string;
}
export interface YouTubeEmbedData {
  id: string;
  title: string;
  preload: VideoPreload;
}

export type VideoEmbedData = BilibiliEmbedData | YouTubeEmbedData;

function getText(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function getPart(value: string | null | undefined): number | null {
  const part = getText(value);
  if (!part) return 1;
  if (!POSITIVE_INTEGER_PATTERN.test(part)) return null;
  const parsedPart = Number.parseInt(part, 10);
  return Number.isSafeInteger(parsedPart) ? parsedPart : null;
}

function getPreload(value: string | null | undefined): VideoPreload | null {
  const preload = getText(value);
  if (!preload) return "none";
  if (preload !== "none" && preload !== "auto") return null;
  return preload;
}

/** 归一化 Bilibili 作者可控字段；非法输入返回 null（调用方回退为字面量文本）。 */
export function getBilibiliEmbedData(
  attributes: Record<string, string | null | undefined> = {}
): BilibiliEmbedData | null {
  const bvid = getText(attributes.bvid);
  const title = getText(attributes.title);
  const part = getPart(attributes.p);
  const preload = getPreload(attributes.preload);
  if (!BILIBILI_BVID_PATTERN.test(bvid) || !title || part === null || preload === null) {
    return null;
  }

  return { bvid, title, part, preload };
}

/** 归一化 YouTube 作者可控字段；非法输入返回 null。 */
export function getYouTubeEmbedData(
  attributes: Record<string, string | null | undefined> = {}
): YouTubeEmbedData | null {
  const id = getText(attributes.id);
  const title = getText(attributes.title);
  const preload = getPreload(attributes.preload);
  if (!YOUTUBE_ID_PATTERN.test(id) || !title || preload === null) {
    return null;
  }

  return { id, title, preload };
}

/** 显式用户动作（或视口预加载）后创建的 Bilibili 外链播放器地址。 */
export function getBilibiliPlayerUrl(
  bvid: string,
  part: number | string,
  options: { aid?: string | number | null; cid?: string | number | null; autoplay?: boolean } = {}
): string | null {
  if (!BILIBILI_BVID_PATTERN.test(bvid)) return null;
  const partText = String(part);
  if (!POSITIVE_INTEGER_PATTERN.test(partText)) return null;
  const parsedPart = Number.parseInt(partText, 10);
  if (!Number.isSafeInteger(parsedPart)) return null;

  const url = new URL("https://player.bilibili.com/player.html");
  url.searchParams.set("isOutside", "true");
  const aidText = options.aid != null ? String(options.aid).trim() : "";
  if (POSITIVE_INTEGER_PATTERN.test(aidText)) {
    url.searchParams.set("aid", aidText);
  }
  url.searchParams.set("bvid", bvid);
  const cidText = options.cid != null ? String(options.cid).trim() : "";
  if (POSITIVE_INTEGER_PATTERN.test(cidText)) {
    url.searchParams.set("cid", cidText);
  }
  url.searchParams.set("p", String(parsedPart));
  url.searchParams.set("high_quality", "1");
  url.searchParams.set("danmaku", "0");
  url.searchParams.set("autoplay", options.autoplay ? "1" : "0");
  return url.toString();
}

/** 显式用户动作之后才允许创建的 YouTube（nocookie）播放器地址。 */
export function getYouTubePlayerUrl(id: string, autoplay = false): string | null {
  if (!YOUTUBE_ID_PATTERN.test(id)) return null;
  const url = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
  url.searchParams.set("rel", "0");
  url.searchParams.set("modestbranding", "1");
  if (autoplay) url.searchParams.set("autoplay", "1");
  return url.toString();
}

/** 运行时按 provider 分派的播放器地址入口。 */
export function getVideoPlayerUrl(
  provider: string | null,
  data: Record<string, string | null | undefined>,
  autoplay = false
): string | null {
  if (provider === "youtube") return getYouTubePlayerUrl(getText(data.id), autoplay);
  return getBilibiliPlayerUrl(getText(data.bvid), getText(data.part) || "1", {
    aid: data.aid,
    cid: data.cid,
    autoplay,
  });
}

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

/** 视频页外链（题注角标跳转原视频）。 */
export function getBilibiliWatchUrl(bvid: string, part: number): string {
  const url = new URL(`https://www.bilibili.com/video/${bvid}/`);
  if (part > 1) url.searchParams.set("p", String(part));
  return url.toString();
}

export function getYouTubeWatchUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

function facadeFigure(options: {
  provider: "bilibili" | "youtube";
  key: string;
  title: string;
  preload: VideoPreload;
  watchUrl: string;
  sourceLabel: string;
  cover?: string;
  extraAttrs?: string;
}): string {
  const { provider, key, title, preload, watchUrl, sourceLabel, cover, extraAttrs } = options;
  const coverImg = cover
    ? `<img class="folio-video-cover" src="${escapeAttr(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
    : "";
  return [
    `<figure class="folio-video not-content" data-folio-video data-folio-video-provider="${provider}"`,
    ` data-folio-video-${provider === "bilibili" ? "bvid" : "id"}="${escapeAttr(key)}"`,
    ` data-folio-video-title="${escapeAttr(title)}"`,
    extraAttrs ?? "",
    ` data-video-preload="${preload}">`,
    '<div class="folio-video-stage">',
    coverImg,
    `<button type="button" class="folio-video-play" data-folio-video-activate aria-label="播放：${escapeAttr(title)}">`,
    '<span class="folio-video-play-icon" aria-hidden="true"></span>',
    "</button>",
    "</div>",
    '<figcaption class="folio-video-caption">',
    `<strong class="folio-video-title">${escapeAttr(title)}</strong>`,
    `<a class="folio-video-source" href="${watchUrl}" target="_blank" rel="noopener noreferrer">${escapeAttr(sourceLabel)}</a>`,
    "</figcaption>",
    "</figure>",
  ].join("");
}

/** 渲染 Bilibili 静态 Facade（`figure.folio-video[data-folio-video]`）。 */
export function bilibiliFacade(embed: BilibiliEmbedData): string {
  const attrs = [
    ` data-folio-video-part="${embed.part}"`,
    embed.aid ? ` data-folio-video-aid="${embed.aid}"` : "",
    embed.cid ? ` data-folio-video-cid="${embed.cid}"` : "",
  ].join("");
  return facadeFigure({
    provider: "bilibili",
    key: embed.bvid,
    title: embed.title,
    preload: embed.preload,
    watchUrl: getBilibiliWatchUrl(embed.bvid, embed.part),
    sourceLabel: embed.bvid,
    cover: embed.cover,
    extraAttrs: attrs,
  });
}

/** 渲染 YouTube 静态 Facade（nocookie 播放器；题注外链指向 watch 页）。 */
export function youtubeFacade(embed: YouTubeEmbedData): string {
  return facadeFigure({
    provider: "youtube",
    key: embed.id,
    title: embed.title,
    preload: embed.preload,
    watchUrl: getYouTubeWatchUrl(embed.id),
    sourceLabel: embed.id,
  });
}

function mountVideoIframe(root: HTMLElement, autoplay: boolean): void {
  if (root.dataset.folioVideoMounted === "1") return;
  const stage = root.querySelector<HTMLElement>(".folio-video-stage");
  if (!stage) return;
  const provider = root.dataset.folioVideoProvider ?? "bilibili";
  const playerUrl = getVideoPlayerUrl(
    provider,
    {
      bvid: root.dataset.folioVideoBvid,
      id: root.dataset.folioVideoId,
      part: root.dataset.folioVideoPart,
      aid: root.dataset.folioVideoAid,
      cid: root.dataset.folioVideoCid,
    },
    autoplay
  );
  if (!playerUrl) return;
  root.dataset.folioVideoMounted = "1";

  const iframe = document.createElement("iframe");
  iframe.className = "folio-video-player";
  iframe.src = playerUrl;
  iframe.title = root.dataset.folioVideoTitle || "Video player";
  iframe.setAttribute("scrolling", "no");
  iframe.setAttribute("border", "0");
  iframe.setAttribute("frameborder", "no");
  iframe.setAttribute("framespacing", "0");
  iframe.setAttribute("allowfullscreen", "true");
  iframe.allow = "autoplay; fullscreen; picture-in-picture";
  iframe.referrerPolicy = "strict-origin-when-cross-origin";

  stage.replaceChildren(iframe);
}

/** 客户端激活所有 `.folio-video[data-folio-video]` 占位容器（幂等，支持 View Transitions）。 */
export function initVideoFacades(): void {
  if (typeof document === "undefined") return;
  const figures = document.querySelectorAll<HTMLElement>("[data-folio-video]");
  for (const fig of figures) {
    if (fig.dataset.folioVideoInit === "1") continue;
    fig.dataset.folioVideoInit = "1";

    const btn = fig.querySelector<HTMLButtonElement>("[data-folio-video-activate]");
    btn?.addEventListener("click", () => mountVideoIframe(fig, true));

    if (fig.dataset.videoPreload === "auto" && "IntersectionObserver" in window) {
      const io = new IntersectionObserver(
        entries => {
          if (entries.some(e => e.isIntersecting)) {
            io.disconnect();
            mountVideoIframe(fig, false);
          }
        },
        { rootMargin: "200px" }
      );
      io.observe(fig);
    }
  }
}
