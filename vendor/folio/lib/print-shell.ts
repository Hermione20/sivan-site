/**
 * Modular client runtime for the standalone `/print/[...slug]` shell.
 *
 * Replaces the legacy inline ES5 print script by consuming the exact same
 * answer detection (`lib/answers-detect.ts`), appendix builder
 * (`lib/answers-appendix.ts`), reader preference keys (`lib/reader-prefs.ts`),
 * and on-demand WebFont verifier (`lib/font-loader.ts`) used on normal pages.
 */

import {
  collectAnswerItems,
  maxTablePairsForFontPt,
  PAIRS_MAX,
  renderAppendixHtml,
  type AnswerItem,
} from "./answers-appendix.js";
import {
  ANSWER_BLOCK_SELECTOR,
  documentHasAnswerBlocks,
  printAnswerModeFromPref,
  type PrintAnswerMode,
} from "./answers-detect.js";
import { ensureActiveFontsLoaded } from "./font-loader.js";
import type { FontRuntimeManifest } from "./fonts.js";
import {
  ANSWERS_DEFAULT_KEY,
  DEFAULT_FONT_IDX,
  DEFAULT_GAP_IDX,
  DEFAULT_PRINT_PAIRS,
  FONT_IDX_KEY,
  FONT_PRESETS,
  GAP_IDX_KEY,
  GAP_PRESETS,
  PRINT_AUTO_MCQ_KEY,
  PRINT_IMG_SIZE_KEY,
  PRINT_TABLE_PAIRS_KEY,
} from "./reader-prefs.js";

type PrintImgSize = "compact" | "auto" | "full";

interface BodyLockState {
  position: string;
  top: string;
  width: string;
  overflow: string;
  htmlOverflow: string;
}

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePref(key: string, val: string | number): void {
  try {
    localStorage.setItem(key, String(val));
  } catch {
    // Ignore storage errors in private contexts.
  }
}

function readStoredIdx(key: string, fallback: number): number {
  const raw = readPref(key);
  if (raw === null) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isNaN(n) ? fallback : n;
}

