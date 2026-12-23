/**
 * One system notification, and what became of it. Both places that send one come through here: a
 * long command that ended (index.ts), and an agent waiting on you (agent-taps.ts).
 *
 * It counts as shown only once the system says so. When the system refuses (macOS does while
 * notifications aren't allowed for wat, or when it doesn't take the app's signature), the reason is
 * kept, and the Dock icon bounces once instead, which needs no permission; never while wat is in front.
 *
 * (No Electron here: index.ts hands it in.)
 */

/** What became of a notification: shown, or refused and why. Neither until the system has said. */
export type Outcome = { shown: boolean; refused: string | null };
export type Note = { title: string; body: string } & Outcome;

export type NotifyHost = {
  Notification: {
    isSupported(): boolean;
    new (options: { title: string; body: string; silent: boolean }): { on(event: string, listener: (e: unknown, why?: string) => void): unknown; show(): void };
  };
  /** whether wat is the app in front */
  inFront: () => boolean;
  /** one bounce of the Dock icon (macOS; nothing elsewhere) */
  bounce: () => void;
  log: (line: string) => void;
};

/** Sends `note` and keeps what became of it on it; `click` runs when it is clicked. */
export type SendNote = (note: Note, click: () => void) => void;

export function notifier(h: NotifyHost): SendNote {
  /** (held so a notification still on screen is not collected, and its click lost) */
  const live = new Set<object>();
  return (note, click) => {
    const refuse = (why: string) => {
      note.refused = why;
      h.log(`notification refused: ${why}`);
      if (!h.inFront()) h.bounce();
    };
    try {
      if (!h.Notification.isSupported()) return refuse("no notification service on this desktop");
      const n = new h.Notification({ title: note.title, body: note.body, silent: false });
      live.add(n);
      const done = () => live.delete(n);
      setTimeout(done, 10 * 60_000).unref();
      n.on("show", () => {
        note.shown = true;
        h.log("notification shown");
      });
      n.on("click", () => (done(), click()));
      n.on("close", done);
      n.on("failed", (_e, why) => (done(), refuse(why || "the system gave no reason")));
      n.show();
    } catch (e) {
      refuse((e as Error).message);
    }
  };
}
