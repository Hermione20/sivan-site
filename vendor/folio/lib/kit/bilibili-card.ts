/**
 * Starlight Folio Docs Kit — Bilibili 视频/影视/课程链接卡片（纯 TS，无框架）
 *
 * 支持：
 * - BV 号（如 BV1GJ411x7h7）
 * - av 号（如 av170001 或纯数字）
 * - 影视/番剧号（ep12345 / ss12345）
 * - 课程号（cheese:ep... 或 cheese123）
 * 标签对应展示：BV号 / av号 / 影视号 / 课程号。
 */

import { el } from "./html";

export interface BilibiliCardOptions {
  /** Bilibili 视频/课程/影视号（BV / av / ep / ss / cheese） */
  bvid?: string;
  id?: string;
  /** 分 P 编号（1 起，指向合集视频具体分 P） */
  p?: number;
  /** 链接打开方式 */
  target?: string;
}

/** Bilibili 视频静态数据（构建期抓取） */
export interface BilibiliVideoData {
  title: string;
  desc: string;
  uploader: string;
  uploaderFace: string;
  cover: string;
  /** 秒 */
  duration: number;
  aid?: number;
  cid?: number;
  pages?: { page: number; cid: number; part?: string; duration?: number }[];
}

export type BilibiliTypeInfo = {
  type: "bv" | "av" | "bangumi" | "cheese" | "video";
  id: string;
  url: string;
  label: string;
  p?: number;
};