export function initPrintShell(): void {
  const rootEl = document.getElementById("print-root");
  if (!rootEl || rootEl.dataset.printShellInit === "1") return;
  const root: HTMLElement = rootEl;
  root.dataset.printShellInit = "1";

  // Sync and verify any active on-demand CJK/Latin WebFonts.
  const syncPrintFonts = () => {
    const raw = root.dataset.fontManifest;
    if (!raw) return;
    try {
      const manifest = JSON.parse(raw) as FontRuntimeManifest;
      ensureActiveFontsLoaded(manifest);
    } catch {
      // Ignore malformed manifest.
    }
  };
  syncPrintFonts();
  window.addEventListener("storage", e => {
    if (e.key === null || e.key === "folio-font-cjk" || e.key === "folio-font-latin") {
      syncPrintFonts();
    }
  });

  const article = document.getElementById("article");
  if (!article) return;

  // Strip interactive collapse helper bars from printed copy.
  for (const node of article.querySelectorAll("[data-collapse-controls]")) {
    node.remove();
  }

  const params = new URLSearchParams(window.location.search);
  const isZh = root.dataset.lang === "zh";

  // Authoritative DOM check: disable answer controls & appendix whenever the page
  // contains zero rendered `<details data-answer>` blocks.
  const domHasAnswers = documentHasAnswerBlocks(article);
  const answersEnabled = root.dataset.answersEnabled === "1" && domHasAnswers;

  const answersSection = document.getElementById("print-answers-section");
  const appendix = document.getElementById("print-answers-appendix");
  const appendixList = document.getElementById("print-answers-list");

  if (!answersEnabled) {
    if (answersSection) answersSection.hidden = true;
    if (appendix) appendix.remove();
  }

  const tabs = document.getElementById("print-answer-tabs");
  const indicator = document.getElementById("print-tab-indicator");
  const endFormat = document.getElementById("print-end-format");
  const pairsWrap = document.getElementById("print-table-pairs-wrap");
  const pairsRange = document.getElementById("print-table-pairs-range") as HTMLInputElement | null;
  const pairsValueEl = document.getElementById("print-table-pairs-value");
  const pairsHintEl = document.getElementById("print-pairs-hint");
  const autoBox = document.getElementById("print-auto-mcq") as HTMLInputElement | null;
  const fontRange = document.getElementById("print-font-range") as HTMLInputElement | null;
  const fontValueEl = document.getElementById("print-font-value");
  const gapRange = document.getElementById("print-gap-range") as HTMLInputElement | null;
  const gapValueEl = document.getElementById("print-gap-value");
  const colGroup = document.getElementById("print-columns");
  const imgSizeGroup = document.getElementById("print-img-size");
  const drawer = document.getElementById("print-settings-drawer");
  const openBtn = document.getElementById("print-settings-open");
  const printBtn = document.getElementById("print-now") as HTMLButtonElement | null;

  const fontPresets = (root.dataset.fontPresets || "").split(",").filter(Boolean);
  const gapPresets = (root.dataset.gapPresets || "").split(",").filter(Boolean);
  const activeFonts = fontPresets.length ? fontPresets : [...FONT_PRESETS];
  const activeGaps = gapPresets.length ? gapPresets : [...GAP_PRESETS];

  const basePairsHint = root.dataset.labelPairsHint || "";
  const appendixLabels = {
    colQuestion: root.dataset.labelColQ || "Q",
    colAnswer: root.dataset.labelColA || "Answer",
    groupSingle: root.dataset.labelTableSingle || "Single Choice",
    groupMulti: root.dataset.labelTableMulti || "Multiple Choice",
    groupJudge: root.dataset.labelTableJudge || "True / False",
    groupEssay: root.dataset.labelEssay || "Free Response",
  };

  let lastMode: PrintAnswerMode | null = null;
  let autoMcq = false;
  let tablePairs = DEFAULT_PRINT_PAIRS;
  let imgSize: PrintImgSize = "auto";
  let currentFontPt = 12;
  let cachedItems: AnswerItem[] | null = null;
  let urlTimer = 0;
  let drawerScrollY = 0;
  let bodyLock: BodyLockState | null = null;
  let isPrinting = false;

  const mqDesktop = window.matchMedia("(min-width: 1024px)");
  const isDesktop = () => mqDesktop.matches;

  function moveIndicator(btn: Element | null): void {
    if (!indicator || !tabs || !(btn instanceof HTMLElement)) return;
    if (drawer && drawer.getAttribute("data-open") !== "true") return;
    const listRect = tabs.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    if (!btnRect.height || !listRect.height) return;
    indicator.style.top = `${btnRect.top - listRect.top}px`;
    indicator.style.height = `${btnRect.height}px`;
  }

  function getMode(): PrintAnswerMode {
    if (!answersEnabled) return "open";
    const active = document.querySelector<HTMLElement>(
      '#print-answer-tabs .print-vtab-btn[data-active="true"]'
    );
    const attr = active?.dataset.answers;
    if (attr === "open" || attr === "closed" || attr === "end") return attr;
    const fromParam = params.get("answers");
    if (fromParam === "open" || fromParam === "closed" || fromParam === "end") return fromParam;
    return printAnswerModeFromPref(readPref(ANSWERS_DEFAULT_KEY));
  }

  function setActiveTab(mode: PrintAnswerMode): void {
    if (!tabs) return;
    let target: HTMLElement | null = null;
    for (const btn of tabs.querySelectorAll<HTMLElement>(".print-vtab-btn")) {
      const on = btn.dataset.answers === mode;
      btn.setAttribute("data-active", on ? "true" : "false");
      btn.setAttribute("aria-selected", on ? "true" : "false");
      if (on) target = btn;
    }
    if (target) requestAnimationFrame(() => moveIndicator(target));
  }

  function syncEndControlsVisibility(mode: PrintAnswerMode): void {
    const showEnd = answersEnabled && mode === "end";
    if (endFormat) {
      endFormat.hidden = !showEnd;
    }
    // `tablePairs` is only meaningful when both `mode === "end"` and `autoMcq === true`.
    const showPairs = showEnd && autoMcq;
    if (pairsWrap) {
      pairsWrap.hidden = !showPairs;
    }
  }

  function collectItems(): AnswerItem[] {
    if (!answersEnabled || !article) return [];
    if (!cachedItems) {
      cachedItems = collectAnswerItems(article, isZh);
    }
    return cachedItems;
  }

  function hideAppendix(): void {
    if (appendix) appendix.hidden = true;
    appendixList?.removeAttribute("data-format");
    article?.removeAttribute("data-print-answers");
  }

  function showAppendix(): void {
    if (!answersEnabled || !appendix || !appendixList || !article) {
      hideAppendix();
      return;
    }
    const items = collectItems();
    if (items.length === 0) {
      // Never emit a blank trailing "Reference Answers" page.
      hideAppendix();
      return;
    }
    const cap = maxTablePairsForFontPt(currentFontPt);
    const effectivePairs = Math.min(tablePairs, cap);
    const usesTable = autoMcq && items.some(it => it.type !== "essay");
    appendixList.setAttribute("data-format", usesTable ? "table" : "list");
    appendixList.innerHTML = renderAppendixHtml(items, {
      autoMcq,
      pairs: effectivePairs,
      classPrefix: "print",
      labels: appendixLabels,
    });
    article.setAttribute("data-print-answers", "end");
    appendix.hidden = false;
  }

  function setDetailsOpen(open: boolean): void {
    if (!article) return;
    for (const details of article.querySelectorAll<HTMLDetailsElement>(ANSWER_BLOCK_SELECTOR)) {
      details.open = open;
    }
  }

  function prepareAnswers(mode: PrintAnswerMode): void {
    if (!answersEnabled) {
      hideAppendix();
      return;
    }
    syncEndControlsVisibility(mode);
    if (mode === "end") {
      showAppendix();
      lastMode = mode;
      return;
    }
    hideAppendix();
    if (mode === "closed") {
      article?.setAttribute("data-print-answers", "closed");
      setDetailsOpen(false);
    } else {
      article?.removeAttribute("data-print-answers");
      setDetailsOpen(true);
    }
    lastMode = mode;
  }

  function setTablePairs(raw: number): void {
    const cap = maxTablePairsForFontPt(currentFontPt);
    const clamped = Math.max(
      1,
      Math.min(PAIRS_MAX, Number.isFinite(raw) ? Math.round(raw) : DEFAULT_PRINT_PAIRS)
    );
    tablePairs = clamped;
    const effective = Math.min(clamped, cap);

    if (pairsRange) {
      pairsRange.value = String(effective);
      pairsRange.max = String(cap);
      const valText = isZh
        ? `${effective} 组，共 ${effective * 2} 列`
        : `${effective} pairs (${effective * 2} columns)`;
      pairsRange.setAttribute("aria-valuetext", valText);
    }
    if (pairsValueEl) {
      pairsValueEl.textContent = String(effective);
    }
    if (pairsHintEl) {
      const capSuffix =
        cap < PAIRS_MAX
          ? isZh
            ? `；当前字号最多 ${cap} 组（A4 纸宽自适应）`
            : `; up to ${cap} pairs at this font size on A4`
          : "";
      pairsHintEl.textContent = `${basePairsHint}${capSuffix}`;
    }
    for (const tick of document.querySelectorAll<HTMLButtonElement>("[data-pairs-tick]")) {
      const v = Number(tick.dataset.pairsTick || "0");
      const disabled = v > cap;
      tick.disabled = disabled;
      tick.setAttribute("data-disabled", disabled ? "true" : "false");
    }
  }

  function setAutoMcq(enabled: boolean): void {
    autoMcq = enabled;
    if (autoBox) autoBox.checked = enabled;
    syncEndControlsVisibility(getMode());
  }

  function applyFont(idx: number): void {
    const i = Math.max(0, Math.min(activeFonts.length - 1, Math.round(idx)));
    const val = activeFonts[i] || "12pt";
    const pt = Number.parseFloat(val);
    currentFontPt = Number.isFinite(pt) && pt > 0 ? pt : 12;
    root.style.setProperty("--print-font-size", val);
    if (fontValueEl) fontValueEl.textContent = val;
    if (fontRange) {
      fontRange.value = String(i);
      fontRange.setAttribute("aria-valuetext", val);
    }
    if (answersEnabled) setTablePairs(tablePairs);
  }

  function applyGap(idx: number): void {
    const i = Math.max(0, Math.min(activeGaps.length - 1, Math.round(idx)));
    const val = activeGaps[i] || "1.3em";
    root.style.setProperty("--print-block-gap", val);
    if (gapValueEl) gapValueEl.textContent = val;
    if (gapRange) {
      gapRange.value = String(i);
      gapRange.setAttribute("aria-valuetext", val);
    }
  }

  function applyColumns(n: number): void {
    const cols = n === 2 || n === 3 ? n : 1;
    root.style.setProperty("--print-columns", String(cols));
    root.setAttribute("data-print-columns", String(cols));
    for (const btn of document.querySelectorAll<HTMLElement>("#print-columns .print-col-btn")) {
      const on = Number(btn.dataset.cols) === cols;
      btn.setAttribute("data-active", on ? "true" : "false");
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  function applyImgSize(size: string): void {
    const s: PrintImgSize = size === "compact" || size === "full" ? size : "auto";
    imgSize = s;
    root.setAttribute("data-print-img-size", s);
    root.style.setProperty("--print-img-scale", s === "compact" ? "0.82" : "1");
    for (const btn of document.querySelectorAll<HTMLElement>("#print-img-size .print-col-btn")) {
      const on = btn.dataset.imgSize === s;
      btn.setAttribute("data-active", on ? "true" : "false");
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  function classifyPrintImage(img: Element | null): void {
    if (!(img instanceof HTMLImageElement) || !article) return;
    if (img.closest(".folio-bili-card-cover, .folio-github-card, .not-content, td, th")) return;
    const container = img.closest("p, li, blockquote, dd");
    if (container && article.contains(container)) {
      const hasText = (container.textContent || "").replace(/\s+/g, "").length > 0;
      const imgCount = container.querySelectorAll("img").length;
      if (hasText || imgCount > 1) {
        img.setAttribute("data-print-img-kind", "inline");
        return;
      }
      if (container.tagName === "P") {
        container.setAttribute("data-print-img-block", "1");
      }
    }
    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const r = w / h;
    let kind: string;
    if (w <= 260 || h <= 160) kind = "small";
    else if (r >= 1.35) kind = "wide";
    else if (r >= 0.95) kind = "square";
    else if (r >= 0.6) kind = "portrait";
    else kind = "tall";
    img.setAttribute("data-print-img-kind", kind);
  }

  function refreshPrintLayoutHints(): void {
    if (!article) return;
    for (const img of article.querySelectorAll("img")) {
      classifyPrintImage(img);
    }
    for (const p of article.querySelectorAll<HTMLElement>("p:not([data-print-img-block])")) {
      const next = p.nextElementSibling;
      if (
        next &&
        next.matches(
          '[data-print-img-block="1"], figure, .folio-figure, .folio-mermaid, .folio-table-wrap, table'
        )
      ) {
        const txt = (p.textContent || "").replace(/\s+/g, " ").trim();
        if (txt.length > 0 && txt.length <= 85 && /[:：]$/.test(txt)) {
          p.setAttribute("data-print-leadin", "1");
        }
      }
    }
  }

  function promotePrintImages(): HTMLImageElement[] {
    if (!article) return [];
    const imgs = Array.from(article.querySelectorAll<HTMLImageElement>("img"));
    for (const img of imgs) {
      if (!img.dataset.printHooked) {
        img.dataset.printHooked = "1";
        img.addEventListener("load", () => classifyPrintImage(img));
      }
      classifyPrintImage(img);
      if (img.getAttribute("loading") === "lazy" || img.loading === "lazy") {
        img.loading = "eager";
        img.setAttribute("loading", "eager");
      }
      if (img.getAttribute("decoding") === "async" || img.decoding === "async") {
        img.decoding = "sync";
        img.setAttribute("decoding", "sync");
      }
      // Force image fetch evaluation if initially lazy and never loaded before print.
      if (!img.complete && img.currentSrc === "") {
        const srcset = img.getAttribute("srcset");
        if (srcset) img.setAttribute("srcset", srcset);
        const src = img.getAttribute("src");
        if (src) img.setAttribute("src", src);
      }
    }
    refreshPrintLayoutHints();
    return imgs;
  }

  function waitForPrintImages(timeoutMs = 8000): Promise<void> {
    const imgs = promotePrintImages();
    const pending: Promise<void>[] = [];
    for (const img of imgs) {
      if (!img.getAttribute("src") && !img.getAttribute("srcset")) continue;
      if (img.complete) {
        if (img.naturalWidth > 0 && typeof img.decode === "function") {
          pending.push(img.decode().catch(() => undefined));
        }
        continue;
      }
      pending.push(
        new Promise<void>(resolve => {
          const done = () => {
            img.removeEventListener("load", onLoad);
            img.removeEventListener("error", done);
            resolve();
          };
          const onLoad = () => {
            if (typeof img.decode === "function") {
              img
                .decode()
                .catch(() => undefined)
                .then(done);
            } else {
              done();
            }
          };
          img.addEventListener("load", onLoad, { once: true });
          img.addEventListener("error", done, { once: true });
        })
      );
    }
    if (pending.length === 0) {
      refreshPrintLayoutHints();
      return Promise.resolve();
    }
    return Promise.race([
      Promise.all(pending).then(() => undefined),
      new Promise<void>(resolve => window.setTimeout(resolve, timeoutMs)),
    ]).then(() => {
      refreshPrintLayoutHints();
    });
  }

  // Promote lazy images immediately on page entry and right before native Ctrl+P.
  promotePrintImages();
  window.addEventListener("beforeprint", () => {
    promotePrintImages();
    refreshPrintLayoutHints();
  });

  function lockBody(): void {
    if (bodyLock) return;
    drawerScrollY = window.scrollY || document.documentElement.scrollTop || 0;
    bodyLock = {
      position: document.body.style.position,
      top: document.body.style.top,
      width: document.body.style.width,
      overflow: document.body.style.overflow,
      htmlOverflow: document.documentElement.style.overflow,
    };
    document.body.style.position = "fixed";
    document.body.style.top = `-${drawerScrollY}px`;
    document.body.style.width = "100%";
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
  }

  function unlockBody(): void {
    if (!bodyLock) return;
    document.body.style.position = bodyLock.position || "";
    document.body.style.top = bodyLock.top || "";
    document.body.style.width = bodyLock.width || "";
    document.body.style.overflow = bodyLock.overflow || "";
    document.documentElement.style.overflow = bodyLock.htmlOverflow || "";
    window.scrollTo(0, drawerScrollY || 0);
    bodyLock = null;
  }

  function setShellPanel(open: boolean): void {
    const shell = document.querySelector(".print-layout-shell");
    if (shell) shell.setAttribute("data-panel", open ? "open" : "closed");
  }

  function openDrawer(): void {
    if (!drawer) return;
    drawer.setAttribute("data-open", "true");
    if (openBtn) openBtn.setAttribute("aria-expanded", "true");
    setShellPanel(true);
    if (isDesktop()) {
      drawer.style.display = "";
      drawer.style.visibility = "";
      drawer.style.pointerEvents = "";
      unlockBody();
    } else {
      lockBody();
    }
    requestAnimationFrame(() => {
      const active = document.querySelector(
        '#print-answer-tabs .print-vtab-btn[data-active="true"]'
      );
      moveIndicator(active);
    });
  }

  function closeDrawer(): void {
    if (!drawer) return;
    drawer.setAttribute("data-open", "false");
    if (openBtn) openBtn.setAttribute("aria-expanded", "false");
    setShellPanel(false);
    if (isDesktop()) {
      unlockBody();
      return;
    }
    window.setTimeout(() => {
      if (drawer.getAttribute("data-open") === "false") unlockBody();
    }, 200);
  }

  function onBreakpointChange(): void {
    if (!drawer) return;
    const open = drawer.getAttribute("data-open") === "true";
    setShellPanel(open);
    if (isDesktop()) unlockBody();
    else if (open) lockBody();
    const active = document.querySelector('#print-answer-tabs .print-vtab-btn[data-active="true"]');
    requestAnimationFrame(() => moveIndicator(active));
  }

  function syncUrl(mode: PrintAnswerMode): void {
    if (urlTimer) window.clearTimeout(urlTimer);
    urlTimer = window.setTimeout(() => {
      try {
        const url = new URL(window.location.href);
        if (answersEnabled) url.searchParams.set("answers", mode);
        else url.searchParams.delete("answers");
        if (fontRange) url.searchParams.set("fs", String(fontRange.value));
        if (gapRange) url.searchParams.set("gap", String(gapRange.value));
        url.searchParams.set(
          "cols",
          String(root.style.getPropertyValue("--print-columns").trim() || "1")
        );
        url.searchParams.set("img", imgSize);
        if (answersEnabled) {
          url.searchParams.set("apairs", String(tablePairs));
          url.searchParams.set("amcq", autoMcq ? "1" : "0");
        }
        if (url.searchParams.get("autoprint") !== "1") {
          url.searchParams.set("noprint", "1");
        }
        window.history.replaceState({}, "", url);
      } catch {
        // Ignore history restrictions.
      }
    }, 120);
  }

  function triggerPrint(): void {
    if (isPrinting) return;
    isPrinting = true;
    const mode = getMode();
    prepareAnswers(mode);
    syncUrl(mode);
    closeDrawer();

    const prevLabel = printBtn?.textContent ?? "";
    const preparingLabel = root.dataset.labelPreparing || prevLabel;
    if (printBtn) {
      printBtn.disabled = true;
      if (preparingLabel) printBtn.textContent = preparingLabel;
    }

    const fontsWait = document.fonts?.ready
      ? Promise.race([
          document.fonts.ready.then(() => undefined),
          new Promise<void>(resolve => window.setTimeout(resolve, 2500)),
        ])
      : Promise.resolve();

    const finish = () => {
      if (printBtn) {
        printBtn.disabled = false;
        if (prevLabel) printBtn.textContent = prevLabel;
      }
      isPrinting = false;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => window.print());
      });
    };

    Promise.all([waitForPrintImages(8000), fontsWait]).then(finish, finish);
  }

  // Hydrate initial typography & layout settings from query params / localStorage.
  const fs = params.has("fs")
    ? Number.parseInt(params.get("fs") || String(DEFAULT_FONT_IDX), 10)
    : readStoredIdx(FONT_IDX_KEY, DEFAULT_FONT_IDX);
  const gap = params.has("gap")
    ? Number.parseInt(params.get("gap") || String(DEFAULT_GAP_IDX), 10)
    : readStoredIdx(GAP_IDX_KEY, DEFAULT_GAP_IDX);
  const cols = Number.parseInt(params.get("cols") || "1", 10);
  const imgParam = params.get("img");
  applyFont(Number.isNaN(fs) ? DEFAULT_FONT_IDX : fs);
  applyGap(Number.isNaN(gap) ? DEFAULT_GAP_IDX : gap);
  applyColumns(Number.isNaN(cols) ? 1 : cols);
  applyImgSize(imgParam ?? readPref(PRINT_IMG_SIZE_KEY) ?? "auto");

  if (answersEnabled) {
    const apairsRaw =
      params.get("apairs") ?? readPref(PRINT_TABLE_PAIRS_KEY) ?? String(DEFAULT_PRINT_PAIRS);
    const apairs = Number.parseInt(apairsRaw, 10);
    setTablePairs(Number.isNaN(apairs) ? DEFAULT_PRINT_PAIRS : apairs);

    const amcqParam = params.get("amcq");
    const afmtParam = params.get("afmt");
    const enableTable =
      amcqParam === "1" ||
      (amcqParam === null && (afmtParam === "table" || readPref(PRINT_AUTO_MCQ_KEY) === "1"));
    setAutoMcq(enableTable);

    const paramMode = params.get("answers");
    const initial: PrintAnswerMode =
      paramMode === "open" || paramMode === "closed" || paramMode === "end"
        ? paramMode
        : printAnswerModeFromPref(readPref(ANSWERS_DEFAULT_KEY));
    setActiveTab(initial);
    syncEndControlsVisibility(initial);
    prepareAnswers(initial);
  }

  openDrawer();
  onBreakpointChange();

  mqDesktop.addEventListener("change", onBreakpointChange);
  window.addEventListener("resize", () => {
    const active = document.querySelector('#print-answer-tabs .print-vtab-btn[data-active="true"]');
    moveIndicator(active);
  });

  openBtn?.addEventListener("click", e => {
    e.preventDefault();
    if (drawer?.getAttribute("data-open") === "true") closeDrawer();
    else openDrawer();
  });

  drawer?.addEventListener("click", e => {
    const target = e.target;
    if (target instanceof Element && target.closest("[data-print-close]")) {
      e.preventDefault();
      closeDrawer();
    }
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") closeDrawer();
  });

  if (tabs && answersEnabled) {
    tabs.addEventListener("click", e => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const btn = target.closest<HTMLElement>(".print-vtab-btn");
      if (!btn || !tabs.contains(btn)) return;
      const raw = btn.dataset.answers;
      const mode: PrintAnswerMode = raw === "closed" || raw === "end" ? raw : "open";
      if (mode === lastMode) {
        setActiveTab(mode);
        return;
      }
      setActiveTab(mode);
      prepareAnswers(mode);
      syncUrl(mode);
    });
  }

  const updateFontFromIdx = (nextFs: number) => {
    applyFont(nextFs);
    writePref(FONT_IDX_KEY, nextFs);
    if (answersEnabled && getMode() === "end") showAppendix();
    syncUrl(getMode());
  };

  fontRange?.addEventListener("input", () => {
    updateFontFromIdx(Number.parseInt(fontRange.value, 10));
  });
  for (const tick of document.querySelectorAll<HTMLButtonElement>("[data-font-tick]")) {
    tick.addEventListener("click", () => {
      const idx = Number.parseInt(tick.dataset.fontTick || "", 10);
      if (!Number.isNaN(idx)) updateFontFromIdx(idx);
    });
  }

  const updateGapFromIdx = (nextGap: number) => {
    applyGap(nextGap);
    writePref(GAP_IDX_KEY, nextGap);
    syncUrl(getMode());
  };

  gapRange?.addEventListener("input", () => {
    updateGapFromIdx(Number.parseInt(gapRange.value, 10));
  });
  for (const tick of document.querySelectorAll<HTMLButtonElement>("[data-gap-tick]")) {
    tick.addEventListener("click", () => {
      const idx = Number.parseInt(tick.dataset.gapTick || "", 10);
      if (!Number.isNaN(idx)) updateGapFromIdx(idx);
    });
  }

  colGroup?.addEventListener("click", e => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest<HTMLElement>(".print-col-btn");
    if (!btn) return;
    applyColumns(Number.parseInt(btn.dataset.cols || "1", 10));
    syncUrl(getMode());
  });

  imgSizeGroup?.addEventListener("click", e => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest<HTMLElement>(".print-col-btn");
    if (!btn) return;
    applyImgSize(btn.dataset.imgSize || "auto");
    writePref(PRINT_IMG_SIZE_KEY, imgSize);
    syncUrl(getMode());
  });

  if (answersEnabled) {
    const updatePairs = (val: number) => {
      setTablePairs(val);
      writePref(PRINT_TABLE_PAIRS_KEY, tablePairs);
      if (getMode() === "end") {
        showAppendix();
        syncUrl("end");
      }
    };

    pairsRange?.addEventListener("input", () => {
      updatePairs(Number.parseInt(pairsRange.value, 10));
    });
    for (const tick of document.querySelectorAll<HTMLButtonElement>("[data-pairs-tick]")) {
      tick.addEventListener("click", () => {
        if (tick.disabled) return;
        const val = Number.parseInt(tick.dataset.pairsTick || "", 10);
        if (!Number.isNaN(val)) updatePairs(val);
      });
    }

    autoBox?.addEventListener("change", () => {
      setAutoMcq(Boolean(autoBox.checked));
      writePref(PRINT_AUTO_MCQ_KEY, autoMcq ? "1" : "0");
      if (getMode() === "end") {
        showAppendix();
        syncUrl("end");
      }
    });
  }

  printBtn?.addEventListener("click", e => {
    e.preventDefault();
    triggerPrint();
  });

  if (params.get("autoprint") === "1") {
    if (document.readyState === "complete") {
      window.setTimeout(triggerPrint, 50);
    } else {
      window.addEventListener("load", () => window.setTimeout(triggerPrint, 50), { once: true });
    }
  }
}
