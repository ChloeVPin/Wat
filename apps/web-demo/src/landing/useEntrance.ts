import { useEffect, useState } from "react";

/** Whether a media query matches, kept up to date. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = () => setMatches(list.matches);
    onChange();
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

/** Whether the visitor asked for less motion. */
export const useReducedMotion = () => useMedia("(prefers-reduced-motion: reduce)");

/** The hero comes in once, when its lettering is there (landing.html adds js-motion before the first paint). */
export function useEntrance() {
  useEffect(() => {
    const root = document.documentElement;
    if (!root.classList.contains("js-motion")) return;
    // The wordmark is in the hand font: wait for it (a moment at most) so it doesn't come in as
    // another font and change under the entrance.
    let raf = 0;
    let gone = false;
    const start = () => {
      if (!gone) raf = requestAnimationFrame(() => (raf = requestAnimationFrame(() => root.classList.add("is-loaded"))));
    };
    const font = document.fonts?.load('800 100px "Shantell Sans Variable"', "wat").catch(() => undefined);
    Promise.race([font, new Promise((r) => setTimeout(r, 700))]).then(start);
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
    };
  }, []);
}
