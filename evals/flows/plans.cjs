// Plans: several causes, one step at a time.
const { API, flow, beat } = require("./harness.cjs");
const { undoShows } = require("./disk-undo.cjs");

/* ───────────── plans: several causes, one step at a time ───────────── */

const PLAN_HID = "h_1765302000000_p1";
const planOf = (g) => g.screen.locator("[data-wat-plan]");
const stepsOf = (g) => planOf(g).locator("li[data-step]").evaluateAll((ls) => ls.map((l) => l.getAttribute("data-step")));
const openStep = (g) => planOf(g).locator("li[aria-current]");
/** Wait until step `i` is no longer `was`. */
const stepMoves = (g, i, was, timeout = 10_000) =>
  g.page.waitForFunction(([k, w]) => document.querySelectorAll("main [data-current] [data-wat-plan] li[data-step]")[k]?.getAttribute("data-step") !== w, [i, was], { timeout }).then(() => true, () => false);
/** Press the open step's button; `asks`: it asks first (the question is checked), then the second press runs it. */
async function planPress(t, g, i, asks) {
  const h = await openStep(g).locator("[data-phase]").first().elementHandle();
  const was = (await stepsOf(g))[i];
  const before = (await g.mutations()).length;
  await g.press(h);
  if (asks) {
    await g.waitPhase(h, "confirm", 3000).catch(() => {});
    const q = (await (await h.$("button")).innerText()).trim();
    t.ok(asks.test(q), `step ${i + 1} asks first: "${q}"`);
    t.eq((await g.mutations()).length, before, `step ${i + 1}: asking changes nothing`);
    await beat(g);
    await g.press(h);
  }
  t.ok(await stepMoves(g, i, was), `step ${i + 1} moves on from ${was}`);
}
const saidAt = async (g, i) => (await planOf(g).locator("li[data-step]").nth(i).innerText()).replace(/\s+/g, " ");

flow(
  "plan: by click, one step open at a time; the copy waits for the person; each change asks and shows its result; done says so and what the field guide kept",
  [["plan", "Copy: switch to Node 22"], ["plan", "Add dotenv"], ["plan", "Stop what holds 8787"], ["plan", "Run pnpm dev again"]],
  async (t, g) => {
    t.eq(await stepsOf(g), ["todo", "todo", "todo", "todo"], "four steps, none run");
    t.eq(await planOf(g).locator("[data-wat-act]").count(), 1, "only the first step has a button");
    t.eq(await g.mutations(), [], "drawing the plan changes nothing");
    // 1. the copy: on the clipboard, and the step waits for the person (wat can't see their shell)
    await planPress(t, g, 0);
    t.eq((await g.machine()).clipboard, "nvm use 22", "the copy step copied exactly its command");
    t.eq((await stepsOf(g))[0], "copied", "it waits for the person, it isn't ticked");
    t.ok(await g.sees("Press s when it's done."), "and says how to tell wat");
    t.eq((await stepsOf(g))[1], "todo", "the next step is not open yet");
    await planOf(g).getByRole("button", { name: /^done, next step/ }).click();
    t.eq((await stepsOf(g)).slice(0, 2), ["marked", "todo"], "done, next step: ticked as theirs, step 2 opens");
    t.ok((await saidAt(g, 0)).includes("Done by you, in your terminal."), "the tick says who did it");
    // 2. a change: asks, runs, says what it did
    await planPress(t, g, 1, /^Add dotenv to api with pnpm\?/);
    t.eq((await g.calls("package_add")).map((c) => c.args), [{ cwd: API, names: ["dotenv"] }], "package_add ran once, for dotenv in api");
    t.eq((await g.machine()).projects[API].deps.dotenv, "^16.4.7", "dotenv is in api's package.json");
    t.ok((await saidAt(g, 1)).includes("Added dotenv 16.4.7 to api with pnpm."), "the step says what the tool said");
    t.eq(await g.calls("process_kill"), [], "the stop has not run: it waits for its own press");
    // 3. the stop names its pid
    await planPress(t, g, 2, /60233/);
    t.eq((await g.calls("process_kill")).map((c) => c.args), [{ pid: 60233 }], "process_kill ran once, on 60233");
    t.ok(!(await g.machine()).ports.some((x) => x.pid === 60233), "the worker is stopped");
    const stop = await saidAt(g, 2);
    t.ok(stop.includes("Stopped pid 60233.") && stop.includes("kill 60233"), `the step keeps the pid it stopped (${stop})`);
    // 4. the rerun
    await planPress(t, g, 3);
    t.eq((await g.calls("command_rerun")).map((c) => c.args.historyId), [PLAN_HID], "the rerun typed pnpm dev back");
    t.eq((await g.mutations()).map((c) => c.tool).filter((x) => x !== "clipboard_copy"), ["package_add", "process_kill", "command_rerun"], "the changes, in order, one per press");
    t.ok(await g.screen.getByRole("heading", { name: "Nothing left in the way" }).isVisible().catch(() => false), "the title says it is through");
    t.ok(await g.sees("3 steps run, 1 done by you."), "and counts what ran and what the person did");
    const after = planOf(g).locator("[data-wat-afterfix]");
    t.ok(await after.waitFor({ timeout: 8000 }).then(() => true, () => false), "a line about the field guide shows");
    t.ok(/2 commands from this plan are in your field guide/.test(await after.innerText().catch(() => "")), "naming how many it kept");
    await after.locator("button").click();
    t.eq((await g.asks()).slice(-1), ["open my field guide"], "and it opens the field guide");
  },
);

