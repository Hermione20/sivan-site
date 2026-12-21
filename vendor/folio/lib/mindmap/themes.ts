import { getThemeLabel } from "./i18n.js";
import type { MindMapThemeId, MindMapThemeTokens } from "./types.js";

export const THEMES: Record<MindMapThemeId, MindMapThemeTokens> = {
  auto: {
    id: "auto",
    label: "Follow Site Theme",
    mode: "light",
    background: "#f4f5f6",
    gridColor: "#d1d6db",
    rootBackground: "#191c1f",
    rootColor: "#f7f8fa",
    rootBorder: "#191c1f",
    mainBackground: "#e7ebee",
    mainColor: "#191c1f",
    mainBorder: "#535c65",
    nodeColor: "#394046",
    nodeBackground: "#ffffff",
    nodeBorder: "#d1d6db",
    selectionColor: "#5064a5",
    accentColor: "#5064a5",
    relationColor: "#c2851a",
    summaryColor: "#3d9ac2",
    boundaryStroke: "#5064a5",
    boundaryFill: "rgba(80, 100, 165, 0.08)",
    panelBackground: "#edf0f2",
    panelColor: "#191c1f",
    panelBorder: "#d1d6db",
    palette: [
      "#5064a5",
      "#3d9ac2",
      "#5c9945",
      "#c2851a",
      "#d94168",
      "#9d5ec4",
      "#2e7d6b",
      "#b55d35",
    ],
  },
  classic: {
    id: "classic",
    label: "Classic Academy",
    mode: "light",
    background: "#fcfaf5",
    gridColor: "#e6e0d4",
    rootBackground: "#23324d",
    rootColor: "#fdfbf7",
    rootBorder: "#182338",
    mainBackground: "#eef2f7",
    mainColor: "#1f2a3d",
    mainBorder: "#4a628a",
    nodeColor: "#2e3540",
    nodeBackground: "#ffffff",
    nodeBorder: "#cfd6e0",
    selectionColor: "#2c5cc5",
    accentColor: "#2c5cc5",
    relationColor: "#b84a39",
    summaryColor: "#3c6e71",
    boundaryStroke: "#4a628a",
    boundaryFill: "rgba(74, 98, 138, 0.08)",
    panelBackground: "#f4f1ea",
    panelColor: "#23324d",
    panelBorder: "#dcd5c7",
    palette: [
      "#2c5cc5",
      "#b84a39",
      "#2b7a78",
      "#9a6b24",
      "#6d4c9c",
      "#3d7a47",
      "#c05621",
      "#475569",
    ],
  },
  fresh: {
    id: "fresh",
    label: "Fresh Botanical",
    mode: "light",
    background: "#f3f9f4",
    gridColor: "#d4e6d8",
    rootBackground: "#1f5e43",
    rootColor: "#f4fbf6",
    rootBorder: "#174833",
    mainBackground: "#e2f2e6",
    mainColor: "#1a4230",
    mainBorder: "#3b8763",
    nodeColor: "#254033",
    nodeBackground: "#ffffff",
    nodeBorder: "#bfd9c6",
    selectionColor: "#23865c",
    accentColor: "#23865c",
    relationColor: "#d97706",
    summaryColor: "#0d9488",
    boundaryStroke: "#3b8763",
    boundaryFill: "rgba(59, 135, 99, 0.09)",
    panelBackground: "#eaf4ec",
    panelColor: "#1a4230",
    panelBorder: "#c8e0ce",
    palette: [
      "#2d8a5b",
      "#0f9d8a",
      "#6ea832",
      "#d4882a",
      "#2c7fb8",
      "#8c6bb1",
      "#cf5c60",
      "#528c69",
    ],
  },
  business: {
    id: "business",
    label: "Business Slate",
    mode: "light",
    background: "#f6f8fb",
    gridColor: "#dde3ec",
    rootBackground: "#1b365d",
    rootColor: "#ffffff",
    rootBorder: "#122643",
    mainBackground: "#e8eff7",
    mainColor: "#1b365d",
    mainBorder: "#3b6ba5",
    nodeColor: "#2b3a4a",
    nodeBackground: "#ffffff",
    nodeBorder: "#c9d4e3",
    selectionColor: "#2563eb",
    accentColor: "#2563eb",
    relationColor: "#e11d48",
    summaryColor: "#0284c7",
    boundaryStroke: "#3b6ba5",
    boundaryFill: "rgba(59, 107, 165, 0.08)",
    panelBackground: "#eef2f7",
    panelColor: "#1b365d",
    panelBorder: "#d0dae7",
    palette: [
      "#2563eb",
      "#0284c7",
      "#0f766e",
      "#4f46e5",
      "#d97706",
      "#64748b",
      "#be123c",
      "#1d4ed8",
    ],
  },
  rainbow: {
    id: "rainbow",
    label: "Rainbow Vivid",
    mode: "light",
    background: "#ffffff",
    gridColor: "#ebedf5",
    rootBackground: "#5b21b6",
    rootColor: "#ffffff",
    rootBorder: "#4c1d95",
    mainBackground: "#f5f3ff",
    mainColor: "#311b6b",
    mainBorder: "#7c3aed",
    nodeColor: "#27272a",
    nodeBackground: "#ffffff",
    nodeBorder: "#e4e4e7",
    selectionColor: "#7c3aed",
    accentColor: "#7c3aed",
    relationColor: "#f43f5e",
    summaryColor: "#06b6d4",
    boundaryStroke: "#8b5cf6",
    boundaryFill: "rgba(139, 92, 246, 0.08)",
    panelBackground: "#fafafa",
    panelColor: "#18181b",
    panelBorder: "#e4e4e7",
    palette: [
      "#ef4444",
      "#f97316",
      "#eab308",
      "#22c55e",
      "#14b8a6",
      "#0ea5e9",
      "#6366f1",
      "#a855f7",
      "#ec4899",
      "#06b6d4",
    ],
  },
  sketch: {
    id: "sketch",
    label: "Paper Sketch",
    mode: "light",
    background: "#fbf5e8",
    gridColor: "#e6dbc6",
    rootBackground: "#2c2823",
    rootColor: "#fbf5e8",
    rootBorder: "#1c1915",
    mainBackground: "#f4ebd7",
    mainColor: "#2c2823",
    mainBorder: "#595045",
    nodeColor: "#352f28",
    nodeBackground: "#fffdf7",
    nodeBorder: "#756a5c",
    selectionColor: "#c2593f",
    accentColor: "#c2593f",
    relationColor: "#c2593f",
    summaryColor: "#467568",
    boundaryStroke: "#6e6253",
    boundaryFill: "rgba(194, 89, 63, 0.07)",
    panelBackground: "#f3ead6",
    panelColor: "#2c2823",
    panelBorder: "#d8ccb4",
    palette: [
      "#c2593f",
      "#467568",
      "#3f6184",
      "#b57c2e",
      "#7e5475",
      "#5b7a42",
      "#9e4b5b",
      "#5e5549",
    ],
    sketch: true,
  },
  night: {
    id: "night",
    label: "Night Neon",
    mode: "dark",
    background: "#13151a",
    gridColor: "#242834",
    rootBackground: "#2563eb",
    rootColor: "#f8fafc",
    rootBorder: "#60a5fa",
    mainBackground: "#1e2430",
    mainColor: "#e2e8f0",
    mainBorder: "#38bdf8",
    nodeColor: "#e2e8f0",
    nodeBackground: "#1a1e28",
    nodeBorder: "#334155",
    selectionColor: "#38bdf8",
    accentColor: "#38bdf8",
    relationColor: "#fb7185",
    summaryColor: "#34d399",
    boundaryStroke: "#38bdf8",
    boundaryFill: "rgba(56, 189, 248, 0.1)",
    panelBackground: "#1a1d24",
    panelColor: "#e2e8f0",
    panelBorder: "#2d3340",
    palette: [
      "#38bdf8",
      "#34d399",
      "#fbbf24",
      "#fb7185",
      "#a78bfa",
      "#2dd4bf",
      "#fb923c",
      "#818cf8",
      "#f472b6",
    ],
  },
};

