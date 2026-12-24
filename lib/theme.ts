/**
 * Theme state for rolla: follows the device preference until the player
 * chooses explicitly, remembers the choice in localStorage, and sets
 * `data-theme="light" | "dark"` on `<html>` before first paint to prevent a
 * flash of the wrong theme.
 */

export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "rolla-theme";

export function nextTheme(current: Theme): Theme {
  return current === "dark" ? "light" : "dark";
}

/**
 * Inline script placed in `<head>` so `data-theme` is applied synchronously
 * before paint. Also listens for OS colour-scheme changes while no manual
 * choice is saved.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(THEME_STORAGE_KEY)};var r=document.documentElement;var m=window.matchMedia("(prefers-color-scheme: dark)");function apply(){var s=null;try{s=localStorage.getItem(k);}catch(e){}r.dataset.theme=(s==="light"||s==="dark")?s:(m.matches?"dark":"light");}apply();if(m.addEventListener){m.addEventListener("change",apply);}}catch(e){}})();`;
