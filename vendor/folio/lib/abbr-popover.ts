/**
 * Accessible floating popover for `<abbr>` elements across touch, keyboard,
 * and pointer (hover) inputs.
 *
 * Design guarantees:
 * - Single source of truth: reads the SSR `title` attribute once and promotes
 *   it to `data-folio-abbr-def`, removing `title` on enhanced elements so
 *   desktop browsers never render a duplicate native tooltip while no-JS
 *   environments keep full native `<abbr title>` readability.
 * - Full interaction parity: touch tap toggles (second tap, outside click, or
 *   `Escape` closes); keyboard `Tab` focus opens and `Enter`/`Space` toggles;
 *   mouse hover opens with pointer-safe grace window.
 * - Preserves text selection (drag-select never triggers popovers) and never
 *   hijacks clicks on `<abbr>` elements nested inside `<a>` links.
 * - Viewport-aware placement flips above/below and clamps horizontally with a
 *   tracking arrow, handling long definitions, viewport edges, and adjacent
 *   abbreviations seamlessly.
 */

const ABBR_SELECTOR =
  ".sl-markdown-content abbr[title], .sl-markdown-content abbr[data-folio-abbr]";
const POPOVER_ID = "folio-abbr-popover";
const GAP_PX = 8;
const EDGE_PX = 12;

let bound = false;
let popoverEl: HTMLDivElement | null = null;
let popoverBodyEl: HTMLSpanElement | null = null;
let activeTrigger: HTMLElement | null = null;
let pinned = false;
let wasAlreadyPinnedOnPointerDown = false;
let closeTimer: number | undefined;
let hoverOpenTimer: number | undefined;
let repositionRaf = 0;

function supportsNativePopover(el: HTMLElement): boolean {
  return typeof (el as HTMLElement & { showPopover?: () => void }).showPopover === "function";
}

function getDefinition(abbr: HTMLElement): string {
  const existing = abbr.dataset.folioAbbrDef;
  if (existing) return existing;
  const title = abbr.getAttribute("title")?.trim() ?? "";
  if (title) {
    abbr.dataset.folioAbbrDef = title;
    abbr.removeAttribute("title");
  }
  return title;
}

function ensurePopover(): { el: HTMLDivElement; body: HTMLSpanElement } {
  if (popoverEl && popoverBodyEl && popoverEl.isConnected) {
    return { el: popoverEl, body: popoverBodyEl };
  }

  const el = document.createElement("div");
  el.id = POPOVER_ID;
  el.className = "folio-abbr-popover not-content";
  el.setAttribute("role", "tooltip");
  el.hidden = true;
  if (supportsNativePopover(el)) {
    el.setAttribute("popover", "manual");
  }

  const body = document.createElement("span");
  body.className = "folio-abbr-popover__body";
  el.appendChild(body);

  el.addEventListener("pointerenter", event => {
    if (event.pointerType === "mouse") clearCloseTimer();
  });
  el.addEventListener("pointerleave", event => {
    if (event.pointerType === "mouse" && !pinned) {
      scheduleClose(120);
    }
  });

  document.body.appendChild(el);
  popoverEl = el;
  popoverBodyEl = body;
  return { el, body };
}

function clearCloseTimer(): void {
  if (closeTimer !== undefined) {
    window.clearTimeout(closeTimer);
    closeTimer = undefined;
  }
}

function clearHoverOpenTimer(): void {
  if (hoverOpenTimer !== undefined) {
    window.clearTimeout(hoverOpenTimer);
    hoverOpenTimer = undefined;
  }
}

function getTriggerRect(trigger: HTMLElement): DOMRect {
  const rects = trigger.getClientRects();
  if (rects.length > 0 && rects[0].width > 0 && rects[0].height > 0) {
    return rects[0];
  }
  return trigger.getBoundingClientRect();
}

