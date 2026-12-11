import { useEffect, useRef } from "react";

/**
 * The duck, alive: the pointer leans the tile through a small spring, so it
 * follows the cursor with a little physical lag instead of snapping to it.
 */
export function LiveLogo() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

    const el = ref.current;
    if (!el) return;

    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };
    let raf = 0;

    const tick = () => {
      current.x += (target.x - current.x) * 0.12;
      current.y += (target.y - current.y) * 0.12;
      el.style.transform = `perspective(800px) rotateX(${current.y * -8}deg) rotateY(${current.x * 12}deg) translate3d(${current.x * 10}px, ${current.y * 8}px, 0)`;
      const settled =
        Math.abs(target.x - current.x) < 0.001 &&
        Math.abs(target.y - current.y) < 0.001;
      raf = settled ? 0 : requestAnimationFrame(tick);
    };

    const onMove = (event: PointerEvent) => {
      target.x = (event.clientX / window.innerWidth - 0.5) * 2;
      target.y = (event.clientY / window.innerHeight - 0.5) * 2;
      if (!raf) raf = requestAnimationFrame(tick);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
    };
  }, []);

  return (
    <div className="app-icon-live" ref={ref}>
      <div className="app-icon-tile">
        <img src="/duck.png" alt="wat app icon" draggable={false} />
      </div>
    </div>
  );
}
