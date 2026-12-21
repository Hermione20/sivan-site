/**
 * Bilingual EN / ZH copy helper for the MindMap viewer, workbench editor,
 * panels, shortcuts dialog, and offline interactive HTML export.
 */

import {
  STRUCTURE_OPTIONS,
  THEME_OPTIONS,
  type MindMapStructure,
  type MindMapThemeId,
} from "./types.js";

export type MindMapLocale = "en" | "zh";

export function detectMindMapLocale(explicit?: string): MindMapLocale {
  const raw =
    explicit ?? (typeof document !== "undefined" ? document.documentElement.lang : "") ?? "";
  return raw.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function getLocalizedStructureOptions(
  locale: MindMapLocale = detectMindMapLocale()
): Array<{ value: MindMapStructure; label: string }> {
  return STRUCTURE_OPTIONS.map(o => ({
    value: o.value,
    label: locale === "zh" ? o.label : o.enLabel,
  }));
}

export function getLocalizedThemeOptions(
  locale: MindMapLocale = detectMindMapLocale()
): Array<{ value: MindMapThemeId; label: string }> {
  return THEME_OPTIONS.map(o => ({
    value: o.value,
    label: locale === "zh" ? o.label : o.enLabel,
  }));
}

export function getStructureLabel(
  structure: MindMapStructure,
  locale: MindMapLocale = detectMindMapLocale()
): string {
  const found = STRUCTURE_OPTIONS.find(o => o.value === structure);
  if (!found) return structure;
  return locale === "zh" ? found.label : found.enLabel;
}

export function getThemeLabel(
  theme: MindMapThemeId,
  locale: MindMapLocale = detectMindMapLocale()
): string {
  const found = THEME_OPTIONS.find(o => o.value === theme);
  if (!found) return theme;
  return locale === "zh" ? found.label : found.enLabel;
}

export function mmText(
  zh: string,
  en: string,
  locale: MindMapLocale = detectMindMapLocale()
): string {
  return locale === "zh" ? zh : en;
}
