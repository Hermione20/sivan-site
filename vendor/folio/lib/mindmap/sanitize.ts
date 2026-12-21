/**
 * Security & sanitization utilities for MindMap content, links, images,
 * MathML formulas, back URLs, and ZIP archives (`.xmind` / `.mmap`).
 */

import { unzipSync, type Unzipped } from "fflate";

const SAFE_MATHML_TAGS = new Set([
  "math",
  "semantics",
  "mrow",
  "mi",
  "mo",
  "mn",
  "ms",
  "mtext",
  "mspace",
  "msup",
  "msub",
  "msubsup",
  "mfrac",
  "msqrt",
  "mroot",
  "mover",
  "munder",
  "munderover",
  "mtable",
  "mtr",
  "mtd",
  "mstyle",
  "mpadded",
  "mphantom",
  "menclose",
  "mfenced",
  "mmultiscripts",
  "mprescripts",
  "none",
  "annotation",
  "span",
]);

const DANGEROUS_BLOCK_RE =
  /<\s*(script|iframe|object|embed|style|link|meta|base|form|foreignobject|svg)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const DANGEROUS_SELF_RE =
  /<\s*(script|iframe|object|embed|style|link|meta|base|form|foreignobject|svg|img|audio|video)\b[^>]*\/?>/gi;
const EVENT_HANDLER_ATTR_RE = /\s+on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_URI_ATTR_RE =
  /\s+(?:xlink:)?(?:href|src|action|formaction)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*')/gi;

/**
 * Sanitizes MathML/KaTeX HTML strings before embedding inside `<foreignObject>` SVG nodes.
 * Preserves KaTeX MathML tags and safe math attributes while stripping scripts, event handlers,
 * unsafe URIs, and unknown HTML tags.
 */
export function sanitizeMathMl(raw: string): string {
  if (!raw) return "";
  let cleaned = raw
    .replace(DANGEROUS_BLOCK_RE, "")
    .replace(DANGEROUS_SELF_RE, "")
    .replace(EVENT_HANDLER_ATTR_RE, "")
    .replace(DANGEROUS_URI_ATTR_RE, "");

  // Strip any tag not in the MathML / KaTeX allowlist (keeping inner text intact)
  cleaned = cleaned.replace(
    /<\/?([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g,
    (full, rawTag: string, attrs: string) => {
      const tag = rawTag.toLowerCase();
      if (!SAFE_MATHML_TAGS.has(tag)) return "";
      if (full.startsWith("</")) return `</${tag}>`;
      // Filter attributes to safe MathML presentation / aria / class / xmlns attributes
      const safeAttrs: string[] = [];
      const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(attrs)) !== null) {
        const name = m[1].toLowerCase();
        const val = m[2] ?? m[3] ?? "";
        if (name.startsWith("on") || name === "src" || name === "href" || name === "xlink:href") {
          continue;
        }
        if (name === "style" && /(?:expression|javascript:|url\s*\()/i.test(val)) {
          continue;
        }
        safeAttrs.push(`${m[1]}="${val.replace(/"/g, "&quot;")}"`);
      }
      const selfClose = full.endsWith("/>") ? " /" : "";
      return `<${tag}${safeAttrs.length ? ` ${safeAttrs.join(" ")}` : ""}${selfClose}>`;
    }
  );

  return cleaned;
}

/** Validates hyperlink URLs against a strict safe protocol whitelist. */
export function sanitizeHref(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(?:https?:\/\/|mailto:|\/(?!\/)|#)/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

/** Validates image source URLs (http/https, idb://, safe image data URLs, or same-origin root path). */
export function sanitizeImageSrc(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(?:https?:\/\/|idb:\/\/|\/(?!\/))/i.test(trimmed)) {
    return trimmed;
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

/** Validates workbench `backUrl` handoff so only same-origin http/https paths are permitted. */
export function sanitizeBackUrl(raw: string | undefined | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed || typeof window === "undefined") return "";
  try {
    const resolved = new URL(trimmed, window.location.origin);
    if (
      (resolved.protocol === "http:" || resolved.protocol === "https:") &&
      resolved.origin === window.location.origin
    ) {
      return `${resolved.pathname}${resolved.search}${resolved.hash}`;
    }
  } catch {
    // Reject malformed URLs
  }
  return "";
}

const MAX_ZIP_DECOMPRESSED_BYTES = 32 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;

/**
 * Safe wrapper around `fflate.unzipSync` that defends against ZIP bombs by enforcing
 * strict limits on total decompressed size (32 MB) and file entry count (2,000).
 */
export function safeUnzip(
  bytes: Uint8Array,
  maxTotalBytes = MAX_ZIP_DECOMPRESSED_BYTES,
  maxFiles = MAX_ZIP_ENTRIES
): Unzipped {
  let entryCount = 0;
  let declaredBytes = 0;

  const files = unzipSync(bytes, {
    filter(file) {
      entryCount += 1;
      if (entryCount > maxFiles) {
        throw new Error(`Archive exceeds maximum entry limit (${maxFiles} files).`);
      }
      if (file.originalSize > maxTotalBytes) {
        throw new Error("Archive contains an entry exceeding the safety size limit.");
      }
      declaredBytes += file.originalSize;
      if (declaredBytes > maxTotalBytes) {
        throw new Error("Archive decompressed size exceeds safety limit (32 MB).");
      }
      return true;
    },
  });

  let actualBytes = 0;
  for (const data of Object.values(files)) {
    actualBytes += data.byteLength;
    if (actualBytes > maxTotalBytes) {
      throw new Error("Archive actual decompressed size exceeds safety limit (32 MB).");
    }
  }

  return files;
}
