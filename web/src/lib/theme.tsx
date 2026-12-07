import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";

import { readPreference, writePreference } from "@/lib/storage";

export type ThemeChoice = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

/** Shared with the inline script in index.html, which applies the theme before first paint. */
export const THEME_KEY = "outpace-dash:theme";
const THEME_COLORS: Record<ResolvedTheme, string> = { dark: "#0b0d12", light: "#f5f6fa" };
const LIGHT_QUERY = "(prefers-color-scheme: light)";

export function savedThemeChoice(): ThemeChoice {
  const saved = readPreference(THEME_KEY);
  return saved === "light" || saved === "system" ? saved : "dark";
}

function systemPrefersLight(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(LIGHT_QUERY).matches;
}

export function resolveTheme(choice: ThemeChoice, prefersLight: boolean): ResolvedTheme {
  if (choice === "system") return prefersLight ? "light" : "dark";
  return choice;
}

function applyTheme(theme: ResolvedTheme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.classList.toggle("dark", theme === "dark");
  // index.html has one theme-color meta per colour scheme; both follow the chosen theme.
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute("content", THEME_COLORS[theme]);
  }
}

interface ThemeState {
  choice: ThemeChoice;
  resolved: ResolvedTheme;
  setChoice: (choice: ThemeChoice) => void;
}

const ThemeContext = createContext<ThemeState | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(savedThemeChoice);
  const [prefersLight, setPrefersLight] = useState(systemPrefersLight);
  const resolved = resolveTheme(choice, prefersLight);

  useEffect(() => {
    if (choice !== "system" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(LIGHT_QUERY);
    const onChange = () => setPrefersLight(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [choice]);

  useEffect(() => applyTheme(resolved), [resolved]);

  const setChoice = useCallback((next: ThemeChoice) => {
    writePreference(THEME_KEY, next);
    setChoiceState(next);
  }, []);

  return (
    <ThemeContext.Provider value={{ choice, resolved, setChoice }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeState {
  const state = useContext(ThemeContext);
  if (!state) throw new Error("useTheme outside ThemeProvider");
  return state;
}
