/**
 * Optional post-build OG image generator (Anthropic Editorial card layout).
 *
 * Requires optional peer dependencies `satori`, `@resvg/resvg-js`, and `sharp`.
 * When any peer is absent, logs a clear non-fatal warning and skips generation.
 */

import fs from "node:fs/promises";
import path from "node:path";
import type { FolioOgFontSpec } from "../options.js";
import type { BuildLogger } from "./optimize-svg.js";

const DESIGN_WIDTH = 1200;
const DESIGN_HEIGHT = 630;
const INK = "#191918";
const PAPER = "#faf8f4";
const CARD_SURFACE = "#fcfbf8";

const COLORS = {
  brandDark: "#173f47",
  brandAccent: "#2b7a78",
  textMain: "#102a30",
  textSub: "#4a666c",
  textMuted: "#6c868c",
};

const CARD_WIDTH = 980;
const CARD_HEIGHT = 510;
const CARD_PAD_X = 52;
const FOOTER_PAD_RIGHT = 28;
const DESC_SAFE_RIGHT = 84;
const META_SIZE = 18;
const TAG_SIZE = 15;
const TAG_PAD_X = 14;
const TAG_BORDER = 1;
const TAG_GAP = 10;
const CARD_INNER_WIDTH = CARD_WIDTH - CARD_PAD_X * 2 - 5 - FOOTER_PAD_RIGHT;

export interface OgItem {
  id: string;
  title: string;
  description?: string;
  author?: string;
  pubDatetime?: string;
  category?: string;
  tags?: string[];
}

export interface OgRenderOptions {
  outDir: string;
  scale?: number;
  concurrency?: number;
  brand?: string;
  tagline?: string;
  siteUrl?: string;
  fonts?: FolioOgFontSpec[];
}

