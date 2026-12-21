/**
 * Rehype plugin: injects `decoding="async"` on all content images and `loading="lazy"`
 * starting from the second image to protect LCP on image-heavy documents.
 */

type HastNode = {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

export function rehypeImageAttrs() {
  return function transform(tree: HastNode) {
    let imgIndex = 0;

    function visit(node: HastNode): void {
      if (node.type === "element" && node.tagName === "img") {
        const props = (node.properties ??= {});
        if (props.decoding == null) props.decoding = "async";
        if (imgIndex > 0 && props.loading == null) props.loading = "lazy";
        imgIndex += 1;
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) visit(child);
      }
    }

    visit(tree);
  };
}

export default rehypeImageAttrs;
