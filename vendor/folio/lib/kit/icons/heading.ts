import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** heading — lucide 风格图标 */
export const heading = (o?: IconOptions) =>
  svg('<path d="M6 12h12"/><path d="M6 20V4"/><path d="M18 20V4"/>', o);
