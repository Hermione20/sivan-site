/**
 * Shared client runtime for `.folio-code` / `[data-folio-code]` code blocks
 * (both `<CodeBlock />` Kit components and Markdown `<!-- folio-code-tabs -->` blocks).
 */

import {
  copyCodeWithMode,
  extractFolioPrePlainText,
  flashCopyButton,
  initFolioCodeCopy,
} from "./code-copy.js";

export function initCodeBlocks(): void {
  initFolioCodeCopy();
  document.querySelectorAll<HTMLElement>("[data-folio-code]:not([data-code-init])").forEach(fig => {
    fig.dataset.codeInit = "1";
    fig.addEventListener("click", event => {
      const target = event.target as HTMLElement;
      const lnBtn = target.closest<HTMLElement>("[data-folio-code-ln]");
      if (lnBtn) {
        fig.classList.toggle("folio-code-linenumbers");
        return;
      }
      const trigger = target.closest<HTMLElement>("[data-folio-code-tab]");
      if (trigger) {
        const value = trigger.dataset.value;
        if (!value) return;
        fig
          .querySelectorAll<HTMLElement>(":scope > .folio-code-header [data-folio-code-tab]")
          .forEach(t => {
            const active = t.dataset.value === value;
            t.dataset.active = active ? "true" : "false";
            t.setAttribute("aria-selected", String(active));
          });
        fig.querySelectorAll<HTMLElement>(":scope > [data-folio-code-panel]").forEach(panel => {
          panel.dataset.active = panel.dataset.value === value ? "true" : "false";
        });
        return;
      }
      const copy = target.closest<HTMLElement>("[data-folio-copy]");
      if (copy) {
        const pre =
          fig.querySelector<HTMLElement>(":scope > [data-folio-code-pre]") ??
          fig.querySelector<HTMLElement>(':scope > [data-folio-code-panel][data-active="true"]');
        if (pre) {
          void copyCodeWithMode(extractFolioPrePlainText(pre), pre).then(ok => {
            if (ok) flashCopyButton(copy);
          });
        }
      }
    });
  });
}
