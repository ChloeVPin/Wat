import { useEffect } from "react";

/** The hero entrance, and the one-shot reveal of the film when it scrolls in. */
export function useEntrance() {
  useEffect(() => {
    const root = document.documentElement;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduced) {
      root.classList.remove("js-motion");
      return;
    }

    root.classList.add("js-motion");

    let rafA = 0;
    let rafB = 0;
    rafA = requestAnimationFrame(() => {
      rafB = requestAnimationFrame(() => root.classList.add("is-loaded"));
    });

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
      cancelAnimationFrame(rafA);
      cancelAnimationFrame(rafB);
      observer?.disconnect();
      root.classList.remove("js-motion", "is-loaded");
    };
  }, []);
}
