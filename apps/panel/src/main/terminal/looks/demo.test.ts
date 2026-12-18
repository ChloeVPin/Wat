// The web demo shows "Use my kitty settings" with this reader's answer written out
// (apps/web-demo/src/demo-looks.ts), since a browser can't run it: the answer has to stay the reader's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEMO_HOME, KITTY_CONF, KITTY_FILE, KITTY_LOOK } from "../../../../../web-demo/src/demo-looks";
import { DEFAULT_PREFS, THEME_IDS } from "../prefs";
import { lookPatch } from "./found";
import { readLook } from "./index";

test("the web demo's kitty settings are what this reader reads, and what it would change for them", async () => {
  const look = await readLook("kitty", { home: DEMO_HOME, platform: "darwin", env: {}, read: (f) => (f === KITTY_FILE ? KITTY_CONF : null) });
  assert.ok(look);
  assert.deepEqual({ id: look.id, name: look.name, found: look.found }, { id: KITTY_LOOK.id, name: KITTY_LOOK.name, found: KITTY_LOOK.found });
  for (const theme of THEME_IDS) assert.deepEqual(lookPatch(look.found, { ...DEFAULT_PREFS, theme }), KITTY_LOOK.patch, `with ${theme} on now`);
});