flow("plan: from the keys: Enter copies, s says it's done, Enter arms a change and Enter runs it, h explains, s skips", [], async (t, g) => {
  await g.key("Enter");
  t.eq((await stepsOf(g))[0], "copied", "Enter copies (a copy needs no second press)");
  await g.key("s");
  t.eq((await stepsOf(g)).slice(0, 2), ["marked", "todo"], "s: the person says it's done; step 2 opens");
  await g.key("Enter");
  t.eq(await g.calls("package_add"), [], "the first Enter on a change arms it and runs nothing");
  await beat(g);
  g.confirmed++;
  await g.key("Enter");
  await g.settled("package_add");
  t.ok(await stepMoves(g, 1, "todo"), "the second Enter runs it");
  t.eq((await stepsOf(g))[1], "done", "step 2 is done");
  await g.page.waitForTimeout(900);
  await g.key("ArrowDown");
  await g.key("h");
  t.ok(await openStep(g).locator("[data-wat-howfold]").waitFor({ timeout: 5000 }).then(() => true, () => false), "h explains the open step's command");
  await g.key("s");
  t.eq((await stepsOf(g)).slice(2), ["skipped", "todo"], "s skips the stop");
  t.eq(await g.calls("process_kill"), [], "nothing was stopped");
  await g.page.waitForTimeout(900);
  await g.key("Enter");
  t.eq(await g.calls("command_rerun"), [], "from the keys the rerun arms first too");
  await beat(g);
  await g.key("Enter");
  await g.settled("command_rerun");
  t.ok(await stepMoves(g, 3, "todo"), "the second Enter types it back");
  t.ok(await g.sees("2 steps run, 1 done by you, 1 skipped."), "the end counts the skip");
});

flow(
  "plan: a step that fails stays open, says what the machine said, and nothing after it runs; ask wat again carries the error; skip moves on",
  [],
  async (t, g) => {
    await planPress(t, g, 0);
    await planOf(g).getByRole("button", { name: /^done, next step/ }).click();
    await planPress(t, g, 1, /^Add dotenv/);
    t.eq((await stepsOf(g)).slice(1), ["failed", "todo", "todo"], "step 2 failed; the rest wait");
    t.ok(await g.sees("ERR_PNPM_FETCH_404"), "the error is on screen, as the tool said it");
    t.ok(await openStep(g).getByRole("button", { name: /^Try again/ }).isVisible().catch(() => false), "it can be tried again");
    t.ok((await g.page.locator("main [data-current] [role=alert]").allTextContents()).some((x) => x.includes("The plan stopped at step 2.")), "a screen reader hears where it stopped");
    t.eq(await g.calls("process_kill"), [], "nothing after it ran");
    await openStep(g).locator("[data-wat-replan]").click();
    const asked = (await g.asks()).slice(-1)[0] ?? "";
    t.ok(asked.startsWith('Step 2 of "Three things stop pnpm dev", Add dotenv (pnpm add dotenv), failed: ') && asked.includes("ERR_PNPM_FETCH_404"), `ask wat again names the step and the error (${asked.slice(0, 120)})`);
    await planOf(g).locator("[data-wat-skip]").click();
    t.eq((await stepsOf(g)).slice(1, 3), ["skipped", "todo"], "skip passes over the failed step and opens the next");
    t.ok(await openStep(g).getByRole("button", { name: "Stop what holds 8787" }).isVisible().catch(() => false), "the stop is open now");
  },
).query = "&fail-tool=package_add&fail-as=result&fail-msg=" + encodeURIComponent("ERR_PNPM_FETCH_404 GET https://registry.npmjs.org/dotenv: Not Found - 404");

