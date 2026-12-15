import { useEffect, useState } from "react";

const REDUCE = "(prefers-reduced-motion: reduce)";

/** Whether the visitor asked for less motion, kept up to date. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia(REDUCE).matches);
  useEffect(() => {
    const query = window.matchMedia(REDUCE);
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/** The hero entrance, and the one-shot reveal of the film when it scrolls in. */
export function useEntrance() {
  useEffect(() => {
    const root = document.documentElement;
    const reduced = window.matchMedia(REDUCE).matches;

    if (reduced) {
      root.classList.remove("js-motion");
      return;
    }

    root.classList.add("js-motion");

    // The wordmark is in the hand font: wait for it (a moment at most) so it doesn't come in as
    // another font and change under the entrance.
    let rafA = 0;
    let rafB = 0;
    let gone = false;
    const start = () => {
      if (gone) return;
      rafA = requestAnimationFrame(() => {
        rafB = requestAnimationFrame(() => root.classList.add("is-loaded"));
      });
    };
    const font = document.fonts?.load('800 100px "Shantell Sans Variable"', "wat").catch(() => undefined);
    Promise.race([font, new Promise((r) => setTimeout(r, 700))]).then(start);

    let observer: IntersectionObserver | undefined;
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(
        (entries, obs) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            (entry.target as HTMLElement).classList.add("is-in");
            obs.unobserve(entry.target);
          }
        },
        { threshold: 0.15 },
      );
      const stage = document.getElementById("video-stage");
      if (stage) observer.observe(stage);
    } else {
      document.getElementById("video-stage")?.classList.add("is-in");
    }

    return () => {
      gone = true;
      cancelAnimationFrame(rafA);
      cancelAnimationFrame(rafB);
      observer?.disconnect();
      root.classList.remove("js-motion", "is-loaded");
    };
  }, []);
}
