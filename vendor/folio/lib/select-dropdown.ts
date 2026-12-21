import {
  animatePopoverBounds,
  clearPopoverPlaced,
  flushPopoverAnimations,
  markPopoverPlaced,
  markPopoverScrolling,
  notifyPopoverOpen,
  registerPopover,
} from "./popover-manager.js";
import { initSlidingIndicators } from "./sliding-indicator.js";

/**
 * Starlight Folio unified custom dropdown controller (aligned with BrushUp TabGlider contract).
 *
 * Contract:
 * - Root carries `[data-folio-select]`, containing `[data-folio-select-trigger]`,
 *   `[data-folio-select-label]`, `[data-folio-select-menu][data-sliding-tabs]`, and
 *   `button[role="option"][data-value]` items.
 * - Selected state uses `aria-selected="true"` tracked by shared `.tab-glider` (no checkmarks).
 * - Menu uses `position: fixed` with automatic viewport clamping, upward flip, smooth
 *   post-placement position/size transitions, and PopoverManager mutual-close coordination.
 * - Pure icon-only triggers (`data-icon-only="true"`) keep `trigger.title` dynamically synced
 *   with the active option label.
 */

export interface FolioSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  hidden?: boolean;
}

const activeMenus = new Set<HTMLElement>();
let globalListenersAttached = false;

function getParts(root: Element | null) {
  if (!(root instanceof HTMLElement)) return null;
  const trigger = root.querySelector<HTMLButtonElement>(":scope > [data-folio-select-trigger]");
  const label = root.querySelector<HTMLElement>("[data-folio-select-label]");
  const menu = root.querySelector<HTMLElement>(":scope > [data-folio-select-menu]");
  if (!trigger || !label || !menu) return null;
  return { root, trigger, label, menu };
}

function getOptions(menu: HTMLElement): HTMLButtonElement[] {
  return Array.from(menu.querySelectorAll<HTMLButtonElement>('button[role="option"]'));
}

function getVisibleOptions(menu: HTMLElement): HTMLButtonElement[] {
  return getOptions(menu).filter(
    opt => !opt.hidden && !opt.disabled && opt.closest("[hidden]") === null
  );
}

function scrollOptionIntoMenu(menu: HTMLElement, option: HTMLElement): void {
  const optTop = option.offsetTop;
  const optBottom = optTop + option.offsetHeight;
  const viewTop = menu.scrollTop;
  const viewBottom = viewTop + menu.clientHeight;
  if (optTop < viewTop) {
    menu.scrollTop = optTop;
  } else if (optBottom > viewBottom) {
    menu.scrollTop = optBottom - menu.clientHeight;
  }
}

function findFixedContainingBlockOffset(menu: HTMLElement): { x: number; y: number } {
  let cur = menu.parentElement;
  while (cur && cur !== document.documentElement) {
    const cs = getComputedStyle(cur);
    const hasTransform =
      (cs.transform && cs.transform !== "none") ||
      (cs.translate && cs.translate !== "none") ||
      (cs.scale && cs.scale !== "none") ||
      (cs.rotate && cs.rotate !== "none");
    const hasEffect =
      (cs.filter && cs.filter !== "none") ||
      (cs.backdropFilter && cs.backdropFilter !== "none") ||
      (cs.perspective && cs.perspective !== "none");
    const hasContain = Boolean(cs.contain && /(layout|paint|strict|content)/.test(cs.contain));
    if (hasTransform || hasEffect || hasContain) {
      const rect = cur.getBoundingClientRect();
      return { x: rect.left + cur.clientLeft, y: rect.top + cur.clientTop };
    }
    cur = cur.parentElement;
  }
  return { x: 0, y: 0 };
}