export interface EditorialPalette {
  bg: string;
  accent: string;
  hsl: { hue: number; sat: number; light: number };
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = s / 100;
  const ln = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) => ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (v: number) =>
    Math.round(v * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

/**
 * Deterministic editorial paper palette derived from a page title via FNV-1a + Murmur3.
 */
export function generateAnthropicColorFromTitle(title: string): EditorialPalette {
  const normalized = (title || "Starlight Folio").trim();

  let h1 = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    h1 ^= normalized.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  h1 = h1 >>> 0;

  let h2 = h1 ^ (h1 >>> 16);
  h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  h2 = h2 ^ (h2 >>> 13);
  h2 = Math.imul(h2, 0xc2b2ae35) >>> 0;
  h2 = (h2 ^ (h2 >>> 16)) >>> 0;

  const factorH = h1 / 0x100000000;
  const factorS = (h2 & 0xffff) / 0x10000;
  const factorL = ((h2 >>> 16) & 0xffff) / 0x10000;

  const hue = Math.round(factorH * 3600) / 10;
  const warmth = (Math.cos(((hue - 24) * Math.PI) / 180) + 1) / 2;
  const minSat = 18 + warmth * 14;
  const maxSat = 34 + warmth * 22;
  const sat = Math.round(minSat + factorS * (maxSat - minSat));
  const light = Math.round(63 + factorL * 14);
  const accentHue = Math.round(((hue + 22) % 360) * 10) / 10;
  const accentSat = Math.max(16, Math.round(sat * 0.75));

  return {
    bg: hslToHex(hue, sat, light),
    accent: hslToHex(accentHue, accentSat, 88),
    hsl: { hue, sat, light },
  };
}

const toDataUri = (svg: string): string =>
  `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

const SPARKLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <path d="M24 8C24 17.5 17.5 24 8 24C17.5 24 24 30.5 24 40C24 30.5 30.5 24 40 24C30.5 24 24 17.5 24 8Z" fill="${PAPER}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>
  <path d="M48 36C48 41.2 44.2 45 39 45C44.2 45 48 48.8 48 54C48 48.8 51.8 45 57 45C51.8 45 48 36 48 36Z" fill="var(--accent)" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
  <circle cx="14" cy="48" r="2.5" fill="${INK}"/>
</svg>`;

const handPenSvg = (
  accent: string
): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220" fill="none">
  <g stroke="${INK}" stroke-width="2.4" stroke-linecap="round">
    <line x1="26" y1="42" x2="16" y2="33"/>
    <line x1="38" y1="31" x2="35" y2="19"/>
    <line x1="20" y1="56" x2="9" y2="55"/>
  </g>
  <path d="M18 76C28 69 36 78 46 72C54 67 60 73 68 69" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M92 92L152 152C157 157 165 157 170 152C175 147 175 139 170 134L110 74L92 92Z" fill="${PAPER}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>
  <path d="M86 98L104 80L111 87L93 105L86 98Z" fill="${accent}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>
  <path d="M64 78L86 98L104 80L84 58L64 78Z" fill="${PAPER}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>
  <path d="M36 52L64 78L84 58L36 52Z" fill="${accent}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>
  <line x1="36" y1="52" x2="58" y2="66" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>
  <circle cx="61" cy="68" r="2.6" fill="${INK}"/>
  <path d="M158 214L142 178L192 154L212 198" fill="${accent}" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="164" cy="186" r="3" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>
  <path d="M148 175C136 173 122 167 112 158C103 150 96 141 94 132C92 124 98 118 106 121C113 123 119 129 124 134L146 112C155 104 168 110 175 123C182 136 186 148 187 157L148 175Z" fill="${PAPER}" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M138 118C124 103 108 87 95 76C88 70 81 74 82 81C83 88 94 99 109 113" fill="${PAPER}" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M128 144C114 135 99 122 89 110C84 104 88 97 95 100C104 104 115 113 125 122" fill="${PAPER}" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const charAdvance = (ch: string): number => (/^[\x20-\x7e]$/.test(ch) ? 0.6 : 1.2);
const measure = (str: string, size: number): number =>
  [...str].reduce((w, ch) => w + charAdvance(ch) * size, 0);

function fitTags(tags: string[], available: number): string[] {
  const fitted: string[] = [];
  let used = 0;
  for (const tag of tags) {
    const width = measure(`#${tag}`, TAG_SIZE) + (TAG_PAD_X * 2 + TAG_BORDER * 2);
    const next = used + (fitted.length ? TAG_GAP : 0) + width;
    if (next > available) break;
    fitted.push(tag);
    used = next;
  }
  return fitted;
}

const SCALED_LENGTH_KEYS = new Set([
  "fontSize",
  "letterSpacing",
  "width",
  "height",
  "minWidth",
  "minHeight",
  "maxWidth",
  "maxHeight",
  "padding",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "margin",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "gap",
  "rowGap",
  "columnGap",
  "top",
  "right",
  "bottom",
  "left",
  "border",
  "borderTop",
  "borderRight",
  "borderBottom",
  "borderLeft",
  "borderWidth",
  "borderRadius",
  "boxShadow",
  "backgroundSize",
]);

function scaleLength(value: unknown, factor: number): unknown {
  if (typeof value === "number") return value * factor;
  if (typeof value !== "string") return value;
  return value.replace(
    /(-?\d+(?:\.\d+)?)px/g,
    (_, n) => `${Math.round(Number(n) * factor * 100) / 100}px`
  );
}

interface SatoriNode {
  type: string;
  props?: {
    style?: Record<string, unknown>;
    width?: number;
    height?: number;
    src?: string;
    children?: unknown;
  };
}

function scaleTree(node: unknown, factor: number): unknown {
  if (Array.isArray(node)) return node.map(child => scaleTree(child, factor));
  if (!node || typeof node !== "object") return node;
  const el = node as SatoriNode;
  const props = el.props ? { ...el.props } : undefined;
  if (props?.style) {
    const style = { ...props.style };
    for (const key of SCALED_LENGTH_KEYS) {
      if (key in style) style[key] = scaleLength(style[key], factor);
    }
    props.style = style;
  }
  if (typeof props?.width === "number") props.width *= factor;
  if (typeof props?.height === "number") props.height *= factor;
  if (props?.children) props.children = scaleTree(props.children, factor);
  return { ...el, props };
}

const textNode = (content: string, style: Record<string, unknown>): SatoriNode => ({
  type: "div",
  props: { style: { display: "flex", ...style }, children: content },
});

export function buildOgTree(
  item: OgItem,
  config: {
    brand: string;
    tagline?: string;
    siteUrl?: string;
    primaryFont: string;
    scale: number;
  }
): SatoriNode {
  const theme = generateAnthropicColorFromTitle(item.title);
  const date = item.pubDatetime ? String(item.pubDatetime).slice(0, 10) : "";
  const metaParts: string[] = [];
  if (item.author) metaParts.push(item.author);
  if (date) metaParts.push(date);
  if (item.category) metaParts.push(item.category);
  const metaText = metaParts.join("  ·  ");
  const tagsAvailable = CARD_INNER_WIDTH - measure(metaText, META_SIZE) - 24;
  const visibleTags = fitTags(item.tags ?? [], tagsAvailable);
  const displayHost = config.siteUrl
    ? config.siteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")
    : "";

  const tree: SatoriNode = {
    type: "div",
    props: {
      style: {
        width: `${DESIGN_WIDTH}px`,
        height: `${DESIGN_HEIGHT}px`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        overflow: "hidden",
        backgroundColor: theme.bg,
        fontFamily: config.primaryFont,
      },
      children: [
        {
          type: "div",
          props: {
            style: {
              position: "absolute",
              top: 0,
              left: 0,
              width: `${DESIGN_WIDTH}px`,
              height: `${DESIGN_HEIGHT}px`,
              display: "flex",
              backgroundImage:
                "radial-gradient(rgba(25,25,24,0.11) 1.25px, transparent 1.25px), linear-gradient(to right, rgba(25,25,24,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(25,25,24,0.04) 1px, transparent 1px)",
              backgroundSize: "24px 24px, 96px 96px, 96px 96px",
            },
          },
        },
        {
          type: "div",
          props: {
            style: {
              position: "absolute",
              top: "22px",
              bottom: "22px",
              left: "26px",
              right: "26px",
              display: "flex",
              border: "2px solid rgba(25,25,24,0.28)",
              borderRadius: "34px",
            },
          },
        },
        {
          type: "img",
          props: {
            src: toDataUri(SPARKLE_SVG.replace("var(--accent)", theme.accent)),
            width: 64,
            height: 64,
            style: {
              position: "absolute",
              top: "34px",
              left: "42px",
              width: "64px",
              height: "64px",
            },
          },
        },
        {
          type: "div",
          props: {
            style: {
              position: "relative",
              width: `${CARD_WIDTH}px`,
              height: `${CARD_HEIGHT}px`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              padding: `42px ${CARD_PAD_X}px`,
              backgroundColor: CARD_SURFACE,
              border: `2.5px solid ${INK}`,
              borderRadius: "28px",
              boxShadow: "0 14px 36px rgba(25,25,24,0.16)",
            },
            children: [
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingBottom: "24px",
                    borderBottom: "1.5px solid rgba(23,63,71,0.1)",
                  },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          alignItems: "center",
                          gap: "14px",
                          whiteSpace: "nowrap",
                        },
                        children: [
                          textNode(config.brand, {
                            fontSize: 32,
                            fontWeight: 700,
                            color: COLORS.brandDark,
                            letterSpacing: "-0.5px",
                            lineHeight: 1.1,
                          }),
                          ...(config.tagline
                            ? [
                                textNode("/", {
                                  fontSize: 22,
                                  color: "rgba(43,122,120,0.35)",
                                  lineHeight: 1.1,
                                }),
                                textNode(config.tagline, {
                                  fontSize: 22,
                                  fontWeight: 400,
                                  color: COLORS.brandAccent,
                                  lineHeight: 1.1,
                                }),
                              ]
                            : []),
                        ],
                      },
                    },
                    ...(displayHost
                      ? [
                          textNode(displayHost, {
                            fontSize: 16,
                            fontWeight: 700,
                            color: COLORS.brandAccent,
                            backgroundColor: "rgba(40,215,211,0.12)",
                            padding: "8px 18px",
                            borderRadius: "999px",
                            letterSpacing: "0.3px",
                            flexShrink: 0,
                          }),
                        ]
                      : []),
                  ],
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    gap: "18px",
                    flex: "1",
                    minHeight: 0,
                    padding: "16px 0",
                    overflow: "hidden",
                  },
                  children: [
                    textNode(item.title, {
                      fontSize: 40,
                      fontWeight: 700,
                      color: COLORS.textMain,
                      lineHeight: 1.32,
                      letterSpacing: "-0.4px",
                      display: "-webkit-box",
                      WebkitBoxOrient: "vertical",
                      WebkitLineClamp: 2,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      wordBreak: "break-word",
                    }),
                    ...(item.description
                      ? [
                          textNode(item.description, {
                            fontSize: 21,
                            fontWeight: 400,
                            color: COLORS.textSub,
                            lineHeight: 1.55,
                            paddingRight: `${DESC_SAFE_RIGHT}px`,
                            display: "-webkit-box",
                            WebkitBoxOrient: "vertical",
                            WebkitLineClamp: 3,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            wordBreak: "break-word",
                          }),
                        ]
                      : []),
                  ],
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "24px",
                    paddingTop: "20px",
                    paddingRight: `${FOOTER_PAD_RIGHT}px`,
                    minWidth: 0,
                    overflow: "hidden",
                    borderTop: "1.5px solid rgba(23,63,71,0.1)",
                  },
                  children: [
                    textNode(metaText, {
                      fontSize: META_SIZE,
                      fontWeight: 700,
                      color: COLORS.textMuted,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }),
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "flex-end",
                          gap: `${TAG_GAP}px`,
                          flex: "1 1 0%",
                          minWidth: 0,
                          maxWidth: "500px",
                          height: "36px",
                          overflow: "hidden",
                          flexWrap: "nowrap",
                        },
                        children: visibleTags.map(tag =>
                          textNode(`#${tag}`, {
                            fontSize: TAG_SIZE,
                            fontWeight: 700,
                            color: COLORS.brandDark,
                            backgroundImage:
                              "linear-gradient(135deg, rgba(40,215,211,0.16), rgba(140,233,154,0.22))",
                            border: "1px solid rgba(43,122,120,0.18)",
                            padding: `6px ${TAG_PAD_X}px`,
                            borderRadius: "8px",
                            whiteSpace: "nowrap",
                            flexShrink: 0,
                          })
                        ),
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
        {
          type: "img",
          props: {
            src: toDataUri(handPenSvg(theme.accent)),
            width: 215,
            height: 215,
            style: {
              position: "absolute",
              right: "24px",
              bottom: "20px",
              width: "215px",
              height: "215px",
            },
          },
        },
      ],
    },
  };

  return scaleTree(tree, config.scale) as SatoriNode;
}

