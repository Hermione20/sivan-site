import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** monitor — lucide 风格图标 */
export const monitor = (o?: IconOptions) =>
  svg(
    '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
    o
  );