function positionMenu(trigger: HTMLElement, menu: HTMLElement, isScrolling = false): void {
  if (isScrolling) markPopoverScrolling(menu);

  const isIconOnly =
    trigger.closest("[data-folio-select]")?.getAttribute("data-icon-only") === "true";
  const tRect = trigger.getBoundingClientRect();
  const minW = isIconOnly ? Math.max(132, Math.ceil(tRect.width)) : Math.ceil(tRect.width);
  menu.style.minWidth = `${minW}px`;
  menu.style.maxBlockSize = "";

  const cb = findFixedContainingBlockOffset(menu);
  const mWidth = menu.offsetWidth || menu.getBoundingClientRect().width || minW;
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;
  const gap = 5;
  const margin = 8;

  const spaceBelow = vh - tRect.bottom - gap - margin;
  const spaceAbove = tRect.top - gap - margin;
  const naturalHeight = menu.scrollHeight;

  let top: number;
  if (naturalHeight > spaceBelow && spaceAbove > spaceBelow) {
    menu.dataset.flip = "up";
    const maxH = Math.max(120, Math.min(248, spaceAbove));
    menu.style.maxBlockSize = `${maxH}px`;
    const renderedH = Math.min(naturalHeight, maxH);
    top = Math.max(margin, tRect.top - gap - renderedH);
  } else {
    delete menu.dataset.flip;
    const maxH = Math.max(120, Math.min(248, spaceBelow));
    menu.style.maxBlockSize = `${maxH}px`;
    top = tRect.bottom + gap;
  }

  let left = menu.dataset.align === "end" ? tRect.right - mWidth : tRect.left;
  left = Math.max(margin, Math.min(vw - mWidth - margin, left));

  menu.style.top = `${Math.round(top - cb.y)}px`;
  menu.style.left = `${Math.round(left - cb.x)}px`;
}

export function closeFolioSelect(root: Element | null, restoreFocus = false): void {
  const parts = getParts(root);
  if (!parts) return;
  const { trigger, menu } = parts;
  if (menu.hidden) return;
  clearPopoverPlaced(menu);
  menu.hidden = true;
  trigger.setAttribute("aria-expanded", "false");
  activeMenus.delete(parts.root);
  if (restoreFocus && !trigger.disabled) {
    trigger.focus();
  }
}

export function closeAllFolioSelects(except?: Element | null): void {
  for (const root of Array.from(activeMenus)) {
    if (except && root === except) continue;
    closeFolioSelect(root, false);
  }
}

export function openFolioSelect(
  root: Element | null,
  focusTarget: "selected" | "first" | "last" | "none" = "selected"
): void {
  const parts = getParts(root);
  if (!parts) return;
  const { trigger, menu } = parts;
  if (trigger.disabled) return;
  closeAllFolioSelects(parts.root);
  notifyPopoverOpen(parts.root);
  flushPopoverAnimations(parts.root);
  clearPopoverPlaced(menu);
  menu.hidden = false;
  trigger.setAttribute("aria-expanded", "true");
  activeMenus.add(parts.root);
  positionMenu(trigger, menu);
  markPopoverPlaced(menu);
  initSlidingIndicators(menu);

  if (focusTarget === "none") return;
  const visible = getVisibleOptions(menu);
  if (visible.length === 0) return;

  let target: HTMLButtonElement | undefined;
  if (focusTarget === "selected") {
    const val = parts.root.dataset.value ?? "";
    target = visible.find(opt => (opt.dataset.value ?? "") === val) ?? visible[0];
  } else if (focusTarget === "last") {
    target = visible[visible.length - 1];
  } else {
    target = visible[0];
  }
  if (target) {
    scrollOptionIntoMenu(menu, target);
    target.focus({ preventScroll: true });
  }
}

function attachGlobalListeners(): void {
  if (globalListenersAttached || typeof document === "undefined") return;
  globalListenersAttached = true;

  document.addEventListener("pointerdown", e => {
    const target = e.target;
    if (!(target instanceof Node)) return;
    for (const root of Array.from(activeMenus)) {
      if (!root.isConnected || !root.contains(target)) {
        closeFolioSelect(root, false);
      }
    }
  });

  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || activeMenus.size === 0) return;
    const target = e.target;
    for (const root of Array.from(activeMenus)) {
      const shouldFocus = target instanceof Node && root.contains(target);
      closeFolioSelect(root, shouldFocus);
    }
  });

  window.addEventListener(
    "resize",
    () => {
      for (const root of Array.from(activeMenus)) {
        const parts = getParts(root);
        if (parts && !parts.menu.hidden) {
          positionMenu(parts.trigger, parts.menu);
        }
      }
    },
    { passive: true }
  );

  window.addEventListener(
    "scroll",
    e => {
      if (activeMenus.size === 0) return;
      const target = e.target;
      for (const root of Array.from(activeMenus)) {
        const parts = getParts(root);
        if (!parts || parts.menu.hidden) continue;
        if (target instanceof Node && parts.menu.contains(target)) continue;
        positionMenu(parts.trigger, parts.menu, true);
      }
    },
    true
  );

  document.addEventListener("astro:before-swap", () => {
    closeAllFolioSelects();
  });
}

