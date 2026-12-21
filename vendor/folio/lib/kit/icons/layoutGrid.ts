import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** layoutGrid — lucide 风格图标 */
export const layoutGrid = (o?: IconOptions) =>
  svg(
    '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    o
  );
