/**
 * Expressive Code semantic theme + Split Copy Button configuration helpers for Starlight Folio.
 *
 * Uses Starlight's bundled `"starlight-light"` theme as a base and replaces its TextMate
 * `settings` with Folio's single semantic CSS-variable token table (`var(--fc-*)`) via
 * `customizeTheme`. This avoids importing `@expressive-code/core` directly (preventing
 * version skew across Starlight upgrades) while cutting emitted code-block CSS size in half
 * and enabling instant 0-JS theme switching across all 12 curated Shiki palettes.
 */

import { FOLIO_SEMANTIC_TOKEN_COLORS } from "./code-themes.js";

export interface FolioExpressiveCodeConfig {
  themes?: unknown[];
  customizeTheme?: (theme: Record<string, unknown>) => unknown;
  minSyntaxHighlightingColorContrast?: number;
  useDarkModeMediaQuery?: boolean;
  themeCssSelector?: (theme: { type: string; name?: string }) => string;
  styleOverrides?: Record<string, unknown>;
  plugins?: unknown[];
  [key: string]: unknown;
}

export function buildFolioExpressiveCodeDefaults(
  userEc: FolioExpressiveCodeConfig,
  extraPlugins: unknown[]
): FolioExpressiveCodeConfig {
  const hasUserThemes = Array.isArray(userEc.themes) && userEc.themes.length > 0;
  const userPlugins = Array.isArray(userEc.plugins) ? userEc.plugins : [];

  const userStyleOverrides = (userEc.styleOverrides ?? {}) as Record<string, unknown>;
  const userFrames = (userStyleOverrides.frames ?? {}) as Record<string, unknown>;

  if (hasUserThemes) {
    // Respect explicit user-provided themes cleanly without overwriting them
    return {
      ...userEc,
      themeCssSelector:
        userEc.themeCssSelector ?? ((theme: { type: string }) => `[data-mode='${theme.type}']`),
      styleOverrides: {
        borderRadius: "var(--folio-radius-md, 8px)",
        codeFontFamily: "var(--folio-font-mono)",
        ...userStyleOverrides,
      },
      plugins: [...userPlugins, ...extraPlugins],
    };
  }

  const userCustomize = userEc.customizeTheme;

  return {
    ...userEc,
    themes: ["starlight-light"],
    minSyntaxHighlightingColorContrast: userEc.minSyntaxHighlightingColorContrast ?? 0,
    useDarkModeMediaQuery: false,
    themeCssSelector: userEc.themeCssSelector ?? (() => ":root"),
    customizeTheme(theme: Record<string, unknown>) {
      const settings = theme.settings;
      if (Array.isArray(settings)) {
        settings.splice(
          0,
          settings.length,
          ...FOLIO_SEMANTIC_TOKEN_COLORS.map(rule => ({
            ...rule,
            settings: { ...rule.settings },
          }))
        );
      }
      if (typeof userCustomize === "function") {
        return userCustomize(theme) ?? theme;
      }
      return theme;
    },
    styleOverrides: {
      borderRadius: "var(--folio-radius-md, 8px)",
      borderColor: "var(--fc-border)",
      codeFontFamily: "var(--folio-font-mono)",
      codeBackground: "var(--fc-bg)",
      codeForeground: "var(--fc-fg)",
      codeSelectionBackground: "var(--fc-selection)",
      frames: {
        editorBackground: "var(--fc-bg)",
        editorTabBarBackground: "var(--fc-header-bg)",
        editorActiveTabBackground: "var(--fc-bg)",
        editorActiveTabForeground: "var(--fc-fg)",
        editorActiveTabIndicatorTopColor: "var(--fc-accent)",
        editorTabBarBorderBottomColor: "var(--fc-border)",
        editorTabBarBorderColor: "var(--fc-border)",
        terminalBackground: "var(--fc-bg)",
        terminalTitlebarBackground: "var(--fc-header-bg)",
        terminalTitlebarForeground: "var(--fc-fg)",
        terminalTitlebarBorderBottomColor: "var(--fc-border)",
        inlineButtonBackground: "var(--fc-bg)",
        inlineButtonForeground: "var(--fc-fg)",
        inlineButtonBorder: "var(--fc-border)",
        frameBoxShadowCssValue: "none",
        ...userFrames,
      },
      ...userStyleOverrides,
    },
    plugins: [...userPlugins, ...extraPlugins],
  };
}
