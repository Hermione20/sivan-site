import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** info — lucide 风格图标 */
export const info = (o?: IconOptions) =>
  svg('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>', o);
