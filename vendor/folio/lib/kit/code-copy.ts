/**
 * Unified Split-Button code copy runtime for Starlight Folio.
 *
 * Supports two user-selectable clipboard modes (persisted in `localStorage["folio-code-copy"]`):
 * - `"styled"` (default): writes BOTH `text/plain` (clean source for editors/terminals) AND
 *   high-contrast paper-light `text/html` (for Word / WPS / RTF) derived from the active
 *   Shiki code theme's light palette — legible on white paper even when copied from dark mode.
 * - `"plain"`: writes strictly `text/plain` only (so even rich-text editors receive unstyled text).
 *
 * Covers all 4 Folio code surfaces without duplicating popover DOM per block:
 * 1. Expressive Code fenced blocks (`.expressive-code .copy`)
 * 2. Kit `<CodeBlock>` (`[data-folio-code]`)
 * 3. Markdown `remark-code-tabs` (`[data-folio-code]`)
 * 4. `<RichTable><Cell code>` (`[data-folio-cell-copy]`)
 */

import { iconHref } from "../../assets/icons/index.js";
import {
  CODE_COPY_MODE_KEY,
  CODE_THEME_KEY,
  DEFAULT_CODE_COPY_MODE,
  FC_VAR_TO_PALETTE_KEY,
  getCodeThemeMeta,
  type FolioCodeCopyMode,
  type SemanticCodePalette,
} from "../code-themes.js";
import {
  clearPopoverPlaced,
  markPopoverPlaced,
  markPopoverScrolling,
  notifyPopoverOpen,
  registerPopover,
} from "../popover-manager.js";

const MONO_STACK = "'Maple Mono', Consolas, Menlo, Monaco, 'Courier New', monospace";

const copyTimers = new WeakMap<HTMLElement, number>();
let copyBound = false;
let sharedMenu: HTMLUListElement | null = null;
let activeCaret: HTMLButtonElement | null = null;
let activeTarget: { plainText: string; sourceEl: HTMLElement | null; mainBtn: HTMLElement } | null =
  null;
let unregisterSharedPopover: (() => void) | null = null;

export function readCodeCopyMode(): FolioCodeCopyMode {
  try {
    const val = localStorage.getItem(CODE_COPY_MODE_KEY);
    return val === "plain" || val === "styled" ? val : DEFAULT_CODE_COPY_MODE;
  } catch {
    return DEFAULT_CODE_COPY_MODE;
  }
}

export function setCodeCopyMode(mode: FolioCodeCopyMode): void {
  try {
    localStorage.setItem(CODE_COPY_MODE_KEY, mode);
  } catch {
    // Ignore storage errors in private contexts
  }
  syncSharedMenuState();
}

function getActiveLightPalette(): SemanticCodePalette {
  const attrTheme =
    typeof document !== "undefined"
      ? document.documentElement.getAttribute("data-folio-code-theme")
      : null;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(CODE_THEME_KEY);
  } catch {
    stored = null;
  }
  return getCodeThemeMeta(attrTheme || stored).light;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveColorToken(raw: string, palette: SemanticCodePalette): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const varMatch = trimmed.match(/^var\((--fc-[a-z-]+)(?:,\s*([^)]+))?\)$/i);
  if (varMatch) {
    const key = FC_VAR_TO_PALETTE_KEY[`var(${varMatch[1]})`];
    if (key) return palette[key];
    return varMatch[2]?.trim() || "";
  }
  return trimmed;
}

function resolveLightSpanStyle(el: HTMLElement, palette: SemanticCodePalette): string {
  const styles: string[] = [];

  // Check Expressive Code single/dual theme custom properties (--0, --1) + Shiki (--shiki-light) + inline color
  const ec0 = el.style.getPropertyValue("--0").trim();
  const ec1 = el.style.getPropertyValue("--1").trim();
  const shikiLight = el.style.getPropertyValue("--shiki-light").trim();
  const inlineColor = el.style.color.trim();

  // Prefer semantic CSS var if present, else explicit light token (--1 for dual EC, --shiki-light, --0, color)
  const rawColor =
    (ec0.startsWith("var(--fc-") ? ec0 : "") ||
    (inlineColor.startsWith("var(--fc-") ? inlineColor : "") ||
    ec1 ||
    shikiLight ||
    ec0 ||
    inlineColor;

  const resolvedColor = resolveColorToken(rawColor, palette);
  if (resolvedColor && resolvedColor !== palette.fg) {
    styles.push(`color:${resolvedColor}`);
  }

  // Note: Expressive Code emits `--0fw`/`--0fs`/`--1fw`/`--1fs` (no hyphen before fw/fs!)
  const fontWeight =
    el.style.getPropertyValue("--0fw").trim() ||
    el.style.getPropertyValue("--1fw").trim() ||
    el.style.getPropertyValue("--shiki-light-font-weight").trim() ||
    el.style.fontWeight;
  const fontStyle =
    el.style.getPropertyValue("--0fs").trim() ||
    el.style.getPropertyValue("--1fs").trim() ||
    el.style.getPropertyValue("--shiki-light-font-style").trim() ||
    el.style.fontStyle;

  if (fontWeight) styles.push(`font-weight:${fontWeight}`);
  if (fontStyle) styles.push(`font-style:${fontStyle}`);
  return styles.join(";");
}

