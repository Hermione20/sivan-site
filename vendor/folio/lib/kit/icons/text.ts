import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** text — lucide 风格图标 */
export const text = (o?: IconOptions) =>
  svg('<path d="M17 6.1H3"/><path d="M21 12.1H3"/><path d="M15.1 18H3"/>', o);