function positionPopover(): void {
  if (!activeTrigger || !popoverEl || popoverEl.hidden) return;
  if (!activeTrigger.isConnected) {
    closePopover();
    return;
  }

  const triggerRect = getTriggerRect(activeTrigger);
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;

  // Auto-close if trigger scrolled completely outside the viewport.
  if (
    triggerRect.bottom < 0 ||
    triggerRect.top > vh ||
    triggerRect.right < 0 ||
    triggerRect.left > vw
  ) {
    closePopover();
    return;
  }

  const popRect = popoverEl.getBoundingClientRect();
  const popW = popRect.width;
  const popH = popRect.height;

  const triggerCenterX = triggerRect.left + triggerRect.width / 2;
  const maxLeft = Math.max(EDGE_PX, vw - popW - EDGE_PX);
  const left = Math.min(Math.max(EDGE_PX, triggerCenterX - popW / 2), maxLeft);

  const spaceAbove = triggerRect.top - EDGE_PX;
  const spaceBelow = vh - triggerRect.bottom - EDGE_PX;
  const preferTop = spaceAbove >= popH + GAP_PX || spaceAbove >= spaceBelow;

  let top: number;
  let placement: "top" | "bottom";
  if (preferTop && triggerRect.top - popH - GAP_PX >= EDGE_PX) {
    top = triggerRect.top - popH - GAP_PX;
    placement = "top";
  } else if (triggerRect.bottom + GAP_PX + popH <= vh - EDGE_PX) {
    top = triggerRect.bottom + GAP_PX;
    placement = "bottom";
  } else if (spaceBelow > spaceAbove) {
    top = Math.min(triggerRect.bottom + GAP_PX, Math.max(EDGE_PX, vh - popH - EDGE_PX));
    placement = "bottom";
  } else {
    top = Math.max(EDGE_PX, triggerRect.top - popH - GAP_PX);
    placement = "top";
  }

  const arrowX = Math.min(Math.max(14, triggerCenterX - left), Math.max(14, popW - 14));

  popoverEl.dataset.placement = placement;
  popoverEl.style.left = `${Math.round(left)}px`;
  popoverEl.style.top = `${Math.round(top)}px`;
  popoverEl.style.setProperty("--folio-abbr-arrow-x", `${Math.round(arrowX)}px`);
}

function scheduleReposition(): void {
  if (!activeTrigger || repositionRaf) return;
  repositionRaf = window.requestAnimationFrame(() => {
    repositionRaf = 0;
    positionPopover();
  });
}

function detachActiveTrigger(): void {
  if (!activeTrigger) return;
  activeTrigger.removeAttribute("aria-describedby");
  activeTrigger.removeAttribute("data-folio-abbr-open");
  activeTrigger.setAttribute("aria-expanded", "false");
  activeTrigger = null;
}

export function closePopover(): void {
  clearCloseTimer();
  clearHoverOpenTimer();
  pinned = false;
  detachActiveTrigger();

  if (!popoverEl) return;
  if (supportsNativePopover(popoverEl)) {
    try {
      if (popoverEl.matches(":popover-open")) {
        (popoverEl as HTMLElement & { hidePopover: () => void }).hidePopover();
      }
    } catch {
      // Ignore if not open in top layer.
    }
  }
  popoverEl.hidden = true;
}

function scheduleClose(delayMs = 120): void {
  clearCloseTimer();
  closeTimer = window.setTimeout(() => {
    closeTimer = undefined;
    if (!pinned) closePopover();
  }, delayMs);
}

function openPopover(trigger: HTMLElement, options: { pin?: boolean } = {}): void {
  const def = getDefinition(trigger);
  if (!def) return;

  clearCloseTimer();
  clearHoverOpenTimer();

  const { el, body } = ensurePopover();

  if (activeTrigger && activeTrigger !== trigger) {
    detachActiveTrigger();
  }

  activeTrigger = trigger;
  if (options.pin !== undefined) {
    pinned = options.pin;
  }

  body.textContent = def;
  trigger.setAttribute("aria-describedby", POPOVER_ID);
  trigger.setAttribute("aria-expanded", "true");
  trigger.setAttribute("data-folio-abbr-open", "true");

  el.hidden = false;
  if (supportsNativePopover(el)) {
    try {
      if (!el.matches(":popover-open")) {
        (el as HTMLElement & { showPopover: () => void }).showPopover();
      }
    } catch {
      // Fallback to fixed overlay positioning.
    }
  }

  positionPopover();
}

function findAbbrTrigger(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const abbr = target.closest<HTMLElement>(ABBR_SELECTOR);
  if (!abbr) return null;
  return getDefinition(abbr) ? abbr : null;
}

function hasTextSelection(): boolean {
  const sel = window.getSelection();
  return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
}

