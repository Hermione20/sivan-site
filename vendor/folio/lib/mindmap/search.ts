import { type FolioIconName, iconHref } from "../../assets/icons/index.js";
import { detectMindMapLocale, mmText } from "./i18n.js";
import { cloneDoc, walkNodes } from "./operations.js";
import type { MindMapDocument, MindMapNode } from "./types.js";

export interface SearchMatch {
  nodeId: string;
  field: "topic" | "note";
}

export interface MindMapSearchOptions {
  host: HTMLElement;
  editable: boolean;
  getDoc: () => MindMapDocument;
  onRevealNode: (nodeId: string) => void;
  onCommitDoc?: (nextDoc: MindMapDocument, selectedIds: string[]) => void;
  onHighlightIds?: (nodeIds: string[], activeId: string | null) => void;
}

const MAX_REGEX_QUERY_LEN = 120;

function createIcon(name: FolioIconName, size = 14): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", iconHref(name));
  svg.appendChild(use);
  return svg;
}

export class MindMapSearchPanel {
  private readonly opts: MindMapSearchOptions;
  private readonly root: HTMLElement;
  private readonly queryInput: HTMLInputElement;
  private readonly replaceInput: HTMLInputElement;
  private readonly countEl: HTMLElement;
  private readonly caseBtn: HTMLButtonElement;
  private readonly regexBtn: HTMLButtonElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly replaceBtn: HTMLButtonElement;
  private readonly replaceAllBtn: HTMLButtonElement;

  private matches: SearchMatch[] = [];
  private activeIndex = -1;
  private caseSensitive = false;
  private useRegex = false;

