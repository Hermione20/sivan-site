/**
 * Accessible click-and-keyboard image lightbox for `.sl-markdown-content img[data-folio-zoom]`.
 *
 * Sizing & interaction guarantees:
 * - Full-viewport explicit `<dialog>` stage eliminates shrink-to-fit collapse (2x2 bug)
 *   and unconstrained Chromium viewport overflow across ultra-wide, ultra-tall,
 *   vector SVG, and broken images.
 * - Three close paths: visible close button, backdrop/image click, and `Escape`.
 * - Keyboard accessible: prose images receive `tabindex="0"` and `role="button"`;
 *   opening moves focus to the close button and closing restores focus to the trigger.
 * - Locks page scroll while open and displays a readable error state on load failure.
 */

import { getFolioLabels } from "../i18n/index.js";

const PROSE_IMG_SELECTOR = ".sl-markdown-content img[data-folio-zoom]";
const MIN_INLINE_DIM = 40;

interface LightboxNodes {
  dialog: HTMLDialogElement;
  stage: HTMLDivElement;
  frame: HTMLDivElement;
  img: HTMLImageElement;
  errorBox: HTMLDivElement;
  errorText: HTMLParagraphElement;
  errorAlt: HTMLParagraphElement;
  caption: HTMLParagraphElement;
  closeBtn: HTMLButtonElement;
}

let bound = false;
let nodes: LightboxNodes | null = null;
let lastTrigger: HTMLImageElement | null = null;
let loadSeq = 0;

function isSvgSource(src: string): boolean {
  const clean = src.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  return clean.endsWith(".svg") || src.startsWith("data:image/svg+xml");
}

function isEligibleImage(img: HTMLImageElement): boolean {
  if (!img.matches(PROSE_IMG_SELECTOR)) return false;
  if (img.closest("a, .not-content")) return false;
  if (img.hasAttribute("data-no-zoom")) return false;
  // Allow broken images (naturalWidth === 0) so users see a readable fallback instead of silence.
  const rect = img.getBoundingClientRect();
  if (
    img.complete &&
    img.naturalWidth > 0 &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.width < MIN_INLINE_DIM &&
    rect.height < MIN_INLINE_DIM
  ) {
    return false;
  }
  return true;
}

function currentLabels() {
  return getFolioLabels(document.documentElement.lang || "en");
}

function ensureLightbox(): LightboxNodes {
  if (nodes && nodes.dialog.isConnected) {
    const labels = currentLabels();
    nodes.dialog.setAttribute("aria-label", labels["folio.zoom.label"]);
    nodes.closeBtn.setAttribute("aria-label", labels["folio.zoom.close"]);
    nodes.closeBtn.setAttribute("title", labels["folio.zoom.close"]);
    nodes.errorText.textContent = labels["folio.zoom.error"];
    return nodes;
  }

  const labels = currentLabels();
  const dialog = document.createElement("dialog");
  dialog.className = "folio-zoom-dialog not-content";
  dialog.setAttribute("aria-label", labels["folio.zoom.label"]);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "folio-zoom-close";
  closeBtn.setAttribute("aria-label", labels["folio.zoom.close"]);
  closeBtn.setAttribute("title", labels["folio.zoom.close"]);
  closeBtn.innerHTML =
    '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">' +
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M6 6l12 12M18 6L6 18"/></g></svg>';

  const stage = document.createElement("div");
  stage.className = "folio-zoom-stage";

  const frame = document.createElement("div");
  frame.className = "folio-zoom-frame";

  const img = document.createElement("img");
  img.className = "folio-zoom-img";
  img.alt = "";
  img.decoding = "async";

  const errorBox = document.createElement("div");
  errorBox.className = "folio-zoom-error";
  errorBox.setAttribute("role", "status");
  errorBox.hidden = true;
  errorBox.innerHTML =
    '<svg class="folio-zoom-error-icon" width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">' +
    '<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>' +
    '<path d="M12 9v4"/><path d="M12 17h.01"/></g></svg>';

  const errorText = document.createElement("p");
  errorText.className = "folio-zoom-error-text";
  errorText.textContent = labels["folio.zoom.error"];

  const errorAlt = document.createElement("p");
  errorAlt.className = "folio-zoom-error-alt";
  errorAlt.hidden = true;

  errorBox.appendChild(errorText);
  errorBox.appendChild(errorAlt);

  const caption = document.createElement("p");
  caption.className = "folio-zoom-caption";
  caption.hidden = true;

  frame.appendChild(img);
  frame.appendChild(errorBox);
  stage.appendChild(frame);
  stage.appendChild(caption);
  dialog.appendChild(closeBtn);
  dialog.appendChild(stage);

  closeBtn.addEventListener("click", () => {
    if (dialog.open) dialog.close();
  });

  // Clicking the backdrop, outer stage margin, or the zoomed image closes the modal.
  dialog.addEventListener("click", event => {
    const t = event.target;
    if (t === dialog || t === stage || t === frame || t === img) {
      if (dialog.open) dialog.close();
    }
  });

  dialog.addEventListener("close", () => {
    document.documentElement.classList.remove("folio-zoom-open");
    if (lastTrigger && lastTrigger.isConnected) {
      lastTrigger.focus({ preventScroll: true });
    }
    lastTrigger = null;
  });

  document.body.appendChild(dialog);
  nodes = { dialog, stage, frame, img, errorBox, errorText, errorAlt, caption, closeBtn };
  return nodes;
}