function serializeCodeNode(node: Node, palette: SemanticCodePalette, out: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push(escapeHtml(node.textContent ?? ""));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;

  if (
    el.classList.contains("gutter") ||
    el.classList.contains("ec-line-number") ||
    el.getAttribute("aria-hidden") === "true"
  ) {
    return;
  }

  if (el.classList.contains("ec-line")) {
    const codeInner = el.querySelector<HTMLElement>(":scope > .code") ?? el;
    for (const child of Array.from(codeInner.childNodes)) {
      serializeCodeNode(child, palette, out);
    }
    return;
  }

  if (el.tagName === "SPAN") {
    const style = resolveLightSpanStyle(el, palette);
    const innerOut: string[] = [];
    for (const child of Array.from(el.childNodes)) {
      serializeCodeNode(child, palette, innerOut);
    }
    const content = innerOut.join("");
    if (style) {
      out.push(`<span style="${escapeHtml(style)}">${content}</span>`);
    } else {
      out.push(content);
    }
    return;
  }

  for (const child of Array.from(el.childNodes)) {
    serializeCodeNode(child, palette, out);
  }
}

export function buildWordFriendlyHtml(plainText: string, sourceEl?: HTMLElement | null): string {
  const palette = getActiveLightPalette();
  const wrapperStyle = `font-family:${MONO_STACK};font-size:10.5pt;line-height:1.55;background:${palette.bg};color:${palette.fg};padding:10px 12px;border:1px solid ${palette.border};border-radius:6px;white-space:pre;`;

  if (!sourceEl) {
    return `<pre style="${wrapperStyle}"><code>${escapeHtml(plainText)}</code></pre>`;
  }

  const ecLines = sourceEl.querySelectorAll<HTMLElement>(".ec-line");
  let bodyHtml = "";
  if (ecLines.length > 0) {
    const renderedLines: string[] = [];
    ecLines.forEach(lineEl => {
      const parts: string[] = [];
      serializeCodeNode(lineEl, palette, parts);
      renderedLines.push(parts.join(""));
    });
    bodyHtml = renderedLines.join("\n");
  } else {
    const kitLines = sourceEl.querySelectorAll<HTMLElement>(".folio-code-line");
    if (kitLines.length > 0) {
      const renderedLines: string[] = [];
      kitLines.forEach(lineEl => {
        if (lineEl.classList.contains("folio-code-line--empty")) {
          renderedLines.push("");
          return;
        }
        const parts: string[] = [];
        for (const ch of Array.from(lineEl.childNodes)) {
          serializeCodeNode(ch, palette, parts);
        }
        const joined = parts.join("");
        renderedLines.push(joined === "\u200b" ? "" : joined);
      });
      bodyHtml = renderedLines.join("\n");
    } else {
      const parts: string[] = [];
      for (const ch of Array.from(sourceEl.childNodes)) {
        serializeCodeNode(ch, palette, parts);
      }
      bodyHtml = parts.join("") || escapeHtml(plainText);
    }
  }

  return `<pre style="${wrapperStyle}"><code>${bodyHtml}</code></pre>`;
}

function legacyCopyText(text: string): boolean {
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

export async function copyCodePlain(plainText: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(plainText);
    return true;
  } catch {
    return legacyCopyText(plainText);
  }
}

export async function copyCodeRich(
  plainText: string,
  sourceEl?: HTMLElement | null
): Promise<boolean> {
  const html = buildWordFriendlyHtml(plainText, sourceEl);
  if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") {
    try {
      const item = new ClipboardItem({
        "text/plain": new Blob([plainText], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      });
      await navigator.clipboard.write([item]);
      return true;
    } catch {
      // Fallback to writeText when ClipboardItem text/html is blocked
    }
  }
  return copyCodePlain(plainText);
}

