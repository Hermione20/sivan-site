/**
 * Unified reference answers appendix builder for both screen reading (`end` mode)
 * and the standalone `/print/[...slug]` shell.
 *
 * Single source of truth for:
 * - Collecting `details[data-answer]` blocks and classifying Single / Multi / Judge / Essay items
 * - Computing A4-safe column pair caps from font size
 * - Rendering grouped multi-column objective tables and free-response lists
 * - Guaranteeing zero empty appendix output when a page has no answer blocks
 */

import { getFolioLabels } from "../i18n/index.js";
import { ANSWER_BLOCK_SELECTOR } from "./answers-detect.js";
import {
  PREFS_EVENT,
  readAnswers,
  readPrintAutoMcq,
  readPrintPairs,
  type PrefsChangeDetail,
} from "./reader-prefs.js";

const APPENDIX_ID = "folio-answers-appendix";
const CONTENT_SELECTOR = ".sl-markdown-content";
export const PAIRS_MAX = 5;
const A4_USABLE_PT = 516;
const PAIR_MIN_EM = 7;

export type AnswerItem = {
  num: string;
  label: string;
  answer: string;
  key: string;
  type: "single" | "multi" | "judge" | "essay";
};

export interface AppendixRenderOptions {
  autoMcq: boolean;
  pairs: number;
  classPrefix?: "folio" | "print";
  labels: {
    colQuestion: string;
    colAnswer: string;
    groupSingle: string;
    groupMulti: string;
    groupJudge: string;
    groupEssay: string;
  };
}

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Maximum side-by-side Q/A column pairs that fit cleanly on A4 at the given font size (in pt). */
export function maxTablePairsForFontPt(fontPt: number): number {
  const safePt = Number.isFinite(fontPt) && fontPt > 0 ? fontPt : 12;
  const maxCols = Math.floor(A4_USABLE_PT / (PAIR_MIN_EM * safePt));
  return Math.max(1, Math.min(PAIRS_MAX, maxCols));
}

function findQuestionLabel(details: HTMLElement, index: number): string {
  const cached = details.getAttribute("data-print-label");
  if (cached) return cached;
  let el = details.previousElementSibling;
  let hops = 0;
  while (el && hops < 8) {
    if (/^H[1-6]$/.test(el.tagName)) {
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (text) {
        details.setAttribute("data-print-label", text);
        return text;
      }
    }
    el = el.previousElementSibling;
    hops += 1;
  }
  const fallback = String(index);
  details.setAttribute("data-print-label", fallback);
  return fallback;
}

function extractQuestionNumber(label: string, index: number): string {
  const s = String(label || "").trim();
  const m =
    s.match(/(?:题目|第|Question)\s*([0-9]+(?:\s*[-–—]\s*[0-9]+)?)\s*题?/i) ||
    s.match(/^([0-9]+(?:\s*[-–—]\s*[0-9]+)?)\s*[.．、:：)]\s*/) ||
    s.match(/^([0-9]+)$/) ||
    s.match(/^[Qq]\s*([0-9]+)/);
  if (m) return m[1].replace(/\s+/g, "");
  return String(index);
}

function getAnswerText(details: HTMLElement): string {
  const parts: string[] = [];
  for (let n = details.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n as Element).tagName === "SUMMARY") continue;
    const t = (n.textContent || "").replace(/\s+/g, " ").trim();
    if (t) parts.push(t);
  }
  return parts.join(" ");
}

export function normalizeObjectiveKey(
  raw: string,
  isZh = false
): { key: string; kind: "judge" | "single" | "multi" | null } {
  let s = String(raw || "")
    .replace(/\u00a0/g, " ")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return { key: "", kind: null };
  s = s.replace(/^(?:(?:参考)?答案|Answer)\s*[:：]\s*/i, "");
  s = s.replace(/^[-•·]\s*/, "");

  const judge =
    s.match(/^(正确|错误|对|错|是|否|√|×|✔|✘|T|F|True|False)\b/i) ||
    s.match(/^(正确|错误|对|错)(?=[。．.!！\s]|$)/);
  if (judge) {
    const rawVal = judge[1];
    const jl = rawVal.toLowerCase();
    const truthy =
      jl === "t" ||
      jl === "true" ||
      rawVal === "√" ||
      rawVal === "✔" ||
      rawVal === "正确" ||
      rawVal === "对" ||
      rawVal === "是";
    return { key: isZh ? (truthy ? "正确" : "错误") : truthy ? "True" : "False", kind: "judge" };
  }

  const multiSep = s.match(/^([A-Ga-g])(?:\s*[,，、/|\s]\s*([A-Ga-g])){1,7}\b/);
  if (multiSep) {
    const letters = (s.match(/[A-Ga-g]/g) || []).slice(0, 8).map(x => x.toUpperCase());
    const uniq = Array.from(new Set(letters));
    const key = uniq.join("");
    return { key, kind: key.length > 1 ? "multi" : "single" };
  }

  const compact = s.match(/^([A-Ga-g]{2,8})\b/);
  if (compact) return { key: compact[1].toUpperCase(), kind: "multi" };

  const single = s.match(/^([A-Ga-g])(?:\s*[.．、:：)\]]\s*|\s+)[\s\S]*/);
  if (single) return { key: single[1].toUpperCase(), kind: "single" };
  const only = s.match(/^([A-Ga-g])\s*$/);
  if (only) return { key: only[1].toUpperCase(), kind: "single" };
  return { key: "", kind: null };
}