/**
 * Generates OG JPEG cards for the provided items using optional peers
 * (`satori`, `@resvg/resvg-js`, `sharp`).
 */
export async function generateOgImages(
  items: OgItem[],
  options: OgRenderOptions,
  logger?: BuildLogger
): Promise<number> {
  if (items.length === 0) return 0;

  const scale = options.scale ?? 0.75;
  const width = Math.round(DESIGN_WIDTH * scale);
  const height = Math.round(DESIGN_HEIGHT * scale);
  const concurrency = Math.max(1, Math.min(8, options.concurrency ?? 4));
  const brand = options.brand ?? "Starlight Folio";

  if (!options.fonts || options.fonts.length === 0) {
    logger?.warn(
      "[starlight-theme-folio] Skipping OG image generation: configure at least one TTF/OTF font in `build.og.fonts`."
    );
    return 0;
  }

  type SatoriFn = (
    node: unknown,
    opts: { width: number; height: number; fonts: unknown[]; embedFont: boolean }
  ) => Promise<string>;
  type ResvgCtor = new (
    svg: string,
    opts: { fitTo: { mode: "width"; value: number } }
  ) => {
    render(): { pixels: Uint8Array; width: number; height: number };
  };
  type SharpFn = (
    input: Buffer,
    opts: { raw: { width: number; height: number; channels: number } }
  ) => {
    jpeg(opts: Record<string, unknown>): { toBuffer(): Promise<Buffer> };
  };

  let satori: SatoriFn;
  let Resvg: ResvgCtor;
  let sharp: SharpFn;
  try {
    const [satoriMod, resvgMod, sharpMod] = (await Promise.all([
      import("satori" as string),
      import("@resvg/resvg-js" as string),
      import("sharp" as string),
    ])) as [{ default: SatoriFn }, { Resvg: ResvgCtor }, { default: SharpFn }];
    satori = satoriMod.default;
    Resvg = resvgMod.Resvg;
    sharp = sharpMod.default;
  } catch {
    logger?.warn(
      '[starlight-theme-folio] Skipping OG image generation: install optional peers "satori", "@resvg/resvg-js", and "sharp".'
    );
    return 0;
  }

  const loadedFonts = await Promise.all(
    options.fonts.map(async spec => ({
      name: spec.name,
      data: await fs.readFile(spec.path),
      weight: spec.weight ?? 400,
      style: spec.style ?? "normal",
    }))
  );

  const primaryFont = loadedFonts[0].name;
  await fs.mkdir(options.outDir, { recursive: true });

  let index = 0;
  let generated = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++];
      const tree = buildOgTree(item, {
        brand,
        tagline: options.tagline,
        siteUrl: options.siteUrl,
        primaryFont,
        scale,
      });
      const svg = await satori(tree, {
        width,
        height,
        fonts: loadedFonts,
        embedFont: true,
      });
      const raster = new Resvg(svg, { fitTo: { mode: "width", value: width } }).render();
      const jpeg = await sharp(Buffer.from(raster.pixels), {
        raw: { width: raster.width, height: raster.height, channels: 4 },
      })
        .jpeg({ quality: 78, chromaSubsampling: "4:2:0", progressive: true, mozjpeg: true })
        .toBuffer();

      const outFile = path.join(options.outDir, `${item.id}.jpg`);
      await fs.mkdir(path.dirname(outFile), { recursive: true });
      await fs.writeFile(outFile, jpeg);
      generated += 1;
    }
  });
  await Promise.all(workers);

  logger?.info(`[starlight-theme-folio] Generated ${generated} OG images in ${options.outDir}.`);
  return generated;
}

/**
 * Extracts minimal page titles & descriptions from built HTML under `distDir`
 * for automated post-build OG card generation.
 */
export async function collectOgItemsFromDist(distDir: string): Promise<OgItem[]> {
  const items: OgItem[] = [];
  const walk = async (dir: string, relPrefix: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "og" || entry.name === "print" || entry.name === "_astro") continue;
        await walk(full, relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
      } else if (entry.isFile() && entry.name === "index.html") {
        const html = await fs.readFile(full, "utf8");
        if (html.includes('name="robots" content="noindex')) continue;
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        const descMatch = html.match(/<meta\s+name="description"\s+content="([^"]*)"/i);
        const title = titleMatch?.[1]?.trim();
        if (!title) continue;
        items.push({
          id: relPrefix || "index",
          title,
          description: descMatch?.[1]?.trim(),
        });
      }
    }
  };
  try {
    await walk(distDir, "");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return items;
}
