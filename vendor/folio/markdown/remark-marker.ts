/**
 * Remark plugin: inline highlight syntax `==text==` and
 * `==text=={.yellow|.orange|.blue|.cyan|.green|.purple|.red|.accent|.info|.tip|.note|.caution|.warn|.danger}`.
 * Skips code blocks, inline code, and math nodes.
 */

type MdastNode = {
  type?: string;
  value?: string;
  children?: MdastNode[];
};

const VALID_VARIANTS = new Set([
  "yellow",
  "orange",
  "blue",
  "cyan",
  "green",
  "purple",
  "red",
  "accent",
  "info",
  "tip",
  "note",
  "caution",
  "warn",
  "danger",
]);
const SKIP_TYPES = new Set(["code", "inlineCode", "math", "inlineMath", "html"]);
const MARK_RE = /==([^=\n]+?)==(?:\{\.([a-z-]+)\})?/g;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function remarkMarker() {
  return function transform(tree: MdastNode) {
    function visit(node: MdastNode): void {
      if (!node || (node.type && SKIP_TYPES.has(node.type))) return;
      if (!Array.isArray(node.children)) return;

      const out: MdastNode[] = [];
      for (const child of node.children) {
        if (
          child.type === "text" &&
          typeof child.value === "string" &&
          child.value.includes("==")
        ) {
          MARK_RE.lastIndex = 0;
          let last = 0;
          let matched = false;
          let m: RegExpExecArray | null;
          while ((m = MARK_RE.exec(child.value)) !== null) {
            matched = true;
            if (m.index > last) {
              out.push({ type: "text", value: child.value.slice(last, m.index) });
            }
            const variant = m[2] && VALID_VARIANTS.has(m[2]) ? m[2] : null;
            const cls = variant ? `folio-mark folio-mark--${variant}` : "folio-mark";
            out.push({
              type: "html",
              value: `<mark class="${cls}">${escapeHtml(m[1])}</mark>`,
            });
            last = m.index + m[0].length;
          }
          if (matched) {
            if (last < child.value.length) {
              out.push({ type: "text", value: child.value.slice(last) });
            }
            continue;
          }
        }
        visit(child);
        out.push(child);
      }
      node.children = out;
    }

    visit(tree);
  };
}

export default remarkMarker;