function typeFromLabel(label: string): "judge" | "multi" | "single" | null {
  const s = String(label || "");
  if (/判断|true\s*\/\s*false/i.test(s)) return "judge";
  if (/多选|多项选择|不定项|multiple\s+choice/i.test(s)) return "multi";
  if (/单选|单项选择|single\s+choice/i.test(s)) return "single";
  if (/选择/.test(s) && !/多选/.test(s)) return "single";
  return null;
}

function classifyItem(label: string, answer: string, isZh: boolean): AnswerItem["type"] {
  const fromLabel = typeFromLabel(label);
  const norm = normalizeObjectiveKey(answer, isZh);
  if (fromLabel === "judge" || norm.kind === "judge") {
    if (norm.kind === "judge") return "judge";
    const n2 = normalizeObjectiveKey((answer || "").split(/[。．.!！]/)[0], isZh);
    if (n2.kind === "judge") return "judge";
  }
  if (norm.kind === "single" || norm.kind === "multi") {
    if (fromLabel === "multi" || norm.key.length > 1) return "multi";
    if (fromLabel === "single" && norm.key.length === 1) return "single";
    return norm.key.length > 1 ? "multi" : "single";
  }
  return "essay";
}

/** Collects and classifies all `details[data-answer]` items inside `container`. */
export function collectAnswerItems(container: ParentNode, isZh: boolean): AnswerItem[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(ANSWER_BLOCK_SELECTOR));
  return nodes.map((details, i) => {
    const label = findQuestionLabel(details, i + 1);
    const answer = getAnswerText(details);
    const num = extractQuestionNumber(label, i + 1);
    const type = classifyItem(label, answer, isZh);
    const norm = normalizeObjectiveKey(answer, isZh);
    return { num, label, answer, key: norm.key || answer, type };
  });
}

function buildListHtml(items: AnswerItem[], prefix: "folio" | "print"): string {
  const itemCls = prefix === "print" ? "print-appendix-item" : "folio-appendix-item";
  const qCls = prefix === "print" ? "print-appendix-q" : "folio-appendix-q";
  const aCls = prefix === "print" ? "print-appendix-a" : "folio-appendix-a";
  return items
    .map(
      it =>
        `<p class="${itemCls}"><span class="${qCls}">${escapeHtml(it.label)}.</span> ` +
        `<span class="${aCls}">${escapeHtml(it.answer)}</span></p>`
    )
    .join("");
}

function buildTableHtml(
  items: AnswerItem[],
  pairs: number,
  colQ: string,
  colA: string,
  prefix: "folio" | "print"
): string {
  const n = items.length;
  if (!n) return "";
  const pairCount = Math.max(1, Math.min(PAIRS_MAX, Math.min(pairs, n)));
  const rows = Math.ceil(n / pairCount);
  const qPct = ((100 / (pairCount * 2)) * 0.62).toFixed(2);
  const aPct = ((100 / (pairCount * 2)) * 1.38).toFixed(2);

  const wrapCls = prefix === "print" ? "print-answers-table-wrap" : "folio-appendix-table-wrap";
  const tableCls = prefix === "print" ? "print-answers-table" : "folio-appendix-table";
  const qCls = prefix === "print" ? "print-at-q" : "folio-at-q";
  const aCls = prefix === "print" ? "print-at-a" : "folio-at-a";

  let colgroup = "<colgroup>";
  let thead = "<thead><tr>";
  for (let p = 0; p < pairCount; p += 1) {
    colgroup += `<col style="width:${qPct}%"><col style="width:${aPct}%">`;
    thead +=
      `<th class="${qCls}" scope="col">${escapeHtml(colQ)}</th>` +
      `<th class="${aCls}" scope="col">${escapeHtml(colA)}</th>`;
  }
  colgroup += "</colgroup>";
  thead += "</tr></thead>";
  let body = "<tbody>";
  for (let r = 0; r < rows; r += 1) {
    body += "<tr>";
    for (let c = 0; c < pairCount; c += 1) {
      const idx = r * pairCount + c;
      if (idx < n) {
        const it = items[idx];
        body +=
          `<td class="${qCls}">${escapeHtml(it.num)}</td>` +
          `<td class="${aCls}">${escapeHtml(it.key)}</td>`;
      } else {
        body += `<td class="${qCls} is-empty"></td><td class="${aCls} is-empty"></td>`;
      }
    }
    body += "</tr>";
  }
  body += "</tbody>";
  return `<div class="${wrapCls}"><table class="${tableCls}">${colgroup}${thead}${body}</table></div>`;
}

