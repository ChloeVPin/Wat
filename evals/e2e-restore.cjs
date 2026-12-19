// End-to-end for what wat's terminal gained in 0.1.7: your terminal comes back after a restart.
// The real Electron app with wat's terminal open, real shells: something is printed in two tabs,
// the app quits, and at the next launch each tab shows what it showed, a dim line with the time,
// then a new shell that works. A key printed before quitting comes back hidden; a full-screen
// program's screen does not come back; nothing brought back is live output (no duck, no links).
// e2e-tier2.cjs runs it after e2e-tier3.cjs; alone:
//
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a node evals/e2e-tier2.cjs --only=restore
const fs = require("node:fs");
const path = require("node:path");
const { opener, until, sleep } = require("./e2e-open.cjs");

module.exports = async function restore(ctx) {
  const { launch, check, tmp, env, mockPort, SHOTS, lendKeychains, only = null } = ctx;
  if (only && !only.includes("restore")) return;
  const scale = Number(process.env.WAT_E2E_SCALE) || 1;
  const open = opener({ launch, tmp, env, mockPort, scale, lendKeychains });
  const shot = async (page, name) => page?.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
  const mac = process.platform === "darwin";
  const home = path.join(tmp, "restore-home");
  const api = path.join(home, "code", "api");
  fs.mkdirSync(api, { recursive: true });
  // (a fake key, made here so no file holds one)
  const key = ["sk", "live", "e2eRestore0123456789abcd"].join("_");
  const port = 4321;

  const tabs = (h) => h.term.evaluate(() => window.__watTerm.tabs());
  /** A tab's lines as the shell wrote them (a line wrapped across rows is one), without trailing blanks. */
  const linesOf = (h, i) => h.term.evaluate((i) => (window.__watTerm.textOf(i) ?? "").split("\n").map((l) => l.trimEnd()).filter(Boolean), i);
  const settled = (h, n) => until(async () => ((await tabs(h)).length === n && (await tabs(h)).every((t) => t.id) && (await h.term.evaluate(() => document.documentElement.dataset.watPrompt === "1")) ? tabs(h) : null), 15000);
  /** The first row of the tab in front that starts with `text`: whether it is drawn dim, and its colour. */
  const look = (h, text) =>
    h.term.evaluate((text) => {
      const b = window.__watTerm.term.buffer.active;
      for (let i = 0; i < b.length; i++) {
        const row = b.getLine(i);
        if (!row.translateToString(true).startsWith(text)) continue;
        const c = row.getCell(0);
        return { dim: c.isDim() !== 0, fg: c.isFgPalette() ? c.getFgColor() : null };
      }
      return null;
    }, text);
  /** Where on the page the first row holding `needle` (and not `skip`) is: the middle of the needle. */
  const where = (h, needle, skip) =>
    h.term.evaluate(([needle, skip]) => {
      const t = window.__watTerm.term, b = t.buffer.active;
      for (let r = 0; r < b.length; r++) {
        const line = b.getLine(r)?.translateToString(true) ?? "";
        const i = line.indexOf(needle);
        if (i < 0 || (skip && line.includes(skip))) continue;
        const el = t.element.querySelector(".xterm-screen").getBoundingClientRect();
        return { row: r, x: el.left + (i + needle.length / 2) * (el.width / t.cols), y: el.top + (r - b.viewportY + 0.5) * (el.height / t.rows) };
      }
      return null;
    }, [needle, skip]);
  const tip = (h) => h.term.evaluate(() => document.querySelector(".wat-link .tip")?.textContent ?? null);
  const hover = async (h, p) => { if (!p) return null; await h.term.mouse.move(p.x, p.y); await sleep(450); return tip(h); };

  // ── the first launch: something on two tabs' screens, then quit ──
  let h = await open("restore", { cwd: api, home });
  let screens = path.join(h.watHome, "screens");
  try {
    await h.atPrompt();
    await h.key(`printf '\\033[32m%s\\033[0m\\n' 'green from before'`);
    await h.atPrompt();
    await h.key(`echo "up on localhost:${port}"`);
    await h.atPrompt();
    // the key printed right after a colour change, where redact() on the raw text would miss it
    await h.key(`printf '\\033[35m%s\\033[0m\\n' ${key}`);
    await h.atPrompt();
    await h.key("false");
    await h.atPrompt();
    await until(() => h.term.evaluate(() => document.querySelectorAll(".wat-failed").length > 0), 5000);
    // a second tab, quit while a full-screen program's screen is up
    await h.term.keyboard.press(mac ? "Meta+T" : "Control+Shift+T");
    await settled(h, 2);
    await h.key(`echo under the program; printf '\\033[?1049h'; printf 'ALT%sONLY\\n' _; sleep 60`);
    await until(() => h.term.evaluate(() => window.__watTerm.text().includes("ALT_ONLY")), 8000);
    // the first tab in front again
    await h.term.locator("#tabs .tab").first().click();
    await sleep(300);
  } finally {
    await h.close();
  }

  const files = fs.existsSync(screens) ? fs.readdirSync(screens) : [];
  const texts = files.map((f) => fs.readFileSync(path.join(screens, f), "utf8"));
  check(
    "restore: on quitting, each tab's screen is kept in ~/.wat/screens, the folder only you can open (700), each file only you can read (600)",
    files.length === 2 && files.every((f) => /^[0-9a-f]+\.screen$/.test(f) && (fs.statSync(path.join(screens, f)).mode & 0o777) === 0o600) && (fs.statSync(screens).mode & 0o777) === 0o700,
    JSON.stringify(files),
  );
  check(
    "restore: what is written has its key hidden, and nothing of the full-screen program's screen",
    texts.length === 2 && !texts.some((t) => t.includes(key)) && texts.some((t) => t.includes("[redacted:stripe-key]")) && !texts.some((t) => t.includes("ALT_ONLY")) && texts.some((t) => t.includes("under the program")),
    texts.map((t) => t.length).join(", "),
  );

  // ── the next launch: the old lines, the dim line, then a working prompt ──
  h = await open("restore", { cwd: api, home });
  try {
    const back = await settled(h, 2);
    await h.atPrompt();
    const one = await linesOf(h, 0);
    const at = (text) => one.findIndex((l) => l.includes(text));
    const divider = at("── restored · ");
    check(
      "restore: at the next launch each tab shows its old lines, then one dim line with the time, then its new shell",
      !!back && back[0].active && at("green from before") >= 0 && at("green from before") < divider && /── restored · \w+ \d+, \d\d?:\d\d/.test(one[divider] ?? "") && divider < one.length - 1,
      JSON.stringify(one.slice(-8)),
    );
    const green = await look(h, "green from before");
    const line = await look(h, "── restored ·");
    check("restore: the old lines keep their colours; the line under them is dim", green?.fg === 2 && !green.dim && line?.dim === true, JSON.stringify({ green, line }));
    check("restore: a key printed before quitting comes back hidden", !one.some((l) => l.includes(key)) && one.filter((l) => l.includes("[redacted:stripe-key]")).length === 2, JSON.stringify(one.filter((l) => l.includes("redacted"))));
    const two = await linesOf(h, 1);
    check("restore: a tab quit under a full-screen program shows what was under it, and none of the program's screen", two.some((l) => l === "under the program") && !two.some((l) => l.includes("ALT_ONLY")) && two.some((l) => l.includes("── restored · ")), JSON.stringify(two.slice(-5)));

    // nothing brought back is live output: no mark or duck for the old failure, no links in it
    const marks = await h.term.evaluate(() => document.querySelectorAll(".wat-failed").length);
    const oldTip = await hover(h, await where(h, `localhost:${port}`, "echo"));
    await h.key("echo alive after");
    await until(async () => (await linesOf(h, 0)).includes("alive after"), 8000);
    await h.atPrompt();
    await h.key(`echo "up on localhost:${port}"`);
    await h.atPrompt();
    await h.key("false");
    await h.atPrompt();
    const after = await linesOf(h, 0);
    const old = await where(h, `localhost:${port}`, "echo");
    const fresh = await (async () => {
      // (the row printed now: the last one that holds it)
      const p = await h.term.evaluate(([needle]) => {
        const t = window.__watTerm.term, b = t.buffer.active;
        for (let r = b.length - 1; r >= 0; r--) {
          const line = b.getLine(r)?.translateToString(true) ?? "";
          const i = line.indexOf(needle);
          if (i < 0 || line.includes("echo")) continue;
          const el = t.element.querySelector(".xterm-screen").getBoundingClientRect();
          return { row: r, x: el.left + (i + needle.length / 2) * (el.width / t.cols), y: el.top + (r - b.viewportY + 0.5) * (el.height / t.rows) };
        }
        return null;
      }, [`localhost:${port}`]);
      return { p, tip: await hover(h, p) };
    })();
    const s = (await h.state()).sessions.find((x) => x.active);
    const newMarks = await until(() => h.term.evaluate(() => document.querySelectorAll(".wat-failed").length || null), 5000);
    check(
      "restore: the new shell works below the dim line, and only what it prints is live: no mark on the old failure, no link in the old lines",
      after.indexOf("alive after") > after.findIndex((l) => l.includes("── restored · ")) && s?.entries.length === 3 && marks === 0 && oldTip === null && !!newMarks && !!fresh.p && fresh.p.row > old.row && /port 4321/.test(fresh.tip ?? ""),
      JSON.stringify({ marks, oldTip, newMarks, freshTip: fresh.tip, entries: s?.entries.length }),
    );
    await h.term.mouse.move(5, 5);
    await sleep(200);
    await h.term.evaluate(() => window.__watTerm.term.scrollToBottom());
    await shot(h.term, "restore-tab");
    // the kept screens are the new shells' now
    const ids = (await h.state()).sessions.map((x) => x.id).sort();
    const kept = fs.readdirSync(screens).map((f) => f.replace(/\.screen$/, "")).sort();
    check("restore: what was kept for each old shell is its new shell's", JSON.stringify(kept) === JSON.stringify(ids), `${kept} / ${ids}`);
  } finally {
    await h.close();
  }

  // ── Fresh start on: nothing comes back, and what was kept is deleted ──
  h = await open("restore", { cwd: api, home, config: { freshStart: true } });
  try {
    await h.atPrompt();
    const one = await linesOf(h, 0);
    check("restore: with Fresh start on, one new tab and none of the old lines; the kept screens are deleted", (await tabs(h)).length === 1 && !one.some((l) => l.includes("green from before") || l.includes("restored ·")) && (!fs.existsSync(screens) || fs.readdirSync(screens).length === 0), JSON.stringify(one.slice(-3)));
  } finally {
    await h.close();
  }
};
