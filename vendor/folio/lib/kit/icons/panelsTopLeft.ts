import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** panelsTopLeft — lucide 风格图标 */
export const panelsTopLeft = (o?: IconOptions) =>
  svg('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/>', o);
