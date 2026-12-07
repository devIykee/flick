/**
 * Selectable themes. The palettes live in `app/globals.css` (`:root[data-theme=…]`); this is the
 * list the settings view shows, with the colours for each swatch and the browser chrome.
 */
export const THEMES = {
  medium: { label: "medium", bg: "#faf9f6", surface: "#ffffff", accent: "#1a8917", text: "#191919" },
  "medium-dark": { label: "medium dark", bg: "#0c0c0d", surface: "#141416", accent: "#22c55e", text: "#f4f4f5" },
  night: { label: "night", bg: "#000000", surface: "#141416", accent: "#8fb5ff", text: "#f5f5f7" },
  sky: { label: "sky", bg: "#dbeeff", surface: "#ffffff", accent: "#007aff", text: "#15223b" },
  butter: { label: "butter", bg: "#fff3c4", surface: "#fffdf5", accent: "#e56a1c", text: "#241c0d" },
  paper: { label: "paper", bg: "#f2f2f7", surface: "#ffffff", accent: "#007aff", text: "#111113" },
  matcha: { label: "matcha", bg: "#08110c", surface: "#121f17", accent: "#f6e27f", text: "#eef5ef" },
} as const;

export type ThemeName = keyof typeof THEMES;
export const DEFAULT_THEME: ThemeName = "medium";

export function isThemeName(v: unknown): v is ThemeName {
  return typeof v === "string" && v in THEMES;
}

export function isDarkTheme(theme: ThemeName): boolean {
  return theme === "medium-dark" || theme === "night" || theme === "matcha";
}

/** Puts `theme` on <html> and tints the browser / iOS status bar to match. */
export function applyTheme(theme: ThemeName): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  try {
    const savedAdmin = window.localStorage.getItem("flick_admin_mode_v1");
    if (savedAdmin !== "dark" && savedAdmin !== "light") {
      root.dataset.adminMode = isDarkTheme(theme) ? "dark" : "light";
    }
  } catch {
    // Ignore storage restrictions.
  }
  if (root.dataset.adminRoute !== "1") {
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", THEMES[theme].bg));
  }
}

/**
 * Inline script for <head>: applies the saved app theme AND admin studio mode before first paint,
 * defaulting to `medium` (and inheriting dark mode on `/admin` whenever the user uses a dark app
 * theme or saved `flick_admin_mode_v1="dark"`) so neither `/` nor `/admin` ever flashes.
 */
export const THEME_BOOT_SCRIPT = `try{var s=JSON.parse(localStorage.getItem("flick_settings_v1")||"{}");var c=${JSON.stringify(
  Object.fromEntries(Object.entries(THEMES).map(([k, v]) => [k, v.bg]))
)};var t=s.theme&&c[s.theme]?s.theme:"${DEFAULT_THEME}";var r=document.documentElement;r.dataset.theme=t;var am=localStorage.getItem("flick_admin_mode_v1");var ad=am==="dark"||(am!=="light"&&(t==="medium-dark"||t==="night"||t==="matcha"));r.dataset.adminMode=ad?"dark":"light";var isAdm=location.pathname.indexOf("/admin")===0;if(isAdm)r.dataset.adminRoute="1";var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",isAdm?(ad?"#0c0c0d":"#ffffff"):c[t]);}catch(e){}`;
