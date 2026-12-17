// The flows' tiny harness: flow() registers one, Check counts its checks, open() opens a screen
// on the demo machine (?gallery&log) with a probe on what ran.

const NOW = new Date("2026-12-09T10:00:00Z");
const API = "/Users/sam/code/api";

/* ───────────── a tiny harness ───────────── */

const FLOWS = [];
/** covers: [example id, button label] pairs this flow presses (checked against what screens show). */
const flow = (name, covers, fn) => {
  const f = { name, covers, fn };
  FLOWS.push(f);
  return f;
};

class Check {
  constructor() {
    this.fails = [];
    this.count = 0;
  }
  ok(cond, msg) {
    this.count++;
    if (!cond) this.fails.push(msg);
    return !!cond;
  }
  eq(got, want, msg) {
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    return this.ok(a === b, `${msg}: got ${a?.slice(0, 300)}, want ${b?.slice(0, 300)}`);
  }
  /** `got` has every key of `want` with an equal value. */
  has(got, want, msg) {
    const bad = Object.entries(want).filter(([k, v]) => JSON.stringify(got?.[k]) !== JSON.stringify(v));
    return this.ok(!bad.length, `${msg}: ${bad.map(([k, v]) => `${k} is ${JSON.stringify(got?.[k])}, want ${JSON.stringify(v)}`).join("; ")}`);
  }
}

/** One gallery page, with the demo machine's tool log and state in reach. */
async function open(browser, url, id, query = "") {
  const ctx = await browser.newContext({ viewport: { width: 468, height: 880 }, timezoneId: "UTC", locale: "en-US" });
  await ctx.clock.install({ time: NOW });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url }).catch(() => {});
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 300)));
  await page.goto(`${url}/?gallery&log&still&id=${id}${query}`);
  await page.waitForFunction(() => !!window.__watGallery?.calls || !!window.__watGallery?.machine, null, { timeout: 10_000 });
  const screen = page.locator("main [data-current]");
  // Settled: the screen's queries have answered.
  await page.waitForFunction(() => !document.querySelector('main [data-current] [aria-busy="true"]'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(250);
  const g = {
    page,
    screen,
    errors,
    close: () => ctx.close(),
    probe: () => page.evaluate(() => JSON.parse(JSON.stringify({ calls: window.__watGallery.calls ?? [], asks: window.__watGallery.asks ?? [], machine: window.__watGallery.machine ?? null, tools: window.__watGallery.tools }))),
    async calls(tool) {
      const { calls } = await g.probe();
      return tool ? calls.filter((c) => c.tool === tool) : calls;
    },
    async mutations() {
      const { calls, tools } = await g.probe();
      const m = new Set(tools.filter((t) => t.mutation).map((t) => t.name));
      return calls.filter((c) => m.has(c.tool));
    },
    async machine() {
      return (await g.probe()).machine;
    },
    async asks() {
      return (await g.probe()).asks;
    },
    /** Wait until `tool` has been called `n` times and the last of those calls has finished. */
    async settled(tool, n = 1, timeout = 10_000) {
      await page.waitForFunction(
        ([t, k]) => {
          const cs = (window.__watGallery.calls ?? []).filter((c) => c.tool === t);
          return cs.length >= k && cs[k - 1].ok !== null;
        },
        [tool, n],
        { timeout },
      );
      return (await g.calls(tool))[n - 1];
    },
    button: (name) => screen.getByRole("button", { name }),
    /** The RunButton holding the button called `name`, kept by element so it can be followed through its states. */
    async run(name) {
      const b = g.button(name).first();
      await b.waitFor({ timeout: 5000 });
      return b.locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
    },
    phase: (h) => h.getAttribute("data-phase"),
    waitPhase: (h, phase, timeout = 10_000) => page.waitForFunction(([el, p]) => el.getAttribute("data-phase") === p, [h, phase], { timeout }),
    /** Click the button inside a RunButton (its label changes as it goes, the element doesn't). */
    async press(h) {
      if ((await h.getAttribute("data-phase")) === "confirm") g.confirmed++;
      await (await h.$("button")).click();
    },
    /** Presses made on a button that was asking "are you sure?". */
    confirmed: 0,
    /** Keys that press (Enter, Space, 1-9) wait until the panel has been up a moment and typing has stopped: wait for that. */
    keysLive: () => page.waitForSelector("[data-wat-keys=live]", { timeout: 5000 }),
    /** An action key pressed on purpose: once keys are live, on its own (not in a run of keys). */
    async key(k) {
      await g.keysLive();
      await page.keyboard.press(k);
      await page.waitForTimeout(300);
    },
    text: async () => screen.innerText(),
    sees: (text) => screen.getByText(text, { exact: false }).first().isVisible().catch(() => false),
  };
  return g;
}

/** The confirm step stops a click: wait out the double-click guard before the second one. */
const beat = (g) => g.page.waitForTimeout(420);

/* ───────────── the flows ───────────── */

// Nothing on any screen runs a mutation by being drawn: only a click does. One flow per example
// the gallery has (added once its ids are known, so a new example is covered at once).
const drawFlows = (ids) =>
  ids.map((id) => ({
    name: `${id}: drawing the screen changes nothing`,
    id,
    covers: [],
    fn: async (t, g) => {
      await g.page.waitForTimeout(600);
      t.eq((await g.mutations()).map((c) => c.tool), [], "mutations before any click");
    },
  }));
/** A busy machine, on purpose: the window takes focus (the panel's keys wait 400 ms), then the page
 *  is busy past that wait, and the next key arrives before the wait's own timer runs. That key finds
 *  the wait over and redraws the panel on its way through the listeners (useWindowKey, keys.ts). */
async function busyKeys(page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    setTimeout(() => {
      const t = performance.now();
      while (performance.now() - t < 700);
    }, 0);
  });
  await page.waitForTimeout(100);
}

module.exports = { FLOWS, drawFlows, Check, open, API, beat, flow, busyKeys };
