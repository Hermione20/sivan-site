import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** arrowUpRight — lucide 风格图标 */
export const arrowUpRight = (o?: IconOptions) =>
  svg('<path d="M7 7h10v10"/><path d="M7 17 17 7"/>', o);
