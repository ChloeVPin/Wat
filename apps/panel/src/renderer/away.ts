/**
 * While the panel is out of sight (created hidden and kept warm, or put away), what loops on it
 * holds still: the duck's bob and blink, a pencil scribbling, a pulsing dot. Nobody sees them, and
 * every frame of theirs woke the page and the GPU many times a second while wat sat idle (the
 * docked panel is never slowed down while hidden: window.ts). What ends goes on as before, so a
 * screen drawn ahead is drawn when it is shown; the loops play on the moment the panel is back.
 */
const endless = (a: Animation) => a.effect?.getTiming().iterations === Infinity;

export function holdWhileAway(onShown: ((cb: (shown: boolean) => void) => () => void) | undefined) {
  if (!onShown) return;
  let away = false;
  // (a loop that starts while away, the duck writing a screen drawn ahead, holds still too)
  document.addEventListener(
    "animationstart",
    (e) => {
      if (!away || !(e.target instanceof Element)) return;
      for (const a of e.target.getAnimations()) if (endless(a)) a.pause();
    },
    true,
  );
  onShown((shown) => {
    away = !shown;
    for (const a of document.getAnimations()) if (endless(a)) (away ? a.pause() : a.play());
  });
}