flow("plan: a skipped step opens again from its label; skipping all of it runs nothing and says so", [], async (t, g) => {
  await planOf(g).locator("[data-wat-skip]").click();
  t.eq((await stepsOf(g)).slice(0, 2), ["skipped", "todo"], "skip: step 1 is passed over");
  await planOf(g).locator("[data-wat-reopen]").click();
  t.eq((await stepsOf(g))[0], "todo", "its label opens it again");
  for (let i = 0; i < 4; i++) await planOf(g).locator("[data-wat-skip]").click();
  t.eq(await stepsOf(g), ["skipped", "skipped", "skipped", "skipped"], "every step skipped");
  t.ok(await g.screen.getByRole("heading", { name: "Nothing was run" }).isVisible().catch(() => false), "the title says nothing was run");
  t.ok(await g.sees("Every step was skipped, so nothing on this machine changed."), "and that the machine is as it was");
  t.eq(await g.mutations(), [], "nothing ran");
});

flow("plan: Ctrl+Z after a step takes that step back and opens it again", [], async (t, g) => {
  await planPress(t, g, 0);
  await planOf(g).getByRole("button", { name: /^done, next step/ }).click();
  await planPress(t, g, 1, /^Add dotenv/);
  await g.page.waitForTimeout(900);
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows what it would undo");
  t.ok(await g.sees("Remove dotenv from api?"), "the step's own change");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.eq((await g.machine()).projects[API].deps.dotenv, undefined, "dotenv is out of api again");
  await g.page.keyboard.press("Escape");
  await planOf(g).waitFor({ timeout: 8000 });
  t.eq(await stepsOf(g), ["marked", "todo", "todo", "todo"], "the plan keeps the copy step and opens step 2 again");
});

flow("plan: a port that is already free ticks its step without running anything", [], async (t, g) => {
  await g.page.goto(g.page.url().replace("id=plan", "id=plan-fine"));
  await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  await planOf(g).waitFor({ timeout: 8000 });
  await g.page.waitForTimeout(800);
  t.eq((await stepsOf(g))[2], "fine", "Stop what holds 8787 is already fine");
  await planOf(g).locator("[data-wat-skip]").click();
  await planOf(g).locator("[data-wat-skip]").click();
  t.eq((await stepsOf(g)).slice(2), ["fine", "todo"], "the rerun opens after it, the stop is passed");
  t.eq(await g.calls("process_kill"), [], "nothing was stopped");
});

/* The demo page: the plan scenarios on the demo machine, every step run, and pnpm dev starts. */
for (const [play, asks, n] of [
  ["plan", [false, true, true, false], 3],
  ["plan-long", [false, true, true, true, true, false], 5],
]) {
  flow(`plan: on the demo machine (${play}), each step runs on its own press; the rerun then starts every service`, [], async (t, g) => {
    const back = g.page.url();
    await g.page.goto(`${new URL(back).origin}/?play=${play}&recorded`);
    const plan = g.page.locator("#demo-side main [data-current] [data-wat-plan]").first();
    t.ok(await plan.waitFor({ timeout: 15_000 }).then(() => true, () => false), `pnpm dev's ${n} failures are a plan`);
    await g.page.waitForFunction(() => !document.querySelector("#demo-side main [data-current] [data-streaming]"), null, { timeout: 15_000 }).catch(() => {});
    const steps = () => plan.locator("li[data-step]").evaluateAll((ls) => ls.map((l) => l.getAttribute("data-step")));
    t.eq((await steps()).length, asks.length, `${asks.length} steps`);
    for (const [i, ask] of asks.entries()) {
      const h = await plan.locator("li[aria-current] [data-phase]").first().elementHandle();
      const was = (await steps())[i];
      await (await h.$("button")).click();
      if (ask) {
        await g.page.waitForTimeout(450);
        g.confirmed++;
        await (await h.$("button")).click();
      }
      await g.page.waitForFunction(([k, w]) => document.querySelectorAll("#demo-side main [data-current] [data-wat-plan] li[data-step]")[k]?.getAttribute("data-step") !== w, [i, was], { timeout: 15_000 }).catch(() => {});
      if (i === 0) await plan.locator("[data-wat-skip]").click();
    }
    t.eq(await steps(), ["marked", ...asks.slice(1).map(() => "done")], "the copy is marked by the person; every change ran");
    const ready = await g.page.waitForFunction(() => /\[server\] ready/.test(document.body.innerText) && /\[worker\] ready/.test(document.body.innerText), null, { timeout: 15_000 }).then(() => true, () => false);
    t.ok(ready, "pnpm dev runs again in the terminal and both services start");
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  });
}
