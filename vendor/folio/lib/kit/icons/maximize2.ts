import { svg } from "./svg";
import type { IconOptions } from "./svg";

/** maximize-2（全屏展开）— lucide 风格图标 */
export const maximize2 = (o?: IconOptions) =>
  svg('<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>', o);
