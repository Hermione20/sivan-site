import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** arrowRight — lucide 风格图标 */
export const arrowRight = (o?: IconOptions) =>
  svg('<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>', o);
