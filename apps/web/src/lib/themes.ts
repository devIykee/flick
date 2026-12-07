/**
 * Selectable themes. The palettes live in `app/globals.css` (`:root[data-theme=…]`); this is the
 * list the settings view shows, with the colours for each swatch and the browser chrome.
 */
export const THEMES = {
  night: { label: "night", bg: "#000000", surface: "#141416", accent: "#8fb5ff", text: "#f5f5f7" },
  medium: { label: "medium", bg: "#faf9f6", surface: "#ffffff", accent: "#1a8917", text: "#191919" },
  sky: { label: "sky", bg: "#dbeeff", surface: "#ffffff", accent: "#007aff", text: "#15223b" },
  butter: { label: "butter", bg: "#fff3c4", surface: "#fffdf5", accent: "#e56a1c", text: "#241c0d" },
  paper: { label: "paper", bg: "#f2f2f7", surface: "#ffffff", accent: "#007aff", text: "#111113" },
  matcha: { label: "matcha", bg: "#08110c", surface: "#121f17", accent: "#f6e27f", text: "#eef5ef" },
} as const;

export type ThemeName = keyof typeof THEMES;

export function isThemeName(v: unknown): v is ThemeName {
  return typeof v === "string" && v in THEMES;
}

/** Puts `theme` on <html> and tints the browser / iOS status bar to match. */
export function applyTheme(theme: ThemeName): void {
  const root = document.documentElement;
  if (theme === "night") delete root.dataset.theme;
  else root.dataset.theme = theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", THEMES[theme].bg));
}

/**
 * Inline script for <head>: applies the saved theme before first paint, so a light theme never
 * flashes dark on load. Reads the same storage key as `SettingsProvider`.
 */
export const THEME_BOOT_SCRIPT = `try{var s=JSON.parse(localStorage.getItem("flick_settings_v1")||"{}");var t=s.theme;var c=${JSON.stringify(
  Object.fromEntries(Object.entries(THEMES).map(([k, v]) => [k, v.bg]))
)};if(t&&t!=="night"&&c[t]){document.documentElement.dataset.theme=t;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",c[t]);}}catch(e){}`;
