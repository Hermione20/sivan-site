/**
 * Rehype plugin: renders inline LaTeX (`$...$`) inside raw HTML `<figure>` blocks
 * (`<figcaption>` and SVG `<text>`) as well as HAST `<figcaption>` elements.
 * Must run before `rehype-katex`.
 */
import katex from "katex";

type HastNode = {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

const CJK_RE = /[\u4e00-\u9fff]/;

const FIG_COLOR_MAP: Record<string, { color: string; weight?: string }> = {
  "fig-title": { color: "var(--sl-color-white)", weight: "600" },
  "fig-label": { color: "var(--sl-color-fg, var(--sl-color-text))", weight: "500" },
  "fig-muted": { color: "var(--sl-color-gray-3)" },
  "fig-accent": { color: "var(--sl-color-accent-high)", weight: "600" },
  "fig-blue": { color: "var(--sl-color-blue-high)", weight: "500" },
  "fig-green": { color: "var(--sl-color-green-high)", weight: "500" },
  "fig-orange": { color: "var(--sl-color-orange-high)", weight: "500" },
  "fig-purple": { color: "var(--sl-color-purple-high)", weight: "500" },
  "fig-red": { color: "var(--sl-color-red-high)", weight: "500" },
};

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function findInlineMathPairs(text: string): Array<[number, number]> {
  const positions: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== "$") continue;
    let bs = 0;
    for (let k = i - 1; k >= 0 && text[k] === "\\"; k -= 1) bs += 1;
    if (bs % 2 === 1) continue;
    if (text[i + 1] === "$") {
      while (i + 1 < text.length && text[i + 1] === "$") i += 1;
      continue;
    }
    positions.push(i);
  }

  const n = positions.length;
  if (n < 2) return [];

  const pairOk = new Array<boolean>(n).fill(false);
  const take = new Array<boolean>(n).fill(false);
  const dp = new Array<number>(n + 1).fill(0);

  for (let i = n - 1; i >= 0; i -= 1) {
    let best = dp[i + 1] + 1;
    if (i + 1 < n) {
      const span = text.slice(positions[i] + 1, positions[i + 1]);
      const stripped = span.replace(/\\text\{[^{}]*\}/g, "");
      pairOk[i] =
        span.length > 0 && !span.startsWith(" ") && !span.endsWith(" ") && !CJK_RE.test(stripped);
      if (pairOk[i] && dp[i + 2] < best) {
        best = dp[i + 2];
        take[i] = true;
      }
    }
    dp[i] = best;
  }

  const pairs: Array<[number, number]> = [];
  let idx = 0;
  while (idx < n) {
    if (take[idx]) {
      pairs.push([positions[idx], positions[idx + 1]]);
      idx += 2;
    } else {
      idx += 1;
    }
  }
  return pairs;
}

type KatexOutputMode = "mathml" | "html" | "htmlAndMathml";

function renderInlineKatexHtml(segment: string, output: KatexOutputMode): string {
  const pairs = findInlineMathPairs(segment);
  if (pairs.length === 0) return segment;
  let out = "";
  let cur = 0;
  for (const [start, end] of pairs) {
    out += segment.slice(cur, start);
    const tex = decodeHtmlEntities(segment.slice(start + 1, end));
    out += katex.renderToString(tex, {
      throwOnError: false,
      strict: false,
      output,
    });
    cur = end + 1;
  }
  out += segment.slice(cur);
  return out;
}

function renderHtmlTextNodes(html: string, output: KatexOutputMode): string {
  const parts = html.split(/(<[^>]+>)/g);
  return parts
    .map(part => {
      if (!part || part.startsWith("<")) return part;
      return renderInlineKatexHtml(part, output);
    })
    .join("");
}

function getAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = attrs.match(re);
  return m ? (m[1] ?? m[2]) : undefined;
}

