/**
 * Rehype plugin: automatically wraps consecutive `layout="half"` Kit cards
 * (`GitHubCard`, `BilibiliCard`, `LinkCard`, or any HAST `.kit-card-layout.half`)
 * in an explicit CSS Grid container `<div class="folio-card-grid not-content">`.
 *
 * Works identically whether authors separate adjacent MDX cards with blank lines
 * (`mdxJsxFlowElement` siblings) or place them on consecutive lines inside a
 * single paragraph (`<p>` wrapping `mdxJsxTextElement` nodes), completely
 * eliminating `inline-block` whitespace wrap bugs.
 */

type MdxAttribute = {
  type?: string;
  name?: string;
  value?: unknown;
};

type HastNode = {
  type?: string;
  tagName?: string;
  name?: string;
  value?: string;
  attributes?: MdxAttribute[];
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

function isWhitespaceText(node: HastNode): boolean {
  return node.type === "text" && typeof node.value === "string" && node.value.trim() === "";
}

function getMdxAttrValue(node: HastNode, attrName: string): string | undefined {
  if (!Array.isArray(node.attributes)) return undefined;
  for (const attr of node.attributes) {
    if (attr.type === "mdxJsxAttribute" && attr.name === attrName) {
      if (typeof attr.value === "string") return attr.value;
      if (
        attr.value &&
        typeof attr.value === "object" &&
        "value" in attr.value &&
        typeof (attr.value as { value?: unknown }).value === "string"
      ) {
        const raw = (attr.value as { value: string }).value.trim();
        return raw.replace(/^['"]|['"]$/g, "");
      }
    }
  }
  return undefined;
}

function hasClassToken(props: Record<string, unknown> | undefined, token: string): boolean {
  const cls = props?.className;
  if (Array.isArray(cls)) return cls.includes(token);
  if (typeof cls === "string") return cls.split(/\s+/).includes(token);
  return false;
}

function isHalfCardNode(node: HastNode): boolean {
  if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
    return getMdxAttrValue(node, "layout") === "half";
  }
  if (node.type === "element") {
    if (
      hasClassToken(node.properties, "kit-card-layout") &&
      hasClassToken(node.properties, "half")
    ) {
      return true;
    }
  }
  return false;
}

function isHalfCardOnlyParagraph(node: HastNode): boolean {
  if (node.type !== "element" || node.tagName !== "p" || !Array.isArray(node.children)) {
    return false;
  }
  let count = 0;
  for (const child of node.children) {
    if (isWhitespaceText(child)) continue;
    if (isHalfCardNode(child)) {
      count += 1;
      continue;
    }
    return false;
  }
  return count > 0;
}

function isCardGridWrapper(node: HastNode): boolean {
  if (node.type === "mdxJsxFlowElement" && node.name === "CardGrid") return true;
  if (node.type === "element" && hasClassToken(node.properties, "folio-card-grid")) return true;
  return false;
}

function transformChildren(parent: HastNode): void {
  if (!Array.isArray(parent.children) || parent.children.length === 0) return;

  // Recurse into non-grid children first.
  for (const child of parent.children) {
    if (!isCardGridWrapper(child)) {
      transformChildren(child);
    }
  }

  // Skip re-wrapping inside an explicit <CardGrid> or existing .folio-card-grid.
  if (isCardGridWrapper(parent)) return;

  // Pass 1: unwrap `<p>` containers that ONLY hold `layout="half"` cards + whitespace,
  // so adjacent lines with or without blank lines become uniform siblings.
  const flattened: HastNode[] = [];
  for (const child of parent.children) {
    if (isHalfCardOnlyParagraph(child) && Array.isArray(child.children)) {
      for (const inner of child.children) {
        if (!isWhitespaceText(inner)) {
          flattened.push(inner);
        }
      }
    } else {
      flattened.push(child);
    }
  }

  // Pass 2: group consecutive runs of 2+ half-width cards (ignoring whitespace between them)
  // into `<div class="folio-card-grid not-content">`.
  const output: HastNode[] = [];
  let i = 0;
  while (i < flattened.length) {
    if (!isHalfCardNode(flattened[i])) {
      output.push(flattened[i]);
      i += 1;
      continue;
    }

    const cards: HastNode[] = [flattened[i]];
    let j = i + 1;
    let lastCardIndex = i;
    while (j < flattened.length) {
      if (isWhitespaceText(flattened[j])) {
        j += 1;
        continue;
      }
      if (isHalfCardNode(flattened[j])) {
        cards.push(flattened[j]);
        lastCardIndex = j;
        j += 1;
        continue;
      }
      break;
    }

    if (cards.length >= 2) {
      output.push({
        type: "element",
        tagName: "div",
        properties: { className: ["folio-card-grid", "not-content"] },
        children: cards,
      });
      i = lastCardIndex + 1;
    } else {
      output.push(flattened[i]);
      i += 1;
    }
  }

  parent.children = output;
}

export function rehypeCardGrid() {
  return function transform(tree: HastNode) {
    transformChildren(tree);
  };
}

export default rehypeCardGrid;
