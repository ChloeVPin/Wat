import { useEffect, useRef, useState } from "react";
import { SHOW_0_1_3, SHOW_0_1_5, SHOW_0_1_6, SHOW_0_1_7, SHOW_0_1_8 } from "./release";

/** The newest film that is out (or previewed with ?next): 0.1.8's (from 0.1.0 to 0.1.8), 0.1.7's, 0.1.6's, 0.1.5's, 0.1.3's, then the launch film. */
const FILM = SHOW_0_1_8 ? "/launch/wat-0.1.8.mp4" : SHOW_0_1_7 ? "/launch/wat-0.1.7.mp4" : SHOW_0_1_6 ? "/launch/wat-0.1.6.mp4" : SHOW_0_1_5 ? "/launch/wat-0.1.5.mp4" : SHOW_0_1_3 ? "/launch/wat-0.1.3.mp4" : "/launch/wat-launch.mp4";
const POSTER = SHOW_0_1_8 ? "/launch/poster-0.1.8.jpg" : SHOW_0_1_7 ? "/launch/poster-0.1.7.jpg" : SHOW_0_1_6 ? "/launch/poster-0.1.6.jpg" : SHOW_0_1_5 ? "/launch/poster-0.1.5.jpg" : SHOW_0_1_3 ? "/launch/poster-0.1.3.jpg" : "/launch/poster.jpg";
const FILM_LABEL = SHOW_0_1_8
  ? "The wat film from 0.1.0 to 0.1.8: one line for each release over its own footage, from typing wat when something breaks to the card that says what happened while you were away."
  : SHOW_0_1_7
  ? "The wat 0.1.7 film: lines selected in a running dev server are asked about on their own, and when the fix works the duck hops. Then find in the terminal and a tab that comes back after a restart."
  : SHOW_0_1_6
    ? "The wat 0.1.6 film: Claude Code finishes in another tab, wat shows the 3 of its changes worth a look, and one file is put back. Then split panes, a dropped file and a reopened tab."
    : SHOW_0_1_5
      ? "The wat 0.1.5 film: a repo is cloned in wat's terminal, the duck finds 4 things in it that run on their own, and one is turned off."
      : SHOW_0_1_3
        ? "The wat 0.1.3 film: wat if shows what a command would do before you run it, and each screen shows how wat knows."
        : "The wat launch film: a broken terminal, one hand-drawn screen, and buttons that fix it.";

/**
 * The launch film, on its own: no window around it. Only the poster comes with the page: the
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
    // The scroll duck sits on its top edge, to one side, and slips down behind it.
    <div className="video-stage" id="video-stage" ref={stageRef} data-duck-stop="" data-duck-id="film" data-duck-at="0.84 0.16" data-duck-mood="wat">
      <div className="film">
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
  );
}
