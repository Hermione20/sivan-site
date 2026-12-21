/**
 * Remark plugin: abbreviation definitions (`*[SSR]: Server-Side Rendering`)
 * transformed into accessible `<abbr title="..." tabindex="0" data-folio-abbr>`
 * nodes across prose text in both Markdown and MDX documents.
 *
 * Emits mdast nodes with `data.hName` / `data.hProperties` rather than raw
 * HTML strings so the transform works identically in `.md` and `.mdx` pipelines
 * and keeps all attribute values safely escaped.
 */

type MdastNode = {
  type?: string;
  name?: string;
  value?: string;
  url?: string;
  children?: MdastNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, unknown>;
  };
};

const ABBR_DEF_RE = /^\*\[([^\]\n]+)\]:\s*(.+?)\s*$/;
const WORD_CHAR_RE = /[A-Za-z0-9_]/;

const SKIP_TYPES = new Set([
  "code",
  "inlineCode",
  "math",
  "inlineMath",
  "html",
  "link",
  "linkReference",
  "heading",
  "definition",
  "folioAbbreviation",
  "mdxTextExpression",
  "mdxFlowExpression",
  "mdxjsEsm",
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildTermPattern(terms: string[]): RegExp {
  const branches = terms.map(term => {
    const escaped = escapeRegExp(term);
    const startBoundary = WORD_CHAR_RE.test(term[0] ?? "") ? "(?<![A-Za-z0-9_])" : "";
    const endBoundary = WORD_CHAR_RE.test(term[term.length - 1] ?? "") ? "(?![A-Za-z0-9_])" : "";
    return `${startBoundary}${escaped}${endBoundary}`;
  });
  return new RegExp(`(${branches.join("|")})`, "g");
}

/**
 * Extracts plain text from a top-level paragraph that may contain abbreviation
 * definitions (including GFM-autolinked URLs inside a definition's value).
 */
function extractDefinitionParagraphText(node: MdastNode): string | null {
  if (node.type !== "paragraph" || !Array.isArray(node.children) || node.children.length === 0) {
    return null;
  }

  let out = "";
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string") {
      out += child.value;
    } else if (child.type === "break") {
      out += "\n";
    } else if (child.type === "link" && typeof child.url === "string") {
      const inner =
        Array.isArray(child.children) &&
        child.children.every(c => c.type === "text" && typeof c.value === "string")
          ? child.children.map(c => c.value ?? "").join("")
          : child.url;
      out += inner;
    } else {
      return null;
    }
  }
  return out;
}

function shouldSkipNode(node: MdastNode): boolean {
  if (!node || !node.type) return true;
  if (SKIP_TYPES.has(node.type)) return true;
  if (
    (node.type === "mdxJsxTextElement" || node.type === "mdxJsxFlowElement") &&
    (node.name === "abbr" || node.name === "a" || node.name === "code" || node.name === "pre")
  ) {
    return true;
  }
  return false;
}

export function remarkAbbreviations() {
  return function transform(tree: MdastNode) {
    if (!Array.isArray(tree.children)) return;

    const defs = new Map<string, string>();
    const keptTop: MdastNode[] = [];

    for (const child of tree.children) {
      const plain = extractDefinitionParagraphText(child);
      if (plain !== null && plain.includes("*[")) {
        const lines = plain.split(/\r?\n/);
        const nonDefLines: string[] = [];
        let foundDef = false;
        for (const line of lines) {
          const m = line.match(ABBR_DEF_RE);
          if (m) {
            const term = m[1].trim();
            const def = m[2].trim();
            if (term && def) {
              defs.set(term, def);
              foundDef = true;
              continue;
            }
          }
          nonDefLines.push(line);
        }
        if (foundDef) {
          if (nonDefLines.length === 0) continue;
          keptTop.push({
            type: "paragraph",
            children: [{ type: "text", value: nonDefLines.join("\n") }],
          });
          continue;
        }
      }
      keptTop.push(child);
    }

    tree.children = keptTop;
    if (defs.size === 0) return;

    const terms = [...defs.keys()].sort((a, b) => b.length - a.length);
    const pattern = buildTermPattern(terms);

    function visit(node: MdastNode): void {
      if (shouldSkipNode(node)) return;
      if (!Array.isArray(node.children)) return;

      const out: MdastNode[] = [];
      for (const child of node.children) {
        if (child.type === "text" && typeof child.value === "string") {
          pattern.lastIndex = 0;
          let last = 0;
          let matched = false;
          let m: RegExpExecArray | null;
          while ((m = pattern.exec(child.value)) !== null) {
            const term = m[1];
            const title = defs.get(term);
            if (!title) continue;
            matched = true;
            if (m.index > last) {
              out.push({ type: "text", value: child.value.slice(last, m.index) });
            }
            out.push({
              type: "folioAbbreviation",
              data: {
                hName: "abbr",
                hProperties: {
                  title,
                  tabIndex: 0,
                  "data-folio-abbr": "",
                },
              },
              children: [{ type: "text", value: term }],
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

export default remarkAbbreviations;
