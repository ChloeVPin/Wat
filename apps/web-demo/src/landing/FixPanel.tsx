import { useEffect, useRef, useState } from "react";

/** The demo's own panel, alone, on its recorded answer for a taken port (Gallery.tsx). */
const LIVE = "/demo?gallery&bare&id=port";
/** How long it takes to draw itself, so the picture never gives way to a half-drawn one. */
const DRAWN_MS = 1600;

/**
 * The fix for a taken port, as wat draws it, and it works: the same panel on the demo's pretend
 * machine, in a frame. A picture of it is on the page first; the panel loads once the picture is
 * near and the page is idle, and takes its place when it is drawn. If it never comes, the picture
 * stays, and leads to the demo.
 */
export function FixPanel() {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [wanted, setWanted] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el || !("IntersectionObserver" in window)) return;
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    let idle = 0;
    const load = () => setWanted(true);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        if ("requestIdleCallback" in window) idle = window.requestIdleCallback(load, { timeout: 1500 });
        else load();
      },
      { rootMargin: "400px" },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (idle) window.cancelIdleCallback(idle);
    };
  }, []);

  useEffect(() => {
    if (!wanted || ready) return;
    let drawn = 0;
    const look = window.setInterval(() => {
      const doc = frame.current?.contentDocument;
      const there = [...(doc?.querySelectorAll("button") ?? [])].some((b) => b.textContent?.startsWith("Stop it and rerun") && !b.disabled);
      if (!there) return;
      clearInterval(look);
      drawn = window.setTimeout(() => setReady(true), DRAWN_MS);
    }, 150);
    return () => {
      clearInterval(look);
      clearTimeout(drawn);
    };
  }, [wanted, ready]);

  return (
    <div className="fix-panel" ref={box} data-live={ready || undefined}>
      {!ready && (
        <a href="/demo">
          <picture>
            <source media="(max-width: 480px)" srcSet="/fix-phone.png" width={350} height={652} />
            <img
              src="/fix.png"
              width={440}
              height={652}
              loading="lazy"
              alt="wat's screen for a failed npm run dev: Port 3000 is taken. A drawing shows an old app, old-landing, asleep on the port for 3 days. Three buttons: Stop it and rerun, Use 3001 instead, Open what's on 3000. Each has its command under it."
            />
          </picture>
        </a>
      )}
      {wanted && <iframe ref={frame} src={LIVE} title="wat's screen for a taken port, working on a pretend machine" inert={!ready} />}
    </div>
  );
}