function syncTriggerLabel(parts: NonNullable<ReturnType<typeof getParts>>): void {
  const { root, trigger, label, menu } = parts;
  const opts = getOptions(menu);
  const current = root.dataset.value ?? "";
  let matched = opts.find(opt => (opt.dataset.value ?? "") === current);
  if (!matched) {
    matched = opts.find(opt => !opt.hidden && !opt.disabled) ?? opts[0];
    if (matched) {
      root.dataset.value = matched.dataset.value ?? "";
    }
  }
  for (const opt of opts) {
    const isSel = opt === matched;
    opt.setAttribute("aria-selected", isSel ? "true" : "false");
  }
  const placeholder = root.dataset.placeholder ?? "";
  const textEl = matched?.querySelector<HTMLElement>(".folio-select__option-text");
  const resolvedLabel = textEl
    ? (textEl.textContent ?? "")
    : matched?.textContent?.trim() || placeholder;
  label.textContent = resolvedLabel;

  if (root.dataset.iconOnly === "true") {
    const prefix = root.dataset.titlePrefix || trigger.getAttribute("aria-label") || "";
    const nextTitle =
      prefix && resolvedLabel ? `${prefix}: ${resolvedLabel}` : resolvedLabel || prefix;
    if (nextTitle) trigger.title = nextTitle;
  }
}

export function getSelectValue(el: Element | null | undefined): string {
  if (!(el instanceof HTMLElement)) return "";
  return el.dataset.value ?? "";
}

