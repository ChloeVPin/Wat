import { useEffect, useRef, useState } from "react";

const FILM = "/launch/wat-launch.mp4";
const POSTER = "/launch/poster.jpg";

/**
 * The launch film in a macOS window. It loads lazily (poster first), plays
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
  const [loaded, setLoaded] = useState(false);
  const [withSound, setWithSound] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduce(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  // The video waits until the frame is near the viewport: only the poster is
  // fetched with the page.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (!("IntersectionObserver" in window)) {
      setLoaded(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setLoaded(true);
        observer.disconnect();
      },
      { rootMargin: "400px" },
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !loaded || reduce) return;
    video.play().catch(() => {
      /* a browser that won't autoplay keeps the poster */
    });
  }, [loaded, reduce]);

  function toggleSound() {
    const video = videoRef.current;
    if (!video) return;
    if (withSound) {
      video.muted = true;
      setWithSound(false);
      return;
    }
    if (!loaded) setLoaded(true);
    video.muted = false;
    try {
      video.currentTime = 0;
    } catch {
      /* not loaded yet: playback starts from the beginning anyway */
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
            src={loaded ? FILM : undefined}
            poster={POSTER}
            autoPlay={!reduce}
            muted
            loop
            playsInline
            preload="none"
            aria-label="The wat launch film: a broken terminal, one hand-drawn screen, and buttons that fix it."
          />
          <button
            type="button"
            className="sound-btn"
            onClick={toggleSound}
            aria-pressed={withSound}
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
            {withSound ? "Mute" : "Play with sound"}
          </button>
        </div>
      </div>
    </div>
  );
}
