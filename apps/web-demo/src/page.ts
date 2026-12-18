/** Small things about the page the demo is on (App.tsx): its theme, reduced motion, and scrolling one box. */
export type Theme = "light" | "dark";
export const systemTheme = (): Theme => (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Scrolls the nearest scrolling box (the panel) so `el` is at its top: the page itself stays where it is. */
export function scrollWithin(el: HTMLElement) {
  for (let box = el.parentElement; box; box = box.parentElement) {
    const y = getComputedStyle(box).overflowY;
    if ((y === "auto" || y === "scroll") && box.scrollHeight > box.clientHeight) {
      box.scrollTo({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - 12, behavior: reducedMotion() ? "auto" : "smooth" });
      return;
    }
  }
}
