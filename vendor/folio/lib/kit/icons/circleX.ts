import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** circleX — lucide 风格图标 */
export const circleX = (o?: IconOptions) =>
  svg('<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>', o);