function readCssVar(style: CSSStyleDeclaration, name: string, fallback: string): string {
  const value = style.getPropertyValue(name).trim();
  return value || fallback;
}

export function resolveThemeTokens(
  themeId: MindMapThemeId,
  el?: Element | null,
  options?: { forceLight?: boolean }
): MindMapThemeTokens {
  if (options?.forceLight && themeId === "night") {
    const preset = THEMES.classic;
    return { ...preset, label: getThemeLabel(preset.id), palette: [...preset.palette] };
  }

  if (themeId !== "auto") {
    const preset = THEMES[themeId] ?? THEMES.classic;
    return { ...preset, label: getThemeLabel(preset.id), palette: [...preset.palette] };
  }

  if (options?.forceLight) {
    const lightBase = THEMES.classic;
    return {
      ...lightBase,
      id: "auto",
      label: getThemeLabel("auto"),
      palette: [...lightBase.palette],
    };
  }

  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return { ...THEMES.auto, label: getThemeLabel("auto"), palette: [...THEMES.auto.palette] };
  }

  const target = el ?? document.documentElement;
  const style = getComputedStyle(target);
  const rootEl = document.documentElement;
  const folioThemeAttr =
    target.getAttribute("data-folio-theme") ?? rootEl.getAttribute("data-folio-theme");
  const modeAttr = target.getAttribute("data-mode") ?? rootEl.getAttribute("data-mode");
  const themeAttr = target.getAttribute("data-theme") ?? rootEl.getAttribute("data-theme");
  const mode: "light" | "dark" =
    folioThemeAttr === "dark" ||
    modeAttr === "dark" ||
    (modeAttr !== "light" && themeAttr === "dark")
      ? "dark"
      : "light";

  const isDark = mode === "dark";
  const bg = readCssVar(
    style,
    "--sl-color-bg",
    readCssVar(style, "--sl-color-black", isDark ? "#161512" : "#f4f5f6")
  );
  const fg = readCssVar(
    style,
    "--sl-color-fg",
    readCssVar(style, "--sl-color-white", isDark ? "#eeece6" : "#191c1f")
  );
  const gray1 = readCssVar(style, "--sl-color-gray-1", isDark ? "#eeece6" : "#191c1f");
  const gray2 = readCssVar(style, "--sl-color-gray-2", isDark ? "#dedbd2" : "#394046");
  const gray3 = readCssVar(style, "--sl-color-gray-3", isDark ? "#bab5a8" : "#535c65");
  const gray4 = readCssVar(style, "--sl-color-gray-4", isDark ? "#908b7e" : "#6c7884");
  const gray5 = readCssVar(style, "--sl-color-gray-5", isDark ? "#3a372f" : "#d1d6db");
  const gray6 = readCssVar(style, "--sl-color-gray-6", isDark ? "#26241f" : "#e7ebee");

  const accent = readCssVar(style, "--sl-color-accent", isDark ? "#8797c9" : "#5064a5");
  const blue = readCssVar(style, "--sl-color-blue", isDark ? "#6eb8da" : "#3d9ac2");
  const green = readCssVar(style, "--sl-color-green", isDark ? "#7db865" : "#5c9945");
  const orange = readCssVar(style, "--sl-color-orange", isDark ? "#dfab4e" : "#c2851a");
  const purple = readCssVar(style, "--sl-color-purple", isDark ? "#bd8fe0" : "#9d5ec4");
  const red = readCssVar(style, "--sl-color-red", isDark ? "#e5809d" : "#d94168");

  return {
    id: "auto",
    label: getThemeLabel("auto"),
    mode,
    background: bg,
    gridColor: gray5,
    rootBackground: accent,
    rootColor: isDark ? "#161512" : "#fbf9f4",
    rootBorder: gray1,
    mainBackground: gray6,
    mainColor: gray1,
    mainBorder: gray3,
    nodeColor: gray2,
    nodeBackground: isDark ? gray6 : bg,
    nodeBorder: gray4,
    selectionColor: accent,
    accentColor: accent,
    relationColor: orange,
    summaryColor: blue,
    boundaryStroke: accent,
    boundaryFill: isDark ? "rgba(135, 151, 201, 0.14)" : "rgba(80, 100, 165, 0.08)",
    panelBackground: gray6,
    panelColor: fg,
    panelBorder: gray5,
    palette: [
      accent,
      blue,
      green,
      orange,
      red,
      purple,
      isDark ? "#5cc9b2" : "#2c8c78",
      isDark ? "#e09060" : "#b55d35",
    ],
  };
}

export function observeSiteThemeChange(cb: () => void): () => void {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
    return () => {};
  }
  const root = document.documentElement;
  const observer = new MutationObserver(mutations => {
    for (const m of mutations) {
      if (
        m.type === "attributes" &&
        (m.attributeName === "data-theme" ||
          m.attributeName === "data-folio-theme" ||
          m.attributeName === "data-mode")
      ) {
        cb();
        break;
      }
    }
  });
  observer.observe(root, {
    attributes: true,
    attributeFilter: ["data-theme", "data-folio-theme", "data-mode"],
  });
  return () => observer.disconnect();
}
