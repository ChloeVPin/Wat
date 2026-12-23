import { useEffect, useRef, useState } from "react";
import { InkButton } from "./InkButton";
import { FILM, FILM_STILL } from "./release";

/**
 * The launch film: a still until someone asks for it, so the page loads nothing of it and nothing
 * moves by itself. Then it plays with sound and the browser's own controls.
 */
export function HeroFilm() {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    video.current?.focus({ preventScroll: true });
    video.current?.play().catch(() => {
      /* a browser that won't play it yet leaves its own play button */
    });
  }, [playing]);

  return (
    // The scroll duck sits on its top edge, to one side, and slips down behind it.
    <div className="film" id="film" data-duck-stop="" data-duck-id="film" data-duck-at="0.84 0.16" data-duck-mood="wat">
      {playing ? (
        <video
          ref={video}
          src={FILM}
          poster={FILM_STILL}
          controls
          playsInline
          aria-label="The wat film. A duck finds an old app asleep on port 3000. After a click to confirm, the new app starts. Two timestamps explain why a second server keeps crashing. After a restart, both servers are running."
        />
      ) : (
        <>
          <img src={FILM_STILL} width={704} height={396} fetchPriority="high" alt="A terminal: npm run dev failed because port 3000 is taken, and wat is typed at the prompt under it." />
          <InkButton onClick={() => setPlaying(true)}>Play the film</InkButton>
        </>
      )}
    </div>
  );
}