export async function copyCodeWithMode(
  plainText: string,
  sourceEl: HTMLElement | null | undefined,
  mode: FolioCodeCopyMode = readCodeCopyMode()
): Promise<boolean> {
  if (mode === "plain") return copyCodePlain(plainText);
  return copyCodeRich(plainText, sourceEl);
}

export function flashCopyButton(btn: HTMLElement): void {
  const prev = copyTimers.get(btn);
  if (prev !== undefined) window.clearTimeout(prev);
  btn.classList.add("is-copied");
  const timer = window.setTimeout(() => {
    btn.classList.remove("is-copied");
    copyTimers.delete(btn);
  }, 1300);
  copyTimers.set(btn, timer);
}

export function extractFolioPrePlainText(pre: HTMLElement): string {
  const raw = pre.getAttribute("data-folio-copy-text");
  if (raw !== null) return raw;
  const lines = pre.querySelectorAll<HTMLElement>(".folio-code-line");
  if (lines.length === 0) return pre.textContent ?? "";
  return Array.from(lines, line => {
    if (line.classList.contains("folio-code-line--empty")) return "";
    const txt = line.textContent ?? "";
    return txt === "\u200b" ? "" : txt;
  }).join("\n");
}

function resolveCopyTargetFromTrigger(
  trigger: HTMLElement
): { plainText: string; sourceEl: HTMLElement | null; mainBtn: HTMLElement } | null {
  // 1. Expressive Code block
  const ecBlock = trigger.closest<HTMLElement>(".expressive-code");
  if (ecBlock) {
    const mainBtn = ecBlock.querySelector<HTMLButtonElement>(
      ".copy > button:not(.folio-copy-caret)"
    );
    if (!mainBtn) return null;
    const rawCode = mainBtn.dataset.code;
    const codeEl = ecBlock.querySelector<HTMLElement>("pre > code");
    const plainText =
      typeof rawCode === "string" ? rawCode.replace(/\u007f/g, "\n") : (codeEl?.textContent ?? "");
    return { plainText, sourceEl: codeEl, mainBtn };
  }

  // 2. Kit <CodeBlock> or remark-code-tabs
  const folioCode = trigger.closest<HTMLElement>("[data-folio-code]");
  if (folioCode) {
    const pre =
      folioCode.querySelector<HTMLElement>("[data-folio-code-pre]") ??
      folioCode.querySelector<HTMLElement>('[data-folio-code-panel][data-active="true"]');
    const mainBtn = folioCode.querySelector<HTMLElement>("[data-folio-copy]") ?? trigger;
    if (!pre) return null;
    return {
      plainText: extractFolioPrePlainText(pre),
      sourceEl: pre,
      mainBtn,
    };
  }

  // 3. RichTable code cell
  const cellBox = trigger.closest<HTMLElement>("[data-folio-cell-code]");
  if (cellBox) {
    const pre = cellBox.querySelector<HTMLElement>(".folio-cell-code-pre");
    if (!pre) return null;
    return {
      plainText: extractFolioPrePlainText(pre),
      sourceEl: pre,
      mainBtn: trigger,
    };
  }

  return null;
}

function getMenuLabels(): {
  ariaLabel: string;
  styledTitle: string;
  styledSub: string;
  plainTitle: string;
  plainSub: string;
} {
  const isZh = (document.documentElement.lang || "").toLowerCase().startsWith("zh");
  if (isZh) {
    return {
      ariaLabel: "选择代码复制样式",
      styledTitle: "复制带样式代码",
      styledSub: "含语法高亮，适配 Word / RTF",
      plainTitle: "复制纯文本代码",
      plainSub: "仅纯代码，不含格式样式",
    };
  }
  return {
    ariaLabel: "Code copy format",
    styledTitle: "Copy with styles",
    styledSub: "Highlighted HTML for Word / RTF",
    plainTitle: "Copy plain text",
    plainSub: "Unstyled code only",
  };
}

function syncSharedMenuState(): void {
  if (!sharedMenu) return;
  const mode = readCodeCopyMode();
  const labels = getMenuLabels();
  sharedMenu.setAttribute("aria-label", labels.ariaLabel);

  const styledBtn = sharedMenu.querySelector<HTMLButtonElement>('[data-copy-mode="styled"]');
  const plainBtn = sharedMenu.querySelector<HTMLButtonElement>('[data-copy-mode="plain"]');
  if (styledBtn) {
    styledBtn.setAttribute("aria-checked", String(mode === "styled"));
    const titleEl = styledBtn.querySelector<HTMLElement>(".folio-copy-menu__title");
    const subEl = styledBtn.querySelector<HTMLElement>(".folio-copy-menu__sub");
    if (titleEl) titleEl.textContent = labels.styledTitle;
    if (subEl) subEl.textContent = labels.styledSub;
  }
  if (plainBtn) {
    plainBtn.setAttribute("aria-checked", String(mode === "plain"));
    const titleEl = plainBtn.querySelector<HTMLElement>(".folio-copy-menu__title");
    const subEl = plainBtn.querySelector<HTMLElement>(".folio-copy-menu__sub");
    if (titleEl) titleEl.textContent = labels.plainTitle;
    if (subEl) subEl.textContent = labels.plainSub;
  }
}

