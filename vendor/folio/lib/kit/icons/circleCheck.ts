import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** circleCheck — lucide 风格图标 */
export const circleCheck = (o?: IconOptions) =>
  svg('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>', o);
