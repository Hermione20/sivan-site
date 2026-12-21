/**
 * Centralized popover coordination & smooth geometry transition runtime for Starlight Folio.
 *
 * Guarantees across all site dropdowns & popovers (ThemeSelect, LanguageSelect,
 * ReaderPrefs, SelectDropdown, PageTitle doc-menu, Header answers-menu, split buttons):
 * 1. Mutual exclusion: opening a popover closes unrelated open popovers while preserving
 *    ancestor popovers (e.g. a SelectDropdown nested inside ReaderPrefs).
 * 2. Smooth size & position transitions (`animatePopoverBounds`): FLIP-animates both
 *    position (`dx`, `dy`) and dimensions (`width`, `height`) whenever an open popover
 *    changes tabs, reveals conditional sections, updates options, or flips direction.
 * 3. First-frame snap + post-placement smooth repositioning for `position: fixed` popovers,
 *    with zero rubber-band lag during active scrolling (`data-folio-scrolling`).
 * 4. Respects `prefers-reduced-motion: reduce` and tears down cleanly on `astro:before-swap`.
 */

export interface ManagedPopover {
  root: HTMLElement;
  menu: HTMLElement;
  close: (restoreFocus?: boolean) => void;
}

const registry = new Map<HTMLElement, ManagedPopover>();
const activeAnimations = new WeakMap<HTMLElement, () => void>();
let globalBound = false;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function bindGlobal(): void {
  if (globalBound || typeof document === "undefined") return;
  globalBound = true;

  document.addEventListener("astro:before-swap", () => {
    closeAllPopovers();
  });
}

function pruneDisconnected(): void {
  for (const [root] of registry) {
    if (!root.isConnected) registry.delete(root);
  }
}

export function registerPopover(entry: ManagedPopover): () => void {
  bindGlobal();
  pruneDisconnected();
  registry.set(entry.root, entry);
  return () => {
    registry.delete(entry.root);
  };
}

/**
 * Closes all registered popovers except `openingRoot` and any ancestor popover containing it.
 */
export function notifyPopoverOpen(openingRoot: HTMLElement): void {
  bindGlobal();
  pruneDisconnected();
  for (const [root, entry] of registry) {
    if (root === openingRoot) continue;
    if (root.contains(openingRoot) || entry.menu.contains(openingRoot)) continue;
    if (!entry.menu.hidden) {
      entry.close(false);
    }
  }
}

export function closeAllPopovers(exceptRoot?: HTMLElement | null): void {
  pruneDisconnected();
  for (const [root, entry] of registry) {
    if (exceptRoot && (root === exceptRoot || root.contains(exceptRoot))) continue;
    if (!entry.menu.hidden) {
      entry.close(false);
    }
  }
}

/**
 * Marks a fixed-position popover as placed after its initial frame so subsequent
 * viewport/resize/flip updates glide smoothly without flying in from (0, 0).
 */
export function markPopoverPlaced(menu: HTMLElement): void {
  requestAnimationFrame(() => {
    if (!menu.hidden && menu.isConnected) {
      menu.dataset.folioPlaced = "1";
    }
  });
}

export function clearPopoverPlaced(menu: HTMLElement): void {
  delete menu.dataset.folioPlaced;
  delete menu.dataset.folioScrolling;
}

/**
 * Immediately settles any running FLIP bounds animation or CSS enter/exit transition on `el`
 * and its ancestor `[data-folio-popover]` containers so nested `position: fixed` popups
 * measure and anchor against the real viewport rather than a mid-transition transform.
 */
export function flushPopoverAnimations(el: HTMLElement): void {
  let cur: HTMLElement | null = el;
  while (cur) {
    if (cur.hasAttribute("data-folio-popover")) {
      activeAnimations.get(cur)?.();
      if (typeof cur.getAnimations === "function") {
        for (const anim of cur.getAnimations()) {
          try {
            anim.finish();
          } catch {
            // Ignore non-finishable CSS animations
          }
        }
      }
    }
    cur = cur.parentElement;
  }
}

const scrollTimers = new WeakMap<HTMLElement, number>();

export function markPopoverScrolling(menu: HTMLElement): void {
  menu.dataset.folioScrolling = "1";
  const prev = scrollTimers.get(menu);
  if (prev !== undefined) window.clearTimeout(prev);
  const timer = window.setTimeout(() => {
    delete menu.dataset.folioScrolling;
    scrollTimers.delete(menu);
  }, 120);
  scrollTimers.set(menu, timer);
}

/**
 * Smoothly FLIP-animates an open popover's position (x/y) and dimensions (width/height)
 * across a synchronous DOM mutation (e.g. tab switch, conditional section toggle, option
 * list update, or upward/downward flip).
 */
export function animatePopoverBounds(el: HTMLElement, mutate: () => void, durationMs = 200): void {
  if (el.hidden || !el.isConnected || prefersReducedMotion()) {
    mutate();
    return;
  }

  // Cancel any in-flight bounds animation cleanly before measuring start rect.
  activeAnimations.get(el)?.();

  const first = el.getBoundingClientRect();
  if (first.width < 1 || first.height < 1) {
    mutate();
    return;
  }

  mutate();

  const last = el.getBoundingClientRect();
  const dx = first.left - last.left;
  const dy = first.top - last.top;
  const dw = Math.abs(first.width - last.width);
  const dh = Math.abs(first.height - last.height);

  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && dw < 0.5 && dh < 0.5) {
    return;
  }

  const prevInlineWidth = el.style.width;
  const prevInlineHeight = el.style.height;
  const prevInlineOverflow = el.style.overflow;
  const prevInlineTransform = el.style.transform;
  const prevInlineTransition = el.style.transition;

  let cleaned = false;
  let fallbackTimer = 0;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.clearTimeout(fallbackTimer);
    el.removeEventListener("transitionend", onEnd);
    el.style.width = prevInlineWidth;
    el.style.height = prevInlineHeight;
    el.style.overflow = prevInlineOverflow;
    el.style.transform = prevInlineTransform;
    el.style.transition = prevInlineTransition;
    delete el.dataset.folioAnimatingBounds;
    if (activeAnimations.get(el) === cleanup) {
      activeAnimations.delete(el);
    }
  };

  const onEnd = (event: TransitionEvent) => {
    if (event.target !== el) return;
    if (
      event.propertyName === "height" ||
      event.propertyName === "width" ||
      event.propertyName === "transform"
    ) {
      cleanup();
    }
  };

  activeAnimations.set(el, cleanup);
  el.dataset.folioAnimatingBounds = "1";
  el.style.transition = "none";
  el.style.overflow = "hidden";
  if (dw >= 0.5) el.style.width = `${first.width}px`;
  if (dh >= 0.5) el.style.height = `${first.height}px`;
  if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) {
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  }

  // Force style flush so the browser commits the starting frame.
  void el.offsetHeight;

  const ease = "cubic-bezier(0.16, 1, 0.3, 1)";
  el.style.transition = [
    `width ${durationMs}ms ${ease}`,
    `height ${durationMs}ms ${ease}`,
    `transform ${durationMs}ms ${ease}`,
  ].join(", ");
  if (dw >= 0.5) el.style.width = `${last.width}px`;
  if (dh >= 0.5) el.style.height = `${last.height}px`;
  if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) {
    el.style.transform = "translate3d(0, 0, 0)";
  }

  el.addEventListener("transitionend", onEnd);
  fallbackTimer = window.setTimeout(cleanup, durationMs + 60);
}
