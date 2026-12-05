"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

const KEY = "ecom-pulse-theme";
const EVENT = "ecom-pulse-theme-change";

const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
};
const snapshot = () => (document.documentElement.classList.contains("dark") ? "dark" : "light");

/** Light by default. The choice is remembered, and only applies while this page is open. */
export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, snapshot, () => "light");

  useEffect(() => {
    const root = document.documentElement;
    if (localStorage.getItem(KEY) === "dark") {
      root.classList.add("dark");
      window.dispatchEvent(new Event(EVENT));
    }
    return () => root.classList.remove("dark");
  }, []);

  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.classList.toggle("dark", next === "dark");
    localStorage.setItem(KEY, next);
    window.dispatchEvent(new Event(EVENT));
  }

  const dark = theme === "dark";
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      className="border-border hover:bg-muted inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {dark ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
      <span className="hidden sm:inline">{dark ? "Light" : "Dark"}</span>
    </button>
  );
}
