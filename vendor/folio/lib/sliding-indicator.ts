/**
 * Shared sliding tab indicator (.tab-glider).
 *
 * Injects an absolutely positioned `.tab-glider` inside `[data-sliding-tabs]` containers
 * that tracks the active element matched by `data-glider-active`.
 */

const READY_ATTR = "data-glider-ready";
const ACTIVE_ATTR = "data-glider-active";
const FALLBACK_ACTIVE = '[aria-checked="true"], [aria-selected="true"]';
const WATCHED_ATTRS = ["aria-checked", "aria-selected", "data-active", "class", "hidden", "style"];
const PREFS_CHANGED = "folio:prefs-changed";
const CONTAINER_REVEAL = "folio:container-reveal";
const CONTENT_UNLOCKED = "folio:content-unlocked";

interface GliderEntry {
  container: HTMLElement;
  glider: HTMLElement;
  selector: string;
  placed: boolean;
  resizeObserver: ResizeObserver;
  mutationObserver: MutationObserver;
}

const entries: GliderEntry[] = [];
let globalListenersBound = false;
let frameScheduled = false;

function isVisible(el: Element): boolean {
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
}

function firstVisibleItem(container: HTMLElement, glider: HTMLElement): HTMLElement | null {
  for (const child of Array.from(container.children) as HTMLElement[]) {
    if (child === glider) continue;
    if (isVisible(child)) return child;
  }
  return null;
}

function findActive(
  container: HTMLElement,
  glider: HTMLElement,
  selector: string
): HTMLElement | null {
  for (const el of Array.from(container.querySelectorAll<HTMLElement>(selector))) {
    if (el === glider) continue;
    if (isVisible(el)) return el;
  }
  return firstVisibleItem(container, glider);
}

function recompute(entry: GliderEntry): void {
  const { container, glider, selector } = entry;
  if (!container.isConnected) return;
  if (!isVisible(container)) {
    glider.style.opacity = "0";
    entry.placed = false;
    return;
  }
  const active = findActive(container, glider, selector);
  if (!active) {
    glider.style.opacity = "0";
    return;
  }

  const containerRect = container.getBoundingClientRect();
  const activeRect = active.getBoundingClientRect();
  const originX = containerRect.left + container.clientLeft;
  const originY = containerRect.top + container.clientTop;
  const x = activeRect.left - originX + container.scrollLeft;
  const y = activeRect.top - originY + container.scrollTop;

  if (!entry.placed) glider.style.transition = "none";
  glider.style.transform = `translate(${x}px, ${y}px)`;
  glider.style.width = `${activeRect.width}px`;
  glider.style.height = `${activeRect.height}px`;
  glider.style.opacity = "1";
  if (!entry.placed) {
    void glider.offsetWidth;
    glider.style.removeProperty("transition");
    entry.placed = true;
  }
}

function scheduleRecompute(): void {
  if (frameScheduled) return;
  frameScheduled = true;
  requestAnimationFrame(() => {
    frameScheduled = false;
    for (const entry of entries) recompute(entry);
  });
}

function bindGlobalListeners(): void {
  if (globalListenersBound) return;
  globalListenersBound = true;
  window.addEventListener("resize", scheduleRecompute, { passive: true });
  document.addEventListener(PREFS_CHANGED, scheduleRecompute);
  document.addEventListener(CONTAINER_REVEAL, scheduleRecompute);
  document.addEventListener(CONTENT_UNLOCKED, scheduleRecompute);
  document.addEventListener("toggle", scheduleRecompute, true);
}

export function initSlidingIndicators(scope: ParentNode = document): void {
  bindGlobalListeners();

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (!entries[i].container.isConnected) {
      entries[i].resizeObserver.disconnect();
      entries[i].mutationObserver.disconnect();
      entries.splice(i, 1);
    }
  }

  const containers = scope.querySelectorAll<HTMLElement>(
    `[data-sliding-tabs]:not([${READY_ATTR}])`
  );
  for (const container of containers) {
    container.setAttribute(READY_ATTR, "1");
    const selector = container.getAttribute(ACTIVE_ATTR) || FALLBACK_ACTIVE;
    const glider = document.createElement("span");
    glider.className = "tab-glider";
    glider.setAttribute("aria-hidden", "true");
    container.insertBefore(glider, container.firstChild);

    const entry: GliderEntry = {
      container,
      glider,
      selector,
      placed: false,
      resizeObserver: new ResizeObserver(scheduleRecompute),
      mutationObserver: new MutationObserver(records => {
        for (const record of records) {
          if (record.target === glider) continue;
          scheduleRecompute();
          return;
        }
      }),
    };
    entry.resizeObserver.observe(container);
    entry.mutationObserver.observe(container, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: WATCHED_ATTRS,
    });
    entries.push(entry);
  }

  scheduleRecompute();
}