function positionSharedMenu(caret: HTMLElement, menu: HTMLElement, isScrolling = false): void {
  if (isScrolling) markPopoverScrolling(menu);
  const tRect = caret.getBoundingClientRect();
  const mRect = menu.getBoundingClientRect();
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;
  const gap = 6;
  const margin = 8;

  const menuH = mRect.height || 104;
  const menuW = mRect.width || 210;
  const spaceBelow = vh - tRect.bottom - gap - margin;
  const spaceAbove = tRect.top - gap - margin;

  let top: number;
  if (menuH > spaceBelow && spaceAbove > spaceBelow) {
    menu.dataset.flip = "up";
    top = Math.max(margin, tRect.top - gap - menuH);
  } else {
    delete menu.dataset.flip;
    top = Math.min(vh - menuH - margin, tRect.bottom + gap);
  }

  let left = tRect.right - menuW;
  left = Math.max(margin, Math.min(vw - menuW - margin, left));

  menu.style.top = `${Math.round(top)}px`;
  menu.style.left = `${Math.round(left)}px`;
}

function closeSharedMenu(restoreFocus = false): void {
  if (!sharedMenu || sharedMenu.hidden) return;
  clearPopoverPlaced(sharedMenu);
  sharedMenu.hidden = true;
  if (activeCaret) {
    activeCaret.setAttribute("aria-expanded", "false");
    if (restoreFocus && activeCaret.isConnected) activeCaret.focus();
  }
  activeCaret = null;
  activeTarget = null;
}

function ensureSharedMenu(): HTMLUListElement {
  if (sharedMenu && sharedMenu.isConnected) return sharedMenu;

  const ul = document.createElement("ul");
  ul.className = "folio-copy-menu not-content";
  ul.setAttribute("role", "menu");
  ul.setAttribute("data-folio-popover", "");
  ul.setAttribute("data-align", "end");
  ul.hidden = true;

  const modes: FolioCodeCopyMode[] = ["styled", "plain"];
  for (const mode of modes) {
    const li = document.createElement("li");
    li.setAttribute("role", "none");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "menuitemradio");
    btn.setAttribute("aria-checked", "false");
    btn.className = "folio-menu-option folio-menu-option--compact folio-copy-menu__item";
    btn.dataset.copyMode = mode;

    const meta = document.createElement("span");
    meta.className = "folio-copy-menu__meta";

    const title = document.createElement("span");
    title.className = "folio-copy-menu__title";

    const sub = document.createElement("span");
    sub.className = "folio-copy-menu__sub";

    meta.append(title, sub);
    btn.append(meta);
    li.append(btn);
    ul.append(li);
  }

  ul.addEventListener("click", event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const item = target.closest<HTMLButtonElement>("[data-copy-mode]");
    if (!item) return;
    const mode = item.dataset.copyMode as FolioCodeCopyMode | undefined;
    if (!mode || !activeTarget) return;

    const { plainText, sourceEl, mainBtn } = activeTarget;
    setCodeCopyMode(mode);
    closeSharedMenu(true);
    void copyCodeWithMode(plainText, sourceEl, mode).then(ok => {
      if (ok) flashCopyButton(mainBtn);
    });
  });

  ul.addEventListener("keydown", event => {
    const items = Array.from(ul.querySelectorAll<HTMLButtonElement>("[data-copy-mode]"));
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      closeSharedMenu(true);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(idx + 1 + items.length) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      closeSharedMenu(false);
    }
  });

  document.body.appendChild(ul);
  sharedMenu = ul;
  unregisterSharedPopover?.();
  unregisterSharedPopover = registerPopover({
    root: ul,
    menu: ul,
    close: restoreFocus => closeSharedMenu(Boolean(restoreFocus)),
  });
  syncSharedMenuState();
  return ul;
}

