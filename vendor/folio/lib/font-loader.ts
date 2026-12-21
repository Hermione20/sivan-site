/**
 * On-demand sliced WebFont stylesheet loader and verification runtime.
 *
 * Guarantees optimal Lighthouse Performance:
 * - Zero external requests when default system CJK/Latin fonts are active.
 * - Injects sliced `cn-font-split` stylesheets only when a remote choice is active.
 * - Verifies actual glyph readiness via `document.fonts.load()` and logs an
 *   explicit console warning + sets `data-folio-font-failed-<group>` on failure.
 */

import type { FontRuntimeEntry, FontRuntimeManifest } from "./fonts.js";

const LOAD_TIMEOUT_MS = 8000;
const loadedStylesheets = new Map<string, Promise<boolean>>();

export function sanitizeFontId(
  raw: string | null | undefined,
  registry: Record<string, FontRuntimeEntry>,
  fallback: string
): string {
  if (raw && Object.hasOwn(registry, raw)) return raw;
  return fallback;
}

function injectNonBlockingStylesheet(id: string, href: string): Promise<boolean> {
  const existingPromise = loadedStylesheets.get(href);
  if (existingPromise) return existingPromise;

  const promise = new Promise<boolean>(resolve => {
    const selector = `link[data-folio-font-css="${CSS.escape(id)}"]`;
    const existing = document.head.querySelector<HTMLLinkElement>(selector);
    if (existing) {
      if (existing.dataset.folioFontLoaded === "1") {
        resolve(true);
        return;
      }
      if (existing.dataset.folioFontLoaded === "0") {
        resolve(false);
        return;
      }
      const timer = window.setTimeout(() => resolve(false), LOAD_TIMEOUT_MS);
      existing.addEventListener(
        "load",
        () => {
          window.clearTimeout(timer);
          existing.media = "all";
          existing.dataset.folioFontLoaded = "1";
          resolve(true);
        },
        { once: true }
      );
      existing.addEventListener(
        "error",
        () => {
          window.clearTimeout(timer);
          existing.dataset.folioFontLoaded = "0";
          resolve(false);
        },
        { once: true }
      );
      return;
    }

    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.crossOrigin = "anonymous";
    link.dataset.folioFontCss = id;
    // Non-render-blocking stylesheet pattern (promotes to `all` once fetched).
    link.media = "print";

    const timer = window.setTimeout(() => {
      link.dataset.folioFontLoaded = "0";
      resolve(false);
    }, LOAD_TIMEOUT_MS);

    link.addEventListener(
      "load",
      () => {
        window.clearTimeout(timer);
        link.media = "all";
        link.dataset.folioFontLoaded = "1";
        resolve(true);
      },
      { once: true }
    );
    link.addEventListener(
      "error",
      () => {
        window.clearTimeout(timer);
        link.dataset.folioFontLoaded = "0";
        resolve(false);
      },
      { once: true }
    );

    document.head.appendChild(link);
  });

  loadedStylesheets.set(href, promise);
  return promise;
}

async function verifyFaceLoaded(family: string, sampleText: string): Promise<boolean> {
  if (typeof document === "undefined" || !("fonts" in document)) return true;
  try {
    const faces = await Promise.race([
      document.fonts.load(`400 16px "${family}"`, sampleText),
      new Promise<FontFace[]>((_, reject) =>
        window.setTimeout(() => reject(new Error("timeout")), LOAD_TIMEOUT_MS)
      ),
    ]);
    return Array.isArray(faces) && faces.some(f => f.status === "loaded");
  } catch {
    return false;
  }
}

export async function ensureFontChoiceLoaded(
  group: "cjk" | "latin",
  id: string,
  manifest: FontRuntimeManifest
): Promise<boolean> {
  const registry = group === "cjk" ? manifest.cjk : manifest.latin;
  const fallback = group === "cjk" ? manifest.defaultCjk : manifest.defaultLatin;
  const validId = sanitizeFontId(id, registry, fallback);
  const entry = registry[validId];
  const root = document.documentElement;
  const failedAttr = `data-folio-font-failed-${group}`;

  if (!entry) return false;
  if (validId !== id) {
    root.setAttribute(group === "cjk" ? "data-folio-font-cjk" : "data-folio-font-latin", validId);
  }

  // System-only choices have no remote stylesheet or woff2 to fetch.
  if (!entry.stylesheet && !entry.hasWoff2) {
    root.removeAttribute(failedAttr);
    return true;
  }

  let cssOk = true;
  if (entry.stylesheet) {
    cssOk = await injectNonBlockingStylesheet(entry.id, entry.stylesheet);
  }

  let faceOk = cssOk;
  if (cssOk && entry.family) {
    // Wait a microtask so newly promoted stylesheet rules register in document.fonts.
    await new Promise(r => window.setTimeout(r, 0));
    const sample = group === "cjk" ? "永和九年中文排版测试" : "AaBbCc123";
    faceOk = await verifyFaceLoaded(entry.family, sample);
  }

  if (!faceOk) {
    root.setAttribute(failedAttr, entry.id);
    // Intentional visible diagnostic so missing/unreachable webfonts never fail silently.
    // eslint-disable-next-line no-console
    console.warn(
      `[starlight-theme-folio] Failed to load ${group.toUpperCase()} font "${entry.id}"` +
        (entry.family ? ` (${entry.family})` : "") +
        (entry.stylesheet ? ` from ${entry.stylesheet}` : "") +
        `; falling back to configured fallback stack.`
    );
    return false;
  }

  root.removeAttribute(failedAttr);
  return true;
}

export function ensureActiveFontsLoaded(manifest: FontRuntimeManifest): void {
  const root = document.documentElement;
  const cjkId = root.getAttribute("data-folio-font-cjk") || manifest.defaultCjk;
  const latinId = root.getAttribute("data-folio-font-latin") || manifest.defaultLatin;
  void ensureFontChoiceLoaded("cjk", cjkId, manifest);
  void ensureFontChoiceLoaded("latin", latinId, manifest);
}
