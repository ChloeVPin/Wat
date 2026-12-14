import { useEffect, useRef, useState } from "react";
import { SHOW_0_1_3 } from "./release";

/** 0.1.3's film once v0.1.3 is out (or previewed with ?next); the launch film before then. */
const FILM = SHOW_0_1_3 ? "/launch/wat-0.1.3.mp4" : "/launch/wat-launch.mp4";
const POSTER = SHOW_0_1_3 ? "/launch/poster-0.1.3.jpg" : "/launch/poster.jpg";
const FILM_LABEL = SHOW_0_1_3
  ? "The wat 0.1.3 film: wat if shows what a command would do before you run it, and each screen shows how wat knows."
  : "The wat launch film: a broken terminal, one hand-drawn screen, and buttons that fix it.";

/**
 * The launch film in a macOS window. Only the poster comes with the page: the
 * film itself starts once the frame is near the viewport and the page is idle,
 * so it never competes with the hero for network or the main thread. It plays
 * muted and looped, and "Play with sound" restarts it from the beginning with
 * sound. With reduced motion nothing autoplays: the poster waits for a click.
 */
export function HeroFilm() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [reduce, setReduce] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [withSound, setWithSound] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduce(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    const stage = stageRef.current;
    if (!video || !stage || reduce) return;

    let near = false;
    let done = false;
    const begin = () => {
      if (done || !near) return;
      done = true;
      const play = () =>
        video.play().catch(() => {
          /* a browser that won't autoplay keeps the poster */
        });
      const whenIdle = () => {
        if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(play, { timeout: 2500 });
        else window.setTimeout(play, 400);
      };
      if (document.readyState === "complete") whenIdle();
      else window.addEventListener("load", whenIdle, { once: true });
    };

    if (!("IntersectionObserver" in window)) {
      near = true;
      begin();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        near = true;
        observer.disconnect();
        begin();
      },
      { rootMargin: "200px" },
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, [reduce]);

  function toggleSound() {
    const video = videoRef.current;
    if (!video) return;
    if (withSound) {
      video.muted = true;
      setWithSound(false);
      return;
    }
    video.muted = false;
    try {
      video.currentTime = 0;
    } catch {
      /* no metadata yet: playback starts from the beginning anyway */
    }
    video.play().catch(() => {
      video.muted = true;
      setWithSound(false);
    });
    setWithSound(true);
  }

  return (
    <div className="video-stage" id="video-stage" ref={stageRef}>
      <div className="window">
        <div className="window-bar">
          <span className="window-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="window-title">wat</span>
          <span className="window-spacer" aria-hidden="true" />
        </div>
        <div className="window-body">
          <video
            ref={videoRef}
            className="hero-video"
            src={FILM}
            poster={POSTER}
            muted
            loop
            playsInline
            preload="none"
            aria-label={FILM_LABEL}
          />
          <button
            type="button"
            className="sound-btn"
            onClick={toggleSound}
            aria-pressed={withSound}
            aria-label={withSound ? "Mute" : "Play with sound"}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 9.5v5h3.5L13 19V5L7.5 9.5H4Z" />
              {withSound ? (
                <>
                  <path d="M16.5 8.5a5 5 0 0 1 0 7" />
                  <path d="M19 6a8.5 8.5 0 0 1 0 12" />
                </>
              ) : (
                <path d="m16.5 9 5 5m0-5-5 5" />
              )}
            </svg>
            <span className="sound-label">{withSound ? "Mute" : "Play with sound"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
