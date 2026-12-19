// End-to-end for 0.1.8's While you were away: the real Electron app with wat's terminal open, a
// real shell. A break can't be waited out here, so it is said to have started ten minutes ago
// (__watAway, terminal/away-watch.ts); a job finishes and a command fails meanwhile. Back, with
// wat's terminal in front, one card opens in the panel beside it without taking the keys; its fix
// button opens the failure's fix in the card's place. A quiet break, or the switch off: no card.
// e2e-tier2.cjs runs it after e2e-restore.cjs; alone:
//
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a node evals/e2e-tier2.cjs --only=away
const fs = require("node:fs");
const path = require("node:path");
const { opener, until, sleep } = require("./e2e-open.cjs");

module.exports = async function away(ctx) {
  const { launch, check, tmp, env, mockPort, SHOTS, lendKeychains, only = null } = ctx;
  if (only && !only.includes("away")) return;
  const scale = Number(process.env.WAT_E2E_SCALE) || 1;
  const open = opener({ launch, tmp, env, mockPort, scale, lendKeychains });
  const shot = async (page, name) => page?.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
  const ended = (h, command) => until(async () => (await h.state()).sessions[0]?.entries?.find((e) => e.command === command && e.exitCode !== null), 15000);
  const card = (h) => h.app.evaluate(() => globalThis.__watAway.card());
  const typing = (h) => h.term.evaluate(() => document.activeElement?.classList.contains("xterm-helper-textarea") ?? false);

  for (const run of ["on", "quiet", "off"]) {
    const home = path.join(tmp, `away-${run}-home`);
    const site = path.join(home, "code", "site");
    fs.mkdirSync(site, { recursive: true });
    const h = await open(`away-${run}`, { cwd: site, home, config: { notifyAfterSec: 1, ...(run === "off" ? { away: false } : {}) } });
    try {
      await h.atPrompt();
      await h.app.evaluate(() => globalThis.__watAway.leave(10 * 60_000));
      await h.key("sleep 2 && echo built");
      await ended(h, "sleep 2 && echo built");
      await h.atPrompt();
      if (run !== "quiet") {
        await h.key("cat ./missing-config.json");
        await ended(h, "cat ./missing-config.json");
        await h.atPrompt();
      }
      await h.term.evaluate(() => window.__watTerm.term.focus());
      await sleep(300);
      await h.app.evaluate(() => globalThis.__watAway.back());
      const c = await until(() => card(h), run === "on" ? 6000 : 2000);
      const st = await h.state();
      if (run === "quiet") {
        check("away: a break where one job finished and nothing needs you shows no card", !c && !st.dock.open, JSON.stringify(c));
        continue;
      }
      if (run === "off") {
        check("away: with Settings' switch off, no card", !c && !st.dock.open, JSON.stringify(c));
        continue;
      }
      const rows = c?.rows ?? [];
      check(
        "away: back from a break, one card: the failure first with its fix, then the job that finished",
        rows.length === 2 && rows[0].title === "cat ./missing-config.json failed" && rows[0].button === "fix" && rows[1].title === "sleep 2 && echo built finished" && /^Gone 10 min\. One thing needs you, and 1 job finished\.$/.test(c.lede),
        JSON.stringify(c),
      );
      const dock = await h.dock();
      const shown = await dock?.waitForSelector("[data-wat-away]", { timeout: 5000 }).then(() => true, () => false);
      check("away: it opens in the panel beside the terminal, and the keys stay in the terminal", !!shown && (await h.state()).dock.open && (await typing(h)), `card ${shown ? "shown" : "missing"}, typing ${await typing(h)}`);
      await shot(h.term, "away-card-terminal");
      await shot(dock, "away-card");
      await dock.locator("[data-wat-away-go=fix]").click();
      const fixed = await until(async () => !(await dock.locator("[data-wat-away]").count()) && /missing-config/.test(await dock.evaluate(() => document.body.innerText)), 15000);
      check("away: Open the fix opens that failure's fix in the card's place", !!fixed, (await dock.evaluate(() => document.body.innerText)).slice(0, 300));
    } finally {
      await h.close();
    }
  }
};