export function setSelectValue(
  el: Element | null | undefined,
  value: string,
  emitChange = false
): boolean {
  const parts = getParts(el ?? null);
  if (!parts) return false;
  const prev = parts.root.dataset.value ?? "";
  const opts = getOptions(parts.menu);
  const exists = opts.some(opt => (opt.dataset.value ?? "") === value);
  if (exists) {
    parts.root.dataset.value = value;
  } else if (value === "" && opts.length === 0) {
    parts.root.dataset.value = "";
  }
  syncTriggerLabel(parts);
  const next = parts.root.dataset.value ?? "";
  if (emitChange && prev !== next) {
    parts.root.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return prev !== next;
}

export function setSelectDisabled(el: Element | null | undefined, disabled: boolean): void {
  const parts = getParts(el ?? null);
  if (!parts) return;
  parts.trigger.disabled = disabled;
  if (disabled) {
    parts.root.dataset.disabled = "true";
    closeFolioSelect(parts.root, false);
  } else {
    delete parts.root.dataset.disabled;
  }
}

export function isSelectDisabled(el: Element | null | undefined): boolean {
  const parts = getParts(el ?? null);
  if (!parts) return true;
  return parts.trigger.disabled;
}

export function setSelectOptions(
  el: Element | null | undefined,
  options: FolioSelectOption[],
  selectedValue?: string
): void {
  const parts = getParts(el ?? null);
  if (!parts) return;

  const { root, menu, trigger } = parts;
  const apply = () => {
    const glider = menu.querySelector<HTMLElement>(":scope > .tab-glider");
    const frag = document.createDocumentFragment();

    for (const item of options) {
      const li = document.createElement("li");
      if (item.hidden) li.hidden = true;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "folio-select__option";
      btn.setAttribute("role", "option");
      btn.dataset.value = item.value;
      btn.setAttribute("aria-selected", "false");
      if (item.disabled) btn.disabled = true;
      if (item.hidden) btn.hidden = true;

      const text = document.createElement("span");
      text.className = "folio-select__option-text";
      text.textContent = item.label;
      btn.appendChild(text);

      li.appendChild(btn);
      frag.appendChild(li);
    }

    menu.replaceChildren(...(glider ? [glider] : []), frag);

    if (selectedValue !== undefined) {
      root.dataset.value = selectedValue;
    } else if (root.dataset.value && !options.some(o => o.value === root.dataset.value)) {
      const firstVisible = options.find(o => !o.hidden && !o.disabled) ?? options[0];
      root.dataset.value = firstVisible ? firstVisible.value : "";
    } else if (!root.dataset.value && options.length > 0) {
      const firstVisible = options.find(o => !o.hidden && !o.disabled) ?? options[0];
      root.dataset.value = firstVisible ? firstVisible.value : "";
    }

    syncTriggerLabel(parts);
    if (!menu.hidden) {
      positionMenu(trigger, menu);
    }
  };

  if (!menu.hidden) {
    animatePopoverBounds(menu, apply);
  } else {
    apply();
  }
}

export function setSelectOptionHidden(
  el: Element | null | undefined,
  value: string,
  hidden: boolean
): void {
  const parts = getParts(el ?? null);
  if (!parts) return;
  const opt = getOptions(parts.menu).find(o => (o.dataset.value ?? "") === value);
  if (!opt) return;

  const apply = () => {
    opt.hidden = hidden;
    const li = opt.closest("li");
    if (li) li.hidden = hidden;
    syncTriggerLabel(parts);
    if (!parts.menu.hidden) {
      positionMenu(parts.trigger, parts.menu);
    }
  };

  if (!parts.menu.hidden) {
    animatePopoverBounds(parts.menu, apply);
  } else {
    apply();
  }
}

export function initFolioSelects(scope: ParentNode = document): HTMLElement[] {
  attachGlobalListeners();
  const initialized: HTMLElement[] = [];

  for (const root of scope.querySelectorAll<HTMLElement>("[data-folio-select]")) {
    const parts = getParts(root);
    if (!parts) continue;
    if (root.dataset.folioSelectReady === "1") {
      syncTriggerLabel(parts);
      initialized.push(root);
      continue;
    }
    root.dataset.folioSelectReady = "1";

    registerPopover({
      root,
      menu: parts.menu,
      close: restoreFocus => closeFolioSelect(root, Boolean(restoreFocus)),
    });

    if (root.dataset.disabled === "true") {
      parts.trigger.disabled = true;
    }
    syncTriggerLabel(parts);

    parts.trigger.addEventListener("click", () => {
      if (parts.menu.hidden) {
        openFolioSelect(root, "selected");
      } else {
        closeFolioSelect(root, false);
      }
    });

    parts.trigger.addEventListener("keydown", e => {
      if (parts.trigger.disabled) return;
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openFolioSelect(root, "selected");
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        openFolioSelect(root, "last");
      } else if (e.key === "Home") {
        e.preventDefault();
        openFolioSelect(root, "first");
      } else if (e.key === "End") {
        e.preventDefault();
        openFolioSelect(root, "last");
      }
    });

    parts.menu.addEventListener("click", e => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const opt = target.closest<HTMLButtonElement>('button[role="option"]');
      if (!opt || opt.disabled || opt.hidden) return;
      const nextVal = opt.dataset.value ?? "";
      const changed = (root.dataset.value ?? "") !== nextVal;
      root.dataset.value = nextVal;
      syncTriggerLabel(parts);
      closeFolioSelect(root, true);
      if (changed) {
        root.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });

    parts.menu.addEventListener("keydown", e => {
      const visible = getVisibleOptions(parts.menu);
      if (visible.length === 0) return;
      const idx = visible.indexOf(document.activeElement as HTMLButtonElement);

      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = visible[(idx + 1) % visible.length];
        if (next) {
          scrollOptionIntoMenu(parts.menu, next);
          next.focus({ preventScroll: true });
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = visible[(idx - 1 + visible.length) % visible.length];
        if (prev) {
          scrollOptionIntoMenu(parts.menu, prev);
          prev.focus({ preventScroll: true });
        }
      } else if (e.key === "Home") {
        e.preventDefault();
        const first = visible[0];
        if (first) {
          scrollOptionIntoMenu(parts.menu, first);
          first.focus({ preventScroll: true });
        }
      } else if (e.key === "End") {
        e.preventDefault();
        const last = visible[visible.length - 1];
        if (last) {
          scrollOptionIntoMenu(parts.menu, last);
          last.focus({ preventScroll: true });
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeFolioSelect(root, true);
      } else if (e.key === "Tab") {
        closeFolioSelect(root, false);
      }
    });

    initialized.push(root);
  }

  initSlidingIndicators(scope);
  return initialized;
}
