import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** list — lucide 风格图标 */
export const list = (o?: IconOptions) =>
  svg(
    '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
    o
  );
