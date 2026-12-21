/**
 * Question heading folding runtime (active on pages with `foldQuestionHeadings: true`).
 *
 * Wraps sibling nodes under matching headings (H2-H6) into `.folio-qfold-body` with
 * `hidden="until-found"` so Ctrl+F find-in-page and hash navigation auto-expand them.
 */

const DEFAULT_HEADING_RE = /^(?:题目|Question|Q)\s*\d+/i;
const HEADING_TAGS: Record<string, true> = { H2: true, H3: true, H4: true, H5: true, H6: true };

let hashListenerBound = false;
let clickListenerBound = false;

interface FoldEntry {
  heading: HTMLElement;
  body: HTMLElement;
}

function setExpanded(entry: FoldEntry, open: boolean): void {
  const { heading, body } = entry;
  heading.setAttribute("aria-expanded", open ? "true" : "false");
  heading.classList.toggle("is-open", open);
  if (open) body.removeAttribute("hidden");
  else body.setAttribute("hidden", "until-found");
}

function openTargetByHash(rawHash: string): void {
  if (!rawHash || rawHash === "#") return;
  let id = rawHash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // Keep raw id.
  }
  const target = document.getElementById(id);
  if (!target) return;

  const body = target.closest<HTMLElement>(".folio-qfold-body");
  if (body) {
    const heading = body.previousElementSibling;
    if (heading instanceof HTMLElement && heading.classList.contains("folio-qfold-heading")) {
      setExpanded({ heading, body }, true);
    }
    return;
  }

  if (target.classList.contains("folio-qfold-heading")) {
    const next = target.nextElementSibling;
    if (next instanceof HTMLElement && next.classList.contains("folio-qfold-body")) {
      setExpanded({ heading: target, body: next }, true);
    }
  }
}

export function initQuestionFolds(pattern: RegExp = DEFAULT_HEADING_RE): void {
  const scopes = document.querySelectorAll<HTMLElement>("[data-fold-question-headings]");
  if (scopes.length === 0) return;

  let seq = 0;
  for (const scope of scopes) {
    const container = scope.querySelector<HTMLElement>(".sl-markdown-content");
    if (!container || container.dataset.qfoldInit) continue;
    container.dataset.qfoldInit = "1";

    const headings = Array.from(container.children).filter(
      (el): el is HTMLElement =>
        HEADING_TAGS[el.tagName] === true && pattern.test((el.textContent ?? "").trim())
    );

    for (const heading of headings) {
      const level = Number(heading.tagName.slice(1));
      const bodyNodes: ChildNode[] = [];
      let cursor = heading.nextSibling;
      while (cursor) {
        if (cursor instanceof HTMLElement && HEADING_TAGS[cursor.tagName]) {
          const nextLevel = Number(cursor.tagName.slice(1));
          if (nextLevel <= level) break;
        }
        const next = cursor.nextSibling;
        bodyNodes.push(cursor);
        cursor = next;
      }
      if (bodyNodes.length === 0) continue;

      const body = document.createElement("div");
      body.className = "folio-qfold-body";
      body.id = `folio-qfold-body-${++seq}`;
      body.setAttribute("hidden", "until-found");

      const frag = document.createDocumentFragment();
      for (const node of bodyNodes) frag.appendChild(node);
      body.appendChild(frag);
      heading.after(body);

      heading.classList.add("folio-qfold-heading");
      heading.setAttribute("role", "button");
      heading.tabIndex = 0;
      heading.setAttribute("aria-expanded", "false");
      heading.setAttribute("aria-controls", body.id);

      const entry: FoldEntry = { heading, body };

      heading.addEventListener("click", e => {
        if ((e.target as HTMLElement | null)?.closest("a")) return;
        setExpanded(entry, body.hasAttribute("hidden"));
      });
      heading.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setExpanded(entry, body.hasAttribute("hidden"));
        }
      });
      body.addEventListener("beforematch", () => {
        setExpanded(entry, true);
      });
    }
  }

  if (!hashListenerBound) {
    hashListenerBound = true;
    window.addEventListener("hashchange", () => openTargetByHash(window.location.hash));
  }

  if (!clickListenerBound) {
    clickListenerBound = true;
    document.addEventListener("click", e => {
      const link = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
      if (!link) return;
      const href = link.getAttribute("href");
      if (href) openTargetByHash(href);
    });
  }

  if (window.location.hash) {
    openTargetByHash(window.location.hash);
    const id = decodeURIComponent(window.location.hash.slice(1));
    document.getElementById(id)?.scrollIntoView();
  }
}
