/**
 * Rehype plugin: marks prose images with `data-folio-zoom="1"` so clicking or
 * keyboard activation opens the accessible lightbox.
 *
 * Automatically skips images inside links, `.not-content`, with `data-no-zoom`,
 * decorative icons (`aria-hidden="true"` / `role="presentation"`), or tiny
 * explicit inline icons (`width <= 32` and `height <= 32`).
 */

type HastNode = {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

function hasNotContent(props?: Record<string, unknown>): boolean {
  const cls = props?.className;
  if (Array.isArray(cls)) return cls.includes("not-content");
  if (typeof cls === "string") return cls.split(/\s+/).includes("not-content");
  return false;
}

function isTinyInlineIcon(props: Record<string, unknown>): boolean {
  if (props["aria-hidden"] === "true" || props.ariaHidden === "true" || props.ariaHidden === true) {
    return true;
  }
  if (props.role === "presentation" || props.role === "none") {
    return true;
  }
  const w = Number(props.width);
  const h = Number(props.height);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && w <= 32 && h <= 32) {
    return true;
  }
  return false;
}

export function rehypeImageZoom() {
  return function transform(tree: HastNode) {
    function visit(node: HastNode, skip: boolean): void {
      const nextSkip =
        skip ||
        (node.type === "element" && (node.tagName === "a" || hasNotContent(node.properties)));

      if (!nextSkip && node.type === "element" && node.tagName === "img") {
        const props = (node.properties ??= {});
        if (props.dataNoZoom == null && props["data-no-zoom"] == null && !isTinyInlineIcon(props)) {
          props["data-folio-zoom"] = "1";
        }
      }

      if (Array.isArray(node.children)) {
        for (const child of node.children) visit(child, nextSkip);
      }
    }

    visit(tree, false);
  };
}

export default rehypeImageZoom;
