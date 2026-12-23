import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { notifier, type Note, type NotifyHost } from "./notify";

/** A desktop whose notifications do nothing until the test says what the system did with them. */
function desk(over: { supported?: boolean; inFront?: boolean; throws?: string } = {}) {
  const made: (EventEmitter & { options: unknown; shows: number })[] = [];
  const log: string[] = [];
  let bounces = 0;
  class Fake extends EventEmitter {
    static isSupported = () => over.supported ?? true;
    shows = 0;
    constructor(readonly options: unknown) {
      super();
      made.push(this);
    }
    show() {
      if (over.throws) throw new Error(over.throws);
      this.shows++;
    }
  }
  const send = notifier({ Notification: Fake as unknown as NotifyHost["Notification"], inFront: () => over.inFront ?? false, bounce: () => void bounces++, log: (line) => void log.push(line) });
  return { send, made, log, bounces: () => bounces };
}
const note = (): Note => ({ title: "✓ npm test finished in 1m 12s", body: "in ~/code/site", shown: false, refused: null });

test("a notification counts as shown when the system says so, not when it is sent; its click gets through", () => {
  const d = desk();
  const n = note();
  let clicks = 0;
  d.send(n, () => clicks++);
  assert.deepEqual(d.made[0]!.options, { title: n.title, body: n.body, silent: false });
  assert.equal(d.made[0]!.shows, 1);
  assert.deepEqual([n.shown, n.refused], [false, null], "sent, and nothing said yet");
  d.made[0]!.emit("show", {});
  assert.deepEqual([n.shown, n.refused], [true, null]);
  d.made[0]!.emit("click", {});
  assert.equal(clicks, 1);
  assert.equal(d.bounces(), 0);
});

test("one macOS refuses keeps the reason, is never called shown, and bounces the Dock icon once", () => {
  const d = desk();
  const n = note();
  d.send(n, () => assert.fail("nothing was clicked"));
  d.made[0]!.emit("failed", {}, "Notifications are not allowed for this application");
  assert.deepEqual([n.shown, n.refused], [false, "Notifications are not allowed for this application"]);
  assert.equal(d.bounces(), 1);
  assert.deepEqual(d.log, ["notification refused: Notifications are not allowed for this application"]);
});

test("refused while wat is in front: the reason is kept and nothing bounces", () => {
  const d = desk({ inFront: true });
  const n = note();
  d.send(n, () => {});
  d.made[0]!.emit("failed", {}, "");
  assert.deepEqual([n.shown, n.refused], [false, "the system gave no reason"]);
  assert.equal(d.bounces(), 0);
});

test("no notification service, or one that throws, is a refusal too, and never reaches the caller", () => {
  const none = desk({ supported: false });
  const n = note();
  none.send(n, () => {});
  assert.deepEqual([none.made.length, n.shown, n.refused, none.bounces()], [0, false, "no notification service on this desktop", 1]);
  const broken = desk({ throws: "no bus" });
  const m = note();
  broken.send(m, () => {});
  assert.deepEqual([m.shown, m.refused, broken.bounces()], [false, "no bus", 1]);
});

test("the log line says what happened and nothing of the command", () => {
  const d = desk();
  d.send(note(), () => {});
  d.made[0]!.emit("show", {});
  assert.deepEqual(d.log, ["notification shown"]);
});
