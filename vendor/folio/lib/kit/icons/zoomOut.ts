import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** zoom-out — lucide 风格图标 */
export const zoomOut = (o?: IconOptions) =>
  svg(
    '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="8" x2="14" y1="11" y2="11"/>',
    o
  );
