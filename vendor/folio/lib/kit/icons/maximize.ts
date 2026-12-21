import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** maximize（适应宽度）— lucide 风格图标 */
export const maximize = (o?: IconOptions) =>
  svg(
    '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    o
  );