  constructor(options: MindMapSearchOptions) {
    this.opts = options;
    const locale = detectMindMapLocale();

    this.root = document.createElement("div");
    this.root.className = "folio-mm-search-bar";
    this.root.hidden = true;
    this.root.setAttribute("role", "search");
    this.root.setAttribute("aria-label", mmText("查找与替换", "Find & replace", locale));

    const row1 = document.createElement("div");
    row1.className = "folio-mm-search-row";

    this.queryInput = document.createElement("input");
    this.queryInput.type = "search";
    this.queryInput.className = "folio-mm-input";
    this.queryInput.placeholder = mmText("查找节点或备注…", "Find node or note…", locale);
    this.queryInput.setAttribute("aria-label", mmText("查找关键词", "Search query", locale));

    this.caseBtn = document.createElement("button");
    this.caseBtn.type = "button";
    this.caseBtn.className = "folio-mm-btn folio-mm-btn--sm";
    this.caseBtn.textContent = "Aa";
    this.caseBtn.title = mmText("区分大小写", "Match case", locale);
    this.caseBtn.setAttribute("aria-pressed", "false");

    this.regexBtn = document.createElement("button");
    this.regexBtn.type = "button";
    this.regexBtn.className = "folio-mm-btn folio-mm-btn--sm";
    this.regexBtn.textContent = ".*";
    this.regexBtn.title = mmText("正则表达式", "Regular expression", locale);
    this.regexBtn.setAttribute("aria-pressed", "false");

    this.countEl = document.createElement("span");
    this.countEl.className = "folio-mm-search-count";
    this.countEl.textContent = "0 / 0";

    this.prevBtn = document.createElement("button");
    this.prevBtn.type = "button";
    this.prevBtn.className = "folio-mm-btn folio-mm-btn--sm folio-mm-btn--icon";
    this.prevBtn.title = mmText("上一条 (Shift+Enter)", "Previous (Shift+Enter)", locale);
    this.prevBtn.setAttribute("aria-label", mmText("上一条", "Previous", locale));
    this.prevBtn.appendChild(createIcon("chevron-left", 14));

    this.nextBtn = document.createElement("button");
    this.nextBtn.type = "button";
    this.nextBtn.className = "folio-mm-btn folio-mm-btn--sm folio-mm-btn--icon";
    this.nextBtn.title = mmText("下一条 (Enter)", "Next (Enter)", locale);
    this.nextBtn.setAttribute("aria-label", mmText("下一条", "Next", locale));
    const nextSvg = createIcon("chevron-left", 14);
    nextSvg.style.transform = "rotate(180deg)";
    this.nextBtn.appendChild(nextSvg);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "folio-mm-btn folio-mm-btn--sm folio-mm-btn--icon";
    closeBtn.title = mmText("关闭查找 (Esc)", "Close search (Esc)", locale);
    closeBtn.setAttribute("aria-label", mmText("关闭查找", "Close search", locale));
    closeBtn.appendChild(createIcon("close", 14));

    row1.append(
      this.queryInput,
      this.caseBtn,
      this.regexBtn,
      this.countEl,
      this.prevBtn,
      this.nextBtn,
      closeBtn
    );
    this.root.appendChild(row1);

    const row2 = document.createElement("div");
    row2.className = "folio-mm-search-row";

    this.replaceInput = document.createElement("input");
    this.replaceInput.type = "text";
    this.replaceInput.className = "folio-mm-input";
    this.replaceInput.placeholder = mmText("替换为…", "Replace with…", locale);
    this.replaceInput.setAttribute("aria-label", mmText("替换为", "Replace with", locale));

    this.replaceBtn = document.createElement("button");
    this.replaceBtn.type = "button";
    this.replaceBtn.className = "folio-mm-btn folio-mm-btn--sm";
    this.replaceBtn.textContent = mmText("替换", "Replace", locale);

    this.replaceAllBtn = document.createElement("button");
    this.replaceAllBtn.type = "button";
    this.replaceAllBtn.className = "folio-mm-btn folio-mm-btn--sm";
    this.replaceAllBtn.textContent = mmText("全部", "All", locale);

    if (this.opts.editable) {
      row2.append(this.replaceInput, this.replaceBtn, this.replaceAllBtn);
      this.root.appendChild(row2);
    }

    this.opts.host.appendChild(this.root);

    this.queryInput.addEventListener("input", () => this.refresh(true));
    this.queryInput.addEventListener("keydown", e => {
      if (e.isComposing || e.key === "Process") return;
      if (e.key === "Enter") {
        e.preventDefault();
        this.step(e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      }
    });
    this.replaceInput.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      }
    });

    this.caseBtn.addEventListener("click", () => {
      this.caseSensitive = !this.caseSensitive;
      this.caseBtn.setAttribute("aria-pressed", String(this.caseSensitive));
      this.refresh(true);
    });

    this.regexBtn.addEventListener("click", () => {
      this.useRegex = !this.useRegex;
      this.regexBtn.setAttribute("aria-pressed", String(this.useRegex));
      this.refresh(true);
    });

    this.prevBtn.addEventListener("click", () => this.step(-1));
    this.nextBtn.addEventListener("click", () => this.step(1));
    closeBtn.addEventListener("click", () => this.close());
    this.replaceBtn.addEventListener("click", () => this.replaceCurrent());
    this.replaceAllBtn.addEventListener("click", () => this.replaceAll());
  }

  public isOpen(): boolean {
    return !this.root.hidden;
  }

  public open(focusQuery = true): void {
    this.root.hidden = false;
    this.refresh(false);
    if (focusQuery) {
      this.queryInput.focus();
      this.queryInput.select();
    }
  }

  public close(): void {
    this.root.hidden = true;
    this.matches = [];
    this.activeIndex = -1;
    this.opts.onHighlightIds?.([], null);
  }

  public toggle(): void {
    if (this.isOpen()) this.close();
    else this.open();
  }

  private buildMatcher(): RegExp | null {
    const query = this.queryInput.value;
    if (!query) return null;
    try {
      const flags = this.caseSensitive ? "g" : "gi";
      if (this.useRegex) {
        if (query.length > MAX_REGEX_QUERY_LEN) return null;
        return new RegExp(query, flags);
      }
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(escaped, flags);
    } catch {
      return null;
    }
  }

  private safeReplacement(raw: string): string {
    // In plain-text mode, escape `$` so `$1`, `$&`, `$$` are inserted literally.
    return this.useRegex ? raw : raw.replace(/\$/g, "$$$$");
  }

  private testText(text: string | undefined, matcher: RegExp): boolean {
    if (!text) return false;
    matcher.lastIndex = 0;
    return matcher.test(text);
  }

  public refresh(jumpToFirst = false): void {
    const matcher = this.buildMatcher();
    const nextMatches: SearchMatch[] = [];
    if (matcher) {
      const doc = this.opts.getDoc();
      const visit = (node: MindMapNode) => {
        if (this.testText(node.topic, matcher)) {
          nextMatches.push({ nodeId: node.id, field: "topic" });
        } else if (this.testText(node.note, matcher)) {
          nextMatches.push({ nodeId: node.id, field: "note" });
        }
      };
      walkNodes(doc.root, node => {
        visit(node);
      });
      if (doc.floatingNodes) {
        for (const fn of doc.floatingNodes) {
          walkNodes(fn, node => {
            visit(node);
          });
        }
      }
    }

    this.matches = nextMatches;
    if (nextMatches.length === 0) {
      this.activeIndex = -1;
    } else if (jumpToFirst || this.activeIndex < 0) {
      this.activeIndex = 0;
    } else if (this.activeIndex >= nextMatches.length) {
      this.activeIndex = nextMatches.length - 1;
    }

    this.syncUi(jumpToFirst);
  }

  public step(delta: 1 | -1): void {
    if (this.matches.length === 0) return;
    this.activeIndex = (this.activeIndex + delta + this.matches.length) % this.matches.length;
    this.syncUi(true);
  }

  private syncUi(reveal: boolean): void {
    const total = this.matches.length;
    const current = this.activeIndex >= 0 ? this.activeIndex + 1 : 0;
    this.countEl.textContent = `${current} / ${total}`;
    const activeMatch = this.activeIndex >= 0 ? this.matches[this.activeIndex] : null;
    this.opts.onHighlightIds?.(
      this.matches.map(m => m.nodeId),
      activeMatch?.nodeId ?? null
    );
    if (reveal && activeMatch) {
      this.opts.onRevealNode(activeMatch.nodeId);
    }
  }

  private replaceInNode(node: MindMapNode, matcher: RegExp, replacement: string): boolean {
    const safeRep = this.safeReplacement(replacement);
    let changed = false;
    matcher.lastIndex = 0;
    if (matcher.test(node.topic)) {
      matcher.lastIndex = 0;
      node.topic = node.topic.replace(matcher, safeRep);
      changed = true;
    }
    if (node.note) {
      matcher.lastIndex = 0;
      if (matcher.test(node.note)) {
        matcher.lastIndex = 0;
        node.note = node.note.replace(matcher, safeRep);
        changed = true;
      }
    }
    return changed;
  }

  public replaceCurrent(): void {
    if (!this.opts.editable || !this.opts.onCommitDoc) return;
    if (this.activeIndex < 0 || this.activeIndex >= this.matches.length) return;
    const matcher = this.buildMatcher();
    if (!matcher) return;
    const match = this.matches[this.activeIndex];
    const replacement = this.replaceInput.value;
    const nextDoc = cloneDoc(this.opts.getDoc());

    let updated = false;
    const check = (node: MindMapNode) => {
      if (node.id === match.nodeId) {
        updated = this.replaceInNode(node, matcher, replacement);
        return false;
      }
    };
    walkNodes(nextDoc.root, check);
    if (!updated && nextDoc.floatingNodes) {
      for (const fn of nextDoc.floatingNodes) {
        walkNodes(fn, check);
        if (updated) break;
      }
    }

    if (updated) {
      this.opts.onCommitDoc(nextDoc, [match.nodeId]);
      this.refresh(false);
    }
  }

  public replaceAll(): void {
    if (!this.opts.editable || !this.opts.onCommitDoc) return;
    const matcher = this.buildMatcher();
    if (!matcher) return;
    const replacement = this.replaceInput.value;
    const nextDoc = cloneDoc(this.opts.getDoc());
    let changed = false;
    let firstId = nextDoc.root.id;

    const visit = (node: MindMapNode) => {
      if (this.replaceInNode(node, matcher, replacement)) {
        if (!changed) firstId = node.id;
        changed = true;
      }
    };
    walkNodes(nextDoc.root, visit);
    if (nextDoc.floatingNodes) {
      for (const fn of nextDoc.floatingNodes) {
        walkNodes(fn, visit);
      }
    }

    if (changed) {
      this.opts.onCommitDoc(nextDoc, [firstId]);
      this.refresh(false);
    }
  }

  public dispose(): void {
    this.root.remove();
  }
}
