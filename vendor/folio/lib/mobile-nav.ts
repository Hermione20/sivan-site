/**
 * Mobile (<50rem) sidebar drawer state controller and safe Popover utilities.
 *
 * Mobile navigation uses explicit `data-folio-mobile-nav="open"` + `aria-expanded`
 * rather than native Popover API / `:popover-open` / `::backdrop` to avoid:
 * 1) iOS 16 / older WebKit lacking Popover support and throwing SyntaxError on `:popover-open`;
 * 2) modern iOS WebKit top-layer `::backdrop` intercepting header toggle clicks.
 *
 * Desktop/tablet (>=50rem) hidden-sidebar layouts continue to use native Popover.
 */

export const MOBILE_NAV_ATTR = "data-folio-mobile-nav";
export const MOBILE_NAV_EVENT = "folio:mobile-nav-changed";
export const DESKTOP_MEDIA = "(min-width: 50rem)";

/** Safely checks `:popover-open` without throwing on engines that do not support Popover API. */
export function isPopoverOpen(el: Element | null): boolean {
  if (!el || typeof HTMLElement === "undefined" || !("showPopover" in HTMLElement.prototype)) {
    return false;
  }
  try {
    return el.matches(":popover-open");
  } catch {
    return false;
  }
}

export function isMobileNavOpen(doc: Document = document): boolean {
  return doc.documentElement.getAttribute(MOBILE_NAV_ATTR) === "open";
}

function closeHeaderPopovers(doc: Document): void {
  for (const menu of doc.querySelectorAll<HTMLElement>(
    "[data-folio-theme-menu], [data-folio-lang-menu], [data-folio-prefs-menu], [data-folio-font-menu], [data-answers-menu]"
  )) {
    menu.hidden = true;
  }
  for (const trigger of doc.querySelectorAll<HTMLElement>(
    "[data-folio-theme-trigger], [data-folio-lang-trigger], [data-folio-prefs-toggle], [data-folio-font-trigger], [data-answers-menu-toggle]"
  )) {
    trigger.setAttribute("aria-expanded", "false");
  }
  const answersToggle = doc.querySelector<HTMLElement>("[data-answers-toggle][aria-expanded]");
  if (answersToggle) answersToggle.setAttribute("aria-expanded", "false");
  const mobileToc = doc.getElementById("starlight__mobile-toc") as HTMLDetailsElement | null;
  if (mobileToc) mobileToc.open = false;
}

export function trapMainFrameFocus(shouldTrap: boolean, doc: Document = document): void {
  for (const el of doc.querySelectorAll<HTMLElement>(".main-frame, .sl-skip-link")) {
    el.toggleAttribute("inert", shouldTrap);
  }
}

/**
 * Synchronizes desktop (>=50rem) native Popover drawer attributes and inert focus trapping:
 * keeps `popover="auto"` only when >=50rem with `data-folio-drawer`; otherwise removes
 * `popover` and releases `.main-frame` / `.sl-skip-link` inert when mobile nav is closed.
 */
export function syncDesktopDrawerPopover(doc: Document = document): void {
  const pane = doc.getElementById("starlight__sidebar");
  const isDesktop = typeof window !== "undefined" && matchMedia(DESKTOP_MEDIA).matches;
  const needDrawer =
    Boolean(pane) &&
    isDesktop &&
    Boolean(doc.documentElement.getAttribute("data-folio-drawer")) &&
    typeof pane === "object" &&
    pane !== null &&
    "showPopover" in pane;

  if (needDrawer && pane) {
    pane.setAttribute("popover", "auto");
    return;
  }

  pane?.removeAttribute("popover");
  if (!isMobileNavOpen(doc)) {
    trapMainFrameFocus(false, doc);
  }
}

export function setMobileNavOpen(open: boolean, doc: Document = document): void {
  const isDesktop = typeof window !== "undefined" && matchMedia(DESKTOP_MEDIA).matches;
  const wasOpen = isMobileNavOpen(doc);
  const next = !isDesktop && open;

  if (next) {
    doc.documentElement.setAttribute(MOBILE_NAV_ATTR, "open");
    closeHeaderPopovers(doc);
  } else {
    doc.documentElement.removeAttribute(MOBILE_NAV_ATTR);
  }

  for (const btn of doc.querySelectorAll<HTMLButtonElement>("[data-folio-mobile-menu-toggle]")) {
    btn.setAttribute("aria-expanded", String(next));
    const openLabel = btn.dataset.labelOpen || "Menu";
    const closeLabel = btn.dataset.labelClose || "Close navigation";
    btn.setAttribute("aria-label", next ? closeLabel : openLabel);
  }

  // Desktop drawer inert is managed by StarlightSidebarPane and syncDesktopDrawerPopover;
  // mobile updates inert only while on mobile or when closing a previously open mobile nav.
  if (!isDesktop || wasOpen) {
    trapMainFrameFocus(next, doc);
  }

  if (doc === document) {
    document.dispatchEvent(
      new CustomEvent<{ open: boolean }>(MOBILE_NAV_EVENT, {
        detail: { open: next },
      })
    );
  }
}