function showErrorState(lb: LightboxNodes, altText: string): void {
  lb.img.hidden = true;
  lb.caption.hidden = true;
  lb.errorBox.hidden = false;
  if (altText) {
    lb.errorAlt.textContent = altText;
    lb.errorAlt.hidden = false;
  } else {
    lb.errorAlt.hidden = true;
  }
}

function openLightbox(sourceImg: HTMLImageElement): void {
  const src = sourceImg.currentSrc || sourceImg.getAttribute("src") || "";
  const alt = (sourceImg.alt || "").trim();
  const lb = ensureLightbox();
  const seq = ++loadSeq;

  if (!sourceImg.hasAttribute("tabindex")) {
    sourceImg.setAttribute("tabindex", "0");
  }
  lastTrigger = sourceImg;
  lb.errorBox.hidden = true;
  lb.img.hidden = false;
  lb.img.removeAttribute("data-folio-zoom-svg");
  lb.img.style.removeProperty("--folio-zoom-ar");

  if (alt) {
    lb.caption.textContent = alt;
    lb.caption.hidden = false;
  } else {
    lb.caption.textContent = "";
    lb.caption.hidden = true;
  }

  // If the source image already failed in the document, display the error placeholder immediately.
  if (!src || (sourceImg.complete && sourceImg.naturalWidth === 0)) {
    lb.img.removeAttribute("src");
    showErrorState(lb, alt);
  } else {
    if (isSvgSource(src)) {
      lb.img.setAttribute("data-folio-zoom-svg", "1");
      const rect = sourceImg.getBoundingClientRect();
      const nw = sourceImg.naturalWidth || rect.width;
      const nh = sourceImg.naturalHeight || rect.height;
      if (nw > 0 && nh > 0) {
        lb.img.style.setProperty("--folio-zoom-ar", `${nw} / ${nh}`);
      }
    }

    lb.img.onload = () => {
      if (seq !== loadSeq) return;
      if (lb.img.naturalWidth === 0) {
        showErrorState(lb, alt);
      } else {
        lb.errorBox.hidden = true;
        lb.img.hidden = false;
      }
    };
    lb.img.onerror = () => {
      if (seq !== loadSeq) return;
      showErrorState(lb, alt);
    };

    lb.img.alt = alt;
    lb.img.src = src;
  }

  document.documentElement.classList.add("folio-zoom-open");
  if (!lb.dialog.open) {
    lb.dialog.showModal();
  }
  lb.closeBtn.focus({ preventScroll: true });
}

function enhanceZoomableImages(): void {
  const labels = currentLabels();
  const openLabel = labels["folio.zoom.open"];
  for (const img of document.querySelectorAll<HTMLImageElement>(PROSE_IMG_SELECTOR)) {
    if (!isEligibleImage(img)) {
      img.removeAttribute("data-folio-zoom-ready");
      continue;
    }
    if (img.dataset.folioZoomReady === "1") continue;
    img.dataset.folioZoomReady = "1";
    if (!img.hasAttribute("tabindex")) img.setAttribute("tabindex", "0");
    if (!img.hasAttribute("role")) img.setAttribute("role", "button");
    if (!img.hasAttribute("aria-label")) {
      const alt = (img.alt || "").trim();
      img.setAttribute("aria-label", alt ? `${openLabel}: ${alt}` : openLabel);
    }
  }
}

export function initImageZoom(): void {
  enhanceZoomableImages();
  if (bound) return;
  bound = true;

  document.addEventListener("click", event => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    if (!isEligibleImage(target)) return;
    event.preventDefault();
    openLightbox(target);
  });

  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    if (!isEligibleImage(target)) return;
    event.preventDefault();
    openLightbox(target);
  });

  document.addEventListener("astro:page-load", enhanceZoomableImages);
}
