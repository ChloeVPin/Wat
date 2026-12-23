// Every action on every screen, clicked through on the demo machine (?gallery&log), with
// assertions: the right tool runs with the right arguments, nothing changes the machine before a
// click, destructive tools ask first and name what they touch, a fix that worked says so, and a
// tool that fails (?gallery&fail-tool=<name>) is owned up to on the screen with the machine left
// as it was.
//
//   pnpm flows                     all flows
//   node evals/flows.cjs disk port only flows whose name contains one of the words
//   WAT_DEMO_URL=…                 against a running demo instead of a fresh build
//   WAT_FLOW_JOBS=4                flows at once (default: 2 per core, at most 8)
//
// A failed flow leaves a screenshot in evals/out/flows/.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { startDemo } = require("./demo-server.cjs");
const { FLOWS, Check, open, drawFlows } = require("./flows/harness.cjs");

// The flows, one file per area, in the order they run (evals/flows/).
require("./flows/fixes.cjs");
require("./flows/disk-undo.cjs");
require("./flows/screens.cjs");
require("./flows/practice.cjs");
require("./flows/panel.cjs");
require("./flows/plans.cjs");
require("./flows/demo.cjs");
require("./flows/agents.cjs");
require("./flows/runs.cjs");
require("./flows/changed.cjs");
require("./flows/palette.cjs");
require("./flows/tap.cjs");
require("./flows/terminal.cjs");
require("./flows/seventeen.cjs");
require("./flows/eighteen.cjs");
require("./flows/peek.cjs");
require("./flows/handoff.cjs");
require("./flows/landing.cjs");

const OUT = path.join(__dirname, "out/flows");
const words = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const JOBS = Math.max(1, Number(process.env.WAT_FLOW_JOBS) || Math.min(8, os.cpus().length * 2));

/* ───────────── run ───────────── */

(async () => {
  const t0 = Date.now();
  const demo = await startDemo();
  const browser = await chromium.launch();
  const results = [];
  try {
    // The gallery says which examples exist.
    const probe = await browser.newPage();
    await probe.goto(`${demo.url}/?gallery&idle`);
    const IDS = await probe.evaluate(() => window.__watGallery.ids);
    await probe.close();
    // A flow is on the screen its name starts with ("disk: …").
    for (const f of FLOWS) f.id ??= f.name.split(":")[0];
    let list = [...drawFlows(IDS), ...FLOWS];
    if (words.length) list = list.filter((f) => words.some((w) => f.name.includes(w)));
    if (!list.length) throw new Error(`no flow matches ${words.join(" ")}`);
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });

    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(JOBS, list.length) }, async () => {
        while (next < list.length) {
          const f = list[next++];
          const t = new Check();
          const started = Date.now();
          let g;
          try {
            g = await open(browser, demo.url, f.id, f.query ?? "");
            await f.fn(t, g);
            if (g.errors.length) t.ok(false, `page error: ${g.errors[0]}`);
            // Every flow, whatever it is about: no destructive tool ran without a press on a
            // confirm step. No exceptions: stopping a process asks too.
            const { calls, tools } = await g.probe();
            const destructive = new Set(tools.filter((x) => x.destructive).map((x) => x.name));
            const ran = calls.filter((c) => destructive.has(c.tool));
            t.ok(ran.length <= g.confirmed, `${ran.map((c) => c.tool).join(", ")} ran ${ran.length} time(s) after ${g.confirmed} confirmed press(es)`);
          } catch (e) {
            t.fails.push(`threw: ${e.message.split("\n")[0]}`);
          }
          if (t.fails.length && g) await g.page.screenshot({ path: path.join(OUT, `${f.name.replace(/[^\w.-]+/g, "_").slice(0, 90)}.png`) }).catch(() => {});
          await g?.close().catch(() => {});
          results.push({ name: f.name, fails: t.fails, count: t.count, ms: Date.now() - started });
          console.log(`${t.fails.length ? "FAIL" : "pass"}  ${f.name}  (${t.count} checks, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
          for (const m of t.fails) console.log(`        - ${m}`);
        }
      }),
    );

    // Coverage: every action button any screen shows is pressed by some flow above.
    if (!words.length) {
      const covered = FLOWS.flatMap((f) => f.covers);
      const missing = [];
      let seen = 0;
      await Promise.all(
        IDS.map(async (id) => {
          const g = await open(browser, demo.url, id);
          // Drawn buttons (InkBox: run buttons, Home rows, choices) and PortMap's Open links.
          const labels = await g.screen.locator("button.isolate, button[aria-label^='Open localhost']").evaluateAll((els) =>
            els.filter((e) => e.offsetParent !== null).map((e) => e.getAttribute("aria-label") || e.textContent.replace("↵", "").trim()),
          );
          // (the field guide only reads: its pages have entries to unfold, no action buttons; so does a
          // `wat if` with nothing safer to offer, what runs here in a folder that runs nothing, and what
          // changed when nothing stood out)
          const none = async (page, item) => (await g.screen.locator(`[${page}]`).count()) > 0 && !(await g.screen.locator(`[${item}]`).count());
          const reading = (await g.screen.locator("[data-wat-guide]").count()) > 0 || (await none("data-wat-if", "data-wat-if-safe")) || (await none("data-runs-here", "data-run")) || (await none("data-what-changed", "data-changed"));
          await g.close();
          seen += new Set(labels).size;
          if (!labels.length && !reading) missing.push(`${id}: no action buttons found at all (has the markup changed?)`);
          for (const l of new Set(labels)) if (!covered.some(([cid, want]) => cid === id && (want instanceof RegExp ? want.test(l) : l.startsWith(want)))) missing.push(`${id}: "${l}"`);
        }),
      );
      missing.sort();
      const name = `coverage: all ${seen} distinct action buttons on ${IDS.length} screens have a flow`;
      results.push({ name, fails: missing.map((m) => `no flow presses ${m}`), count: 1 });
      console.log(`${missing.length ? "FAIL" : "pass"}  ${name}`);
      for (const m of missing) console.log(`        - no flow presses ${m}`);
    }
  } finally {
    await browser.close();
    await demo.stop();
  }
  const failed = results.filter((r) => r.fails.length);
  const checks = results.reduce((s, r) => s + r.count, 0);
  console.log(`\nflows: ${results.length - failed.length}/${results.length} pass (${checks} checks) in ${((Date.now() - t0) / 1000).toFixed(1)}s${failed.length ? `; screenshots of failures in ${path.relative(process.cwd(), OUT)}` : ""}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(`flows: ${e.stack || e.message}`);
  process.exit(2);
});