export function parseBilibiliId(input: string): BilibiliTypeInfo {
  let raw = (input || "").trim();
  let part: number | undefined;
  const partMatch = raw.match(/^([^?#]+)\?p=([1-9]\d*)$/i);
  if (partMatch) {
    const parsed = Number.parseInt(partMatch[2], 10);
    if (Number.isSafeInteger(parsed)) {
      raw = partMatch[1];
      part = parsed;
    }
  }
  if (/^BV[1-9A-HJ-NP-Za-km-z]{10}$/i.test(raw)) {
    return {
      type: "bv",
      id: raw,
      url: `https://www.bilibili.com/video/${raw}`,
      label: "BV号",
      ...(part ? { p: part } : {}),
    };
  }
  const avMatch = raw.match(/^(?:av|AV)?(\d+)$/);
  if (avMatch) {
    const aid = avMatch[1];
    return {
      type: "av",
      id: `av${aid}`,
      url: `https://www.bilibili.com/video/av${aid}`,
      label: "av号",
      ...(part ? { p: part } : {}),
    };
  }
  if (/^(?:ep|ss)\d+$/i.test(raw)) {
    return {
      type: "bangumi",
      id: raw,
      url: `https://www.bilibili.com/bangumi/play/${raw}`,
      label: "影视号",
    };
  }
  if (/^cheese/i.test(raw)) {
    const cid = raw.replace(/^cheese:?/i, "");
    return {
      type: "cheese",
      id: raw,
      url: `https://www.bilibili.com/cheese/play/${cid}`,
      label: "课程号",
    };
  }
  return {
    type: "video",
    id: raw,
    url: `https://www.bilibili.com/video/${raw}`,
    label: "Bilibili",
  };
}

/** 构建期抓取 Bilibili 视频元数据；失败返回 null（卡片仍渲染为纯链接） */
export async function fetchBilibiliVideo(rawId: string): Promise<BilibiliVideoData | null> {
  const info = parseBilibiliId(rawId);
  let apiUrl = "";
  if (info.type === "bv") {
    apiUrl = `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(info.id)}`;
  } else if (info.type === "av") {
    const aid = info.id.replace(/^av/i, "");
    apiUrl = `https://api.bilibili.com/x/web-interface/view?aid=${encodeURIComponent(aid)}`;
  } else {
    // 影视 / 课程类接口受限，返回优雅兜底
    return {
      title: info.id,
      desc: "",
      uploader: "哔哩哔哩",
      uploaderFace: "",
      cover: "",
      duration: 0,
    };
  }

  try {
    const res = await fetch(apiUrl, { headers: { "User-Agent": "Starlight-Folio-Build" } });
    if (!res.ok) return null;
    const json: Record<string, unknown> = await res.json();
    const data = json.data as Record<string, unknown> | undefined;
    if (json.code !== 0 || !data) return null;
    const owner = data.owner as Record<string, unknown> | undefined;
    const rawPages = Array.isArray(data.pages) ? data.pages : [];
    const pages = rawPages
      .map(item => {
        const rec = item as Record<string, unknown>;
        if (typeof rec?.page !== "number" || typeof rec?.cid !== "number") return null;
        return {
          page: rec.page,
          cid: rec.cid,
          part: typeof rec.part === "string" ? rec.part : undefined,
          duration: typeof rec.duration === "number" ? rec.duration : undefined,
        };
      })
      .filter(
        (
          x
        ): x is {
          page: number;
          cid: number;
          part: string | undefined;
          duration: number | undefined;
        } => x !== null
      );
    return {
      title: typeof data.title === "string" ? data.title : info.id,
      desc: typeof data.desc === "string" ? data.desc : "",
      uploader: typeof owner?.name === "string" ? owner.name : "",
      uploaderFace: typeof owner?.face === "string" ? owner.face.replace(/^http:/, "https:") : "",
      cover: typeof data.pic === "string" ? data.pic.replace(/^http:/, "https:") : "",
      duration: typeof data.duration === "number" ? data.duration : 0,
      aid: typeof data.aid === "number" ? data.aid : undefined,
      cid: typeof data.cid === "number" ? data.cid : undefined,
      pages,
    };
  } catch {
    return null;
  }
}

/** 秒 → mm:ss / h:mm:ss */
function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

/**
 * Bilibili 视频/课程/影视链接卡片（整卡可点击；封面在左、标题简介在右、角标按类型标示）。
 */
export function bilibiliCard(
  options: BilibiliCardOptions,
  data: BilibiliVideoData | null = null
): string {
  const rawId = options.id || options.bvid || "";
  const info = parseBilibiliId(rawId);
  const target = options.target || "_blank";
  const rawPart = options.p ?? info.p;
  const part =
    (info.type === "bv" || info.type === "av") &&
    typeof rawPart === "number" &&
    Number.isInteger(rawPart) &&
    rawPart >= 1
      ? rawPart
      : undefined;
  const matchedPage = part ? data?.pages?.find(item => item.page === part) : undefined;
  const href = part ? `${info.url}?p=${part}` : info.url;
  const duration =
    matchedPage?.duration && matchedPage.duration > 0
      ? matchedPage.duration
      : (data?.duration ?? 0);

  const cover = data?.cover
    ? el("span", { class: "folio-bili-card-cover" }, [
        `<img src="${escapeAttr(data.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`,
        duration > 0
          ? el("span", { class: "folio-bili-card-duration" }, formatDuration(duration))
          : null,
      ])
    : null;

  const baseTitle = data?.title || info.id;
  const title = part
    ? matchedPage?.part && matchedPage.part !== data?.title
      ? `${matchedPage.part} - ${baseTitle}`
      : `P${part} - ${baseTitle}`
    : baseTitle;
  const sourceLabel = part ? `${info.id} · P${part}` : info.id;
  const uploader = data?.uploader
    ? el("span", { class: "folio-bili-card-up" }, [
        data.uploaderFace
          ? `<img class="folio-bili-card-avatar" src="${escapeAttr(data.uploaderFace)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
          : null,
        el("span", {}, data.uploader),
      ])
    : null;

  return el(
    "a",
    {
      class: "folio-bili-card",
      href,
      target,
      rel: target === "_blank" ? "noopener noreferrer" : undefined,
      "data-folio-bili-card": "",
    },
    [
      cover,
      el("span", { class: "folio-bili-card-body" }, [
        el("span", { class: "folio-bili-card-title" }, title),
        data?.desc ? el("span", { class: "folio-bili-card-desc" }, data.desc) : null,
        el("span", { class: "folio-bili-card-meta" }, [
          uploader,
          el("span", { class: "folio-bili-card-source" }, sourceLabel),
        ]),
      ]),
    ]
  );
}
