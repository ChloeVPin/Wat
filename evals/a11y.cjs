// Accessibility: axe-core on every gallery state (the panel's screens, opened the way visual.cjs
// opens them), the demo page (its window at a desk's width, the page on a phone) and the landing
// page, each light and dark. Violations are counted by rule; a serious or critical one fails.
//
//   node evals/a11y.cjs               check; exits 1 on a serious or critical violation not excepted below
//   node evals/a11y.cjs port dark     only states whose name contains one of the words
//   --verbose                         every node of every violation, not only the first few
//
//   WAT_DEMO_URL=http://127.0.0.1:5199   check a running demo instead of a fresh build
//   WAT_A11Y_JOBS=6                      pages checked at once (default: 3 per core, at most 12)
//
// Output: evals/out/a11y/report.json, every violation with the states and elements it was found on.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { startDemo } = require("./demo-server.cjs");
const { statesFor, open, LAUNCH_ARGS, LAUNCH_ENV } = require("./visual.cjs");

const OUT = path.join(__dirname, "out/a11y");
const AXE = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const args = process.argv.slice(2);
const VERBOSE = args.includes("--verbose");
const words = args.filter((a) => !a.startsWith("--"));
const JOBS = Math.max(1, Number(process.env.WAT_A11Y_JOBS) || Math.min(12, os.cpus().length * 3));
const FAIL_ON = new Set(["serious", "critical"]);
// WCAG 2.2 A and AA, and axe's best practice (landmarks, heading order, one main): the last are reported, and fail only where axe calls them serious.
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/**
 * What is known and left, each with its reason. `rule` is axe's id; `states` and `target` (a regex
 * on the state's name and on the element's selector) narrow it. Keep this short.
 */
const KNOWN = [];

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
/** The landing page has no theme of its own; it is checked with the system's either way, all of it shown at once (reduced motion). */
const pages = () =>
  ["light", "dark"].flatMap((theme) => [
    { name: `landing.desk.${theme}`, path: "/landing.html", view: DESK, theme },
    { name: `landing.phone.${theme}`, path: "/landing.html", view: PHONE, theme },
  ]);

async function openPage(browser, url, s) {
  const ctx = await browser.newContext({ viewport: s.view, colorScheme: s.theme, reducedMotion: "reduce", locale: "en-US", timezoneId: "UTC" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 300)));
  await page.goto(url + s.path, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
  return { ctx, page, errors };
}

async function axe(page) {
  await page.evaluate(AXE);
  return page.evaluate(async (values) => {
    const r = await window.axe.run(document, { runOnly: { type: "tag", values }, resultTypes: ["violations"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 240), why: (n.failureSummary ?? "").split("\n").slice(1).join(" ").trim().slice(0, 240) })) }));
  }, TAGS);
}

const known = (rule, state, target) => KNOWN.find((k) => k.rule === rule && (!k.states || k.states.test(state)) && (!k.target || k.target.test(target)));

(async () => {
  const t0 = Date.now();
  const demo = await startDemo();
  const browser = await chromium.launch({ args: LAUNCH_ARGS, env: LAUNCH_ENV });
  let failed = 0;
  try {
    const probe = await browser.newPage();
    await probe.goto(`${demo.url}/?gallery&idle`);
    const ids = await probe.evaluate(() => window.__watGallery.ids);
    await probe.close();
    // (the art sheet is a design review page: nobody reaches it from the app or the site)
    let states = [...statesFor(ids).filter((s) => !s.name.startsWith("art.")), ...pages()];
    if (words.length) states = states.filter((s) => words.some((w) => s.name.includes(w)));
    if (!states.length) throw new Error(`no state matches ${words.join(" ")}`);
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    console.log(`checking ${states.length} states with axe-core ${require("axe-core/package.json").version}, ${JOBS} at a time`);

    /** rule -> { impact, help, states: Set, nodes: n, where: [{ state, target, html, why }] } */
    const rules = new Map();
    const broken = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(JOBS, states.length) }, async () => {
        while (next < states.length) {
          const s = states[next++];
          let opened;
          try {
            opened = s.path ? await openPage(browser, demo.url, s) : await open(browser, demo.url, s, 600);
            for (const v of await axe(opened.page)) {
              const r = rules.get(v.id) ?? { impact: v.impact, help: v.help, states: new Set(), nodes: 0, excepted: 0, where: [] };
              rules.set(v.id, r);
              r.states.add(s.name);
              for (const n of v.nodes) {
                const k = known(v.id, s.name, n.target);
                r.nodes++;
                if (k) r.excepted++;
                r.where.push({ state: s.name, ...n, ...(k ? { known: k.why } : {}) });
              }
            }
          } catch (e) {
            broken.push(`${s.name}: ${e.message.split("\n")[0]}`);
          } finally {
            await opened?.ctx.close();
          }
        }
      }),
    );

    const order = { critical: 0, serious: 1, moderate: 2, minor: 3 };
    const list = [...rules.entries()].sort(([a, x], [b, y]) => order[x.impact] - order[y.impact] || y.nodes - x.nodes || a.localeCompare(b));
    fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(list.map(([id, r]) => ({ id, impact: r.impact, help: r.help, states: r.states.size, nodes: r.nodes, excepted: r.excepted, where: r.where })), null, 1));
    for (const [id, r] of list) {
      const open = r.nodes - r.excepted;
      const gate = FAIL_ON.has(r.impact) && open > 0;
      if (gate) failed += open;
      console.log(`  ${gate ? "FAIL" : FAIL_ON.has(r.impact) ? "known" : "note"}  ${r.impact.padEnd(8)} ${id.padEnd(28)} ${String(r.nodes).padStart(4)} node(s) in ${r.states.size} state(s)${r.excepted ? `, ${r.excepted} known` : ""}  ${r.help}`);
      const shown = r.where.filter((w) => !w.known);
      for (const w of VERBOSE ? shown : shown.slice(0, FAIL_ON.has(r.impact) ? 4 : 1)) console.log(`        ${w.state}  ${w.target}${w.why ? `  (${w.why})` : ""}`);
    }
    for (const k of KNOWN) console.log(`  known exception: ${k.rule}${k.target ? ` on ${k.target.source}` : ""}: ${k.why}`);
    for (const b of broken) console.log(`  could not check ${b}`);
    failed += broken.length;
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const serious = list.filter(([, r]) => FAIL_ON.has(r.impact)).reduce((n, [, r]) => n + r.nodes - r.excepted, 0);
    const lesser = list.filter(([, r]) => !FAIL_ON.has(r.impact)).reduce((n, [, r]) => n + r.nodes, 0);
    console.log(`\na11y: ${states.length - broken.length}/${states.length} states checked; ${serious} serious or critical, ${lesser} moderate or minor (${list.length} rules) in ${secs}s`);
  } finally {
    await browser.close();
    await demo.stop();
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(`a11y: ${e.stack || e.message}`);
  process.exit(2);
});
