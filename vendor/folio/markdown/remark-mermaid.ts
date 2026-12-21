/**
 * Remark plugin: transforms fenced ```mermaid code blocks into `.folio-mermaid` containers
 * hydrated lazily on the client by `lib/kit/mermaid.ts`.
 */

export interface RemarkMermaidOptions {
  placeholder?: string;
}

function jsonForScript(source: string): string {
  return JSON.stringify(source).replace(/</g, "\\u003c");
}

function buildContainer(source: string, placeholder: string): string {
  return [
    '<div class="folio-mermaid not-content" data-folio-mermaid>',
    `<script type="application/json" data-folio-mermaid-src>${jsonForScript(source)}</script>`,
    '<div class="folio-mermaid-ph" role="img" aria-label="Diagram">',
    '<span class="folio-mermaid-ph-spinner" aria-hidden="true"></span>',
    `<span class="folio-mermaid-ph-text">${placeholder}</span>`,
    "</div>",
    "</div>",
  ].join("\n");
}

function transformNode(node: unknown, placeholder: string): unknown {
  if (node && typeof node === "object") {
    const n = node as Record<string, unknown>;
    if (n.type === "code" && String(n.lang ?? "").toLowerCase() === "mermaid") {
      return {
        type: "html",
        value: buildContainer(String(n.value ?? ""), placeholder),
      };
    }
    if (Array.isArray(n.children)) {
      n.children = (n.children as unknown[]).map(child => transformNode(child, placeholder));
    }
  }
  return node;
}

export function remarkMermaid(options: RemarkMermaidOptions = {}) {
  const placeholder = options.placeholder ?? "Loading diagram…";
  return function transform(tree: unknown) {
    transformNode(tree, placeholder);
  };
}

export default remarkMermaid;