function openSharedMenuForCaret(caret: HTMLButtonElement, focusFirst = false): void {
  const resolved = resolveCopyTargetFromTrigger(caret);
  if (!resolved) return;

  const menu = ensureSharedMenu();
  if (activeCaret === caret && !menu.hidden) {
    closeSharedMenu(false);
    return;
  }

  closeSharedMenu(false);
  notifyPopoverOpen(menu);
  activeCaret = caret;
  activeTarget = resolved;
  syncSharedMenuState();
  clearPopoverPlaced(menu);
  menu.hidden = false;
  caret.setAttribute("aria-expanded", "true");
  positionSharedMenu(caret, menu);
  markPopoverPlaced(menu);

  if (focusFirst) {
    const active =
      menu.querySelector<HTMLButtonElement>('[aria-checked="true"]') ??
      menu.querySelector<HTMLButtonElement>("[data-copy-mode]");
    active?.focus();
  }
}

/**
 * Ensures Expressive Code blocks have the companion split-copy caret button when rendered
 * without Folio's custom EC plugin (e.g. consumer overrides EC plugins).
 */
export function enhanceEcSplitButtons(scope: ParentNode = document): void {
  const isZh = (document.documentElement.lang || "").toLowerCase().startsWith("zh");
  const label = isZh ? "选择代码复制样式" : "Code copy format";
  for (const copyWrap of scope.querySelectorAll<HTMLElement>(".expressive-code .copy")) {
    if (copyWrap.querySelector(".folio-copy-caret")) continue;
    const mainBtn = copyWrap.querySelector<HTMLButtonElement>("button:not(.folio-copy-caret)");
    if (!mainBtn) continue;

    const caret = document.createElement("button");
    caret.type = "button";
    caret.className = "folio-copy-caret";
    caret.dataset.folioCopyCaret = "";
    caret.setAttribute("aria-haspopup", "menu");
    caret.setAttribute("aria-expanded", "false");
    caret.setAttribute("aria-label", label);
    caret.title = label;

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", iconHref("chevron-down"));
    svg.appendChild(use);
    caret.appendChild(svg);

    copyWrap.appendChild(caret);
  }
}

export function initFolioCodeCopy(): void {
  enhanceEcSplitButtons();
  if (copyBound) return;
  copyBound = true;

  // Capture-phase delegation intercepts Expressive Code before EC's own plain-only handler
  document.addEventListener(
    "click",
    event => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      // 1. Split caret menu toggle
      const caret = target.closest<HTMLButtonElement>("[data-folio-copy-caret]");
      if (caret) {
        event.preventDefault();
        event.stopImmediatePropagation();
        openSharedMenuForCaret(caret, event.detail === 0);
        return;
      }

      // 2. Click outside shared split menu
      if (sharedMenu && !sharedMenu.hidden && !sharedMenu.contains(target)) {
        closeSharedMenu(false);
      }

      // 3. RichTable code cell copy button
      const cellBtn = target.closest<HTMLButtonElement>("[data-folio-cell-copy]");
      if (cellBtn) {
        const resolved = resolveCopyTargetFromTrigger(cellBtn);
        if (resolved) {
          event.preventDefault();
          void copyCodeWithMode(resolved.plainText, resolved.sourceEl).then(ok => {
            if (ok) flashCopyButton(cellBtn);
          });
        }
        return;
      }

      // 4. Expressive Code primary copy button
      const ecBtn = target.closest<HTMLButtonElement>(
        ".expressive-code .copy > button:not(.folio-copy-caret)"
      );
      if (ecBtn) {
        const resolved = resolveCopyTargetFromTrigger(ecBtn);
        if (resolved) {
          event.preventDefault();
          event.stopImmediatePropagation();
          void copyCodeWithMode(resolved.plainText, resolved.sourceEl).then(ok => {
            if (ok) flashCopyButton(ecBtn);
          });
        }
      }
    },
    true
  );

  document.addEventListener("keydown", event => {
    const target = event.target;
    if (
      target instanceof HTMLButtonElement &&
      target.hasAttribute("data-folio-copy-caret") &&
      (event.key === "ArrowDown" || event.key === "ArrowUp")
    ) {
      event.preventDefault();
      openSharedMenuForCaret(target, true);
    }
  });

  window.addEventListener(
    "resize",
    () => {
      if (sharedMenu && !sharedMenu.hidden && activeCaret?.isConnected) {
        positionSharedMenu(activeCaret, sharedMenu);
      }
    },
    { passive: true }
  );

  window.addEventListener(
    "scroll",
    () => {
      if (sharedMenu && !sharedMenu.hidden && activeCaret?.isConnected) {
        positionSharedMenu(activeCaret, sharedMenu, true);
      }
    },
    true
  );

  document.addEventListener("astro:before-swap", () => {
    closeSharedMenu(false);
  });

  document.addEventListener("astro:page-load", () => {
    enhanceEcSplitButtons();
  });
}