function sectionTable(
  title: string,
  items: AnswerItem[],
  pairs: number,
  colQ: string,
  colA: string,
  prefix: "folio" | "print"
): string {
  if (!items.length) return "";
  const secCls = prefix === "print" ? "print-table-section" : "folio-appendix-section";
  const titleCls =
    prefix === "print" ? "print-table-section-title" : "folio-appendix-section-title";
  return (
    `<section class="${secCls}"><h3 class="${titleCls}">${escapeHtml(title)}</h3>` +
    buildTableHtml(items, pairs, colQ, colA, prefix) +
    "</section>"
  );
}

/**
 * Renders the inner appendix HTML from collected `AnswerItem[]`.
 * Returns `""` when `items.length === 0`.
 */
export function renderAppendixHtml(items: AnswerItem[], options: AppendixRenderOptions): string {
  if (items.length === 0) return "";
  const prefix = options.classPrefix ?? "folio";
  const { labels } = options;

  if (!options.autoMcq) {
    return buildListHtml(items, prefix);
  }

  const single = items.filter(it => it.type === "single");
  const multi = items.filter(it => it.type === "multi");
  const judge = items.filter(it => it.type === "judge");
  const essays = items.filter(it => it.type === "essay");

  let html = "";
  html += sectionTable(
    labels.groupSingle,
    single,
    options.pairs,
    labels.colQuestion,
    labels.colAnswer,
    prefix
  );
  html += sectionTable(
    labels.groupMulti,
    multi,
    options.pairs,
    labels.colQuestion,
    labels.colAnswer,
    prefix
  );
  html += sectionTable(
    labels.groupJudge,
    judge,
    options.pairs,
    labels.colQuestion,
    labels.colAnswer,
    prefix
  );
  if (essays.length) {
    const essayCls = prefix === "print" ? "print-appendix-essay" : "folio-appendix-essay";
    const titleCls =
      prefix === "print" ? "print-table-section-title" : "folio-appendix-section-title";
    html +=
      `<div class="${essayCls}"><h3 class="${titleCls}">${escapeHtml(labels.groupEssay)}</h3>` +
      buildListHtml(essays, prefix) +
      "</div>";
  }
  return html;
}

export function syncAnswersAppendix(): void {
  const content = document.querySelector<HTMLElement>(CONTENT_SELECTOR);
  if (!content) return;

  const isEnd = readAnswers() === "end";
  const inlineHidden = document.documentElement.classList.contains("answers-hidden");
  const existing = document.getElementById(APPENDIX_ID);

  if (!isEnd || !inlineHidden) {
    existing?.remove();
    return;
  }

  const lang = document.documentElement.lang || "en";
  const isZh = lang.toLowerCase().startsWith("zh");
  const labels = getFolioLabels(lang);

  const items = collectAnswerItems(content, isZh);
  const autoMcq = readPrintAutoMcq();
  const pairs = readPrintPairs();
  if (!items.length) {
    existing?.remove();
    return;
  }

  const sig = `${lang}:${items.length}:${autoMcq ? 1 : 0}:${pairs}`;
  let host = existing as HTMLElement | null;
  if (!host) {
    host = document.createElement("section");
    host.id = APPENDIX_ID;
    host.className = "folio-answers-appendix not-content";
    host.setAttribute("aria-label", labels["folio.answers.appendixTitle"]);
    content.appendChild(host);
  }
  if (host.getAttribute("data-sig") === sig) return;

  const html = renderAppendixHtml(items, {
    autoMcq,
    pairs,
    classPrefix: "folio",
    labels: {
      colQuestion: labels["folio.answers.colQuestion"],
      colAnswer: labels["folio.answers.colAnswer"],
      groupSingle: labels["folio.answers.groupSingle"],
      groupMulti: labels["folio.answers.groupMulti"],
      groupJudge: labels["folio.answers.groupJudge"],
      groupEssay: labels["folio.answers.groupEssay"],
    },
  });

  host.setAttribute("data-sig", sig);
  host.innerHTML =
    `<h2 class="folio-appendix-title">${escapeHtml(labels["folio.answers.appendixTitle"])}</h2>` +
    `<div class="folio-appendix-body">${html}</div>`;
}

let started = false;
export function initAnswersAppendix(): void {
  if (started) return;
  started = true;

  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      syncAnswersAppendix();
    });
  };

  const mo = new MutationObserver(schedule);
  const observeRoot = () => {
    mo.disconnect();
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  };
  observeRoot();

  document.addEventListener("astro:page-load", () => {
    observeRoot();
    schedule();
  });
  document.addEventListener("folio:content-unlocked", schedule);
  document.addEventListener(PREFS_EVENT, e => {
    const detail = (e as CustomEvent<PrefsChangeDetail>).detail;
    if (
      !detail ||
      detail.kind === "answers" ||
      detail.kind === "printAutoMcq" ||
      detail.kind === "printPairs" ||
      detail.kind === "reset"
    ) {
      schedule();
    }
  });

  schedule();
}