function transformSvgMath(raw: string, output: KatexOutputMode): string {
  return raw.replace(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/g, (fullSvg, svgAttrs, svgBody) => {
    const vb = getAttr(svgAttrs, "viewBox");
    const svgW = vb ? Number(vb.trim().split(/[\s,]+/)[2]) || 720 : 720;

    let changed = false;
    const nextBody = svgBody.replace(
      /<text\b([^>]*)>([\s\S]*?)<\/text>/g,
      (fullText: string, attrs: string, inner: string) => {
        if (!inner.includes("$") || inner.includes("<tspan")) return fullText;
        const pairs = findInlineMathPairs(inner);
        if (pairs.length === 0) return fullText;

        const x = Number(getAttr(attrs, "x") ?? 0);
        const y = Number(getAttr(attrs, "y") ?? 0);
        const fs = Number(getAttr(attrs, "font-size") ?? 11);
        const anchor = getAttr(attrs, "text-anchor") || "start";
        const cls = getAttr(attrs, "class") || "";

        let foX = x;
        let foW = Math.max(60, svgW - x - 8);
        let jc = "flex-start";
        if (anchor === "middle") {
          const half = Math.max(30, Math.min(x - 4, svgW - x - 4));
          foX = x - half;
          foW = half * 2;
          jc = "center";
        } else if (anchor === "end") {
          foX = 4;
          foW = Math.max(60, x - 4);
          jc = "flex-end";
        }

        const foH = Math.max(24, fs * 2.3);
        const foY = y - fs * 1.15;

        let colorCss = "";
        for (const token of cls.split(/\s+/)) {
          const hit = FIG_COLOR_MAP[token];
          if (hit) {
            colorCss = `color:${hit.color};${hit.weight ? `font-weight:${hit.weight};` : ""}`;
            break;
          }
        }
        const explicitFill = getAttr(attrs, "fill");
        if (explicitFill && explicitFill !== "none") {
          colorCss += `color:${explicitFill};`;
        }

        const rendered = renderInlineKatexHtml(inner, output);
        changed = true;
        return `<foreignObject x="${foX.toFixed(1)}" y="${foY.toFixed(1)}" width="${foW.toFixed(1)}" height="${foH.toFixed(1)}" data-svg-math="1"><div xmlns="http://www.w3.org/1999/xhtml" class="${cls ? `${cls} ` : ""}folio-svg-math" style="display:flex;align-items:baseline;justify-content:${jc};width:100%;height:100%;margin:0;padding:0;line-height:1.25;font-size:${fs}px;white-space:nowrap;${colorCss}">${rendered}</div></foreignObject>`;
      }
    );

    if (!changed) return fullSvg;
    const nextAttrs = /\bdata-svg-keep\b/.test(svgAttrs)
      ? svgAttrs
      : `${svgAttrs} data-svg-keep="1"`;
    return `<svg${nextAttrs}>${nextBody}</svg>`;
  });
}

function transformRawFigureMath(raw: string, output: KatexOutputMode): string {
  if (!raw.includes("$")) return raw;
  let next = raw.replace(
    /<figcaption\b([^>]*)>([\s\S]*?)<\/figcaption>/g,
    (_, attrs, inner) => `<figcaption${attrs}>${renderHtmlTextNodes(inner, output)}</figcaption>`
  );
  if (next.includes("<svg")) {
    next = transformSvgMath(next, output);
  }
  return next;
}

export interface RehypeFigureMathOptions {
  katexOutput?: KatexOutputMode;
}

export function rehypeFigureMath(options: RehypeFigureMathOptions = {}) {
  const output: KatexOutputMode = options.katexOutput ?? "mathml";
  return function transform(tree: HastNode) {
    function visit(node: HastNode, inFigcaption: boolean): void {
      if (node.type === "raw" && typeof node.value === "string") {
        if (node.value.includes("<figcaption") || node.value.includes("<svg")) {
          node.value = transformRawFigureMath(node.value, output);
        }
        return;
      }

      const nextInFigcaption =
        inFigcaption ||
        (node.type === "element" && node.tagName === "figcaption") ||
        (node.type === "mdxJsxFlowElement" && (node as { name?: string }).name === "figcaption");

      if (nextInFigcaption && Array.isArray(node.children)) {
        const replaced: HastNode[] = [];
        for (const child of node.children) {
          if (
            child.type === "text" &&
            typeof child.value === "string" &&
            child.value.includes("$")
          ) {
            const pairs = findInlineMathPairs(child.value);
            if (pairs.length > 0) {
              let cur = 0;
              for (const [start, end] of pairs) {
                if (start > cur) {
                  replaced.push({ type: "text", value: child.value.slice(cur, start) });
                }
                replaced.push({
                  type: "element",
                  tagName: "span",
                  properties: { className: ["language-math", "math-inline"] },
                  children: [{ type: "text", value: child.value.slice(start + 1, end) }],
                });
                cur = end + 1;
              }
              if (cur < child.value.length) {
                replaced.push({ type: "text", value: child.value.slice(cur) });
              }
              continue;
            }
          }
          visit(child, nextInFigcaption);
          replaced.push(child);
        }
        node.children = replaced;
        return;
      }

      if (Array.isArray(node.children)) {
        for (const child of node.children) visit(child, nextInFigcaption);
      }
    }

    visit(tree, false);
  };
}

export default rehypeFigureMath;