function enhanceAbbreviations(): void {
  for (const abbr of document.querySelectorAll<HTMLElement>(ABBR_SELECTOR)) {
    const def = getDefinition(abbr);
    if (!def) continue;
    abbr.setAttribute("data-folio-abbr", "");
    if (!abbr.hasAttribute("tabindex") && !abbr.closest("a, button")) {
      abbr.setAttribute("tabindex", "0");
    }
    if (!abbr.hasAttribute("aria-expanded")) {
      abbr.setAttribute("aria-expanded", "false");
    }
  }
}

export function initAbbrPopover(): void {
  enhanceAbbreviations();
  if (bound) return;
  bound = true;

  // Capture whether the target abbr was already pinned before focus/click fire.
  document.addEventListener("pointerdown", event => {
    const abbr = findAbbrTrigger(event.target);
    if (abbr) {
      wasAlreadyPinnedOnPointerDown = activeTrigger === abbr && pinned;
      return;
    }
    wasAlreadyPinnedOnPointerDown = false;
    if (popoverEl && event.target instanceof Node && popoverEl.contains(event.target)) {
      return;
    }
    if (activeTrigger) {
      closePopover();
    }
  });

  // Tap / click toggle (preserving text selection and anchor navigation).
  document.addEventListener("click", event => {
    const abbr = findAbbrTrigger(event.target);
    if (!abbr) return;
    if (hasTextSelection()) return;
    if (abbr.closest("a")) return;

    if (wasAlreadyPinnedOnPointerDown) {
      wasAlreadyPinnedOnPointerDown = false;
      closePopover();
      return;
    }
    wasAlreadyPinnedOnPointerDown = false;
    openPopover(abbr, { pin: true });
  });

  // Mouse hover support using the exact same popover & single definition source.
  document.addEventListener(
    "pointerover",
    event => {
      if (event.pointerType !== "mouse") return;
      const abbr = findAbbrTrigger(event.target);
      if (!abbr) return;
      if (activeTrigger === abbr) {
        clearCloseTimer();
        return;
      }
      if (pinned && activeTrigger && activeTrigger !== abbr) {
        // Switching mouse hover directly onto an adjacent abbr updates smoothly.
        openPopover(abbr, { pin: false });
        return;
      }
      clearHoverOpenTimer();
      const delay = activeTrigger ? 0 : 60;
      if (delay === 0) {
        openPopover(abbr, { pin: false });
      } else {
        hoverOpenTimer = window.setTimeout(() => {
          hoverOpenTimer = undefined;
          if (abbr.matches(":hover")) {
            openPopover(abbr, { pin: false });
          }
        }, delay);
      }
    },
    { passive: true }
  );

  document.addEventListener(
    "pointerout",
    event => {
      if (event.pointerType !== "mouse") return;
      const abbr = findAbbrTrigger(event.target);
      if (!abbr) return;
      clearHoverOpenTimer();
      if (activeTrigger !== abbr) return;
      if (pinned || document.activeElement === abbr) return;
      const related = event.relatedTarget;
      if (related instanceof Node && (abbr.contains(related) || popoverEl?.contains(related))) {
        return;
      }
      scheduleClose(120);
    },
    { passive: true }
  );

  // Keyboard focus & toggle support.
  document.addEventListener("focusin", event => {
    const abbr = findAbbrTrigger(event.target);
    if (!abbr) return;
    openPopover(abbr, { pin: false });
  });

  document.addEventListener("focusout", event => {
    const abbr = findAbbrTrigger(event.target);
    if (!abbr || activeTrigger !== abbr) return;
    const next = event.relatedTarget;
    if (next instanceof Node && popoverEl?.contains(next)) return;
    if (!pinned) {
      closePopover();
    }
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && activeTrigger) {
      event.preventDefault();
      closePopover();
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      const abbr = findAbbrTrigger(document.activeElement);
      if (!abbr || abbr.closest("a, button")) return;
      event.preventDefault();
      if (activeTrigger === abbr && !popoverEl?.hidden) {
        closePopover();
      } else {
        openPopover(abbr, { pin: true });
      }
    }
  });

  window.addEventListener("scroll", scheduleReposition, { passive: true, capture: true });
  window.addEventListener("resize", scheduleReposition, { passive: true });
  document.addEventListener("astro:before-swap", closePopover);
}
