// DiskMap and the Trash, then undo: what Ctrl+Z puts back, and what it refuses to.
const { API, flow, beat } = require("./harness.cjs");
const { pressFix } = require("./fixes.cjs");

/* DiskMap */
const STALE = (m) => m.junk.filter((i) => i.staleDays >= 90).map((i) => i.path).sort();
flow("disk: Free 41.2 GB asks first, names the count, then trashes exactly the old folders", [["disk", "Free 41.2 GB"]], async (t, g) => {
  const before = await g.machine();
  const h = await g.run(/^Free 41\.2 GB/);
  // the demo machine is a Mac, so its Trash (Linux says ~/.local/share/Trash/files/)
  t.eq(await (await h.$("[title]")).getAttribute("title"), "mv <63 folders> ~/.Trash/", "the command names where they go");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "first click only asks");
  t.ok(await g.sees("Move 63 folders to the Trash?"), "the question names how many folders");
  t.ok(/Nothing is deleted: (?:Ctrl\+Z|⌘Z) puts it all back where it was\./.test(await g.screen.innerText().catch(() => "")), "and says nothing is deleted, and how to get it back");
  t.eq((await g.calls("trash_paths")).length, 0, "no trash_paths yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("trash_paths");
  t.eq([...(call?.args.paths ?? [])].sort(), STALE(before), "trash_paths gets exactly the 63 folders untouched for 3 months");
  await g.page.waitForFunction(() => /freed/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
  t.ok(await g.sees("It's all in the Trash until you empty it."), "the screen says where it went");
  const after = await g.machine();
  t.eq(after.junk.length, before.junk.length - 63, "63 folders left the list");
  t.ok(Math.abs(after.trashed - 41.2e9) < 0.06e9, `about 41.2 GB went to the Trash (${(after.trashed / 1e9).toFixed(2)} GB)`);
  t.ok((await g.calls("disk_junk")).length >= 2, "the disk is measured again after");
});
flow("disk: Cancel on the confirm step runs nothing", [], async (t, g) => {
  const h = await g.run(/^Free 41\.2 GB/);
  await g.press(h);
  await g.screen.getByRole("button", { name: "Cancel" }).click();
  t.eq(await g.phase(h), "idle", "back to idle");
  await g.page.waitForTimeout(500);
  t.eq((await g.mutations()).length, 0, "nothing ran");
});
flow("disk: a double click doesn't sail through the confirm", [], async (t, g) => {
  const h = await g.run(/^Free 41\.2 GB/);
  await (await h.$("button")).dblclick();
  await g.page.waitForTimeout(500);
  t.eq(await g.phase(h), "confirm", "still asking");
  t.eq((await g.mutations()).length, 0, "nothing ran");
});
flow("disk: pick one folder by hand", [], async (t, g) => {
  await g.button("Nothing").click();
  t.ok(await g.button("Pick something to free").isDisabled(), "nothing picked: the button is off");
  await g.screen.getByRole("checkbox", { name: "pnpm store, 6.4 GB" }).click();
  const h = await g.run(/^Free 6\.4 GB/);
  await g.press(h);
  t.ok(await g.sees("Move 1 folder to the Trash?"), "the question names one folder");
  await beat(g);
  await g.press(h);
  const call = await g.settled("trash_paths");
  t.eq(call?.args.paths, ["/Users/sam/Library/pnpm/store"], "only that folder");
});
flow("disk: with 8 or fewer picked, the confirm names every folder, and sits under the list instead of over it", [], async (t, g) => {
  await g.button("Nothing").click();
  const boxes = g.screen.getByRole("checkbox");
  for (const i of [0, 1, 2]) await boxes.nth(i).click();
  const h = await g.run(/^Free /);
  await g.press(h);
  t.ok(await g.sees("Move 3 folders to the Trash?"), "the question names how many");
  const listed = await g.screen.locator("[data-wat-moving] li").allTextContents();
  t.eq(listed.length, 3, "and lists each one");
  t.ok(listed.every((x) => x.startsWith("~/")), `by its path (${listed.join(", ")})`);
  const dock = g.screen.locator(".wat-disk-dock");
  t.eq(await dock.evaluate((el) => getComputedStyle(el).position), "relative", "asking, the dock no longer floats over the list");
  await beat(g);
  await g.press(h);
  const call = await g.settled("trash_paths");
  t.eq((call?.args.paths ?? []).map((p) => p.replace(/^\/Users\/sam/, "~")).sort(), [...listed].sort(), "exactly the folders it named");
});
flow("disk: trash fails", [], async (t, g) => {
  const before = await g.machine();
  const h = await g.run(/^Free 41\.2 GB/);
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("trash_paths failed on the demo machine (simulated)."), "the message is on the screen");
  t.ok(!(await g.sees("freed")), "never claims space was freed");
  t.eq((await g.machine()).junk.length, before.junk.length, "every folder is still there");
}).query = "&fail-tool=trash_paths";
flow("disk: from the keys alone: k/j move between rows, Space flips a tick, 1 only arms, Esc disarms, Enter twice frees the pick", [], async (t, g) => {
  const before = await g.machine();
  const key = async (k) => (await g.page.keyboard.press(k), g.page.waitForTimeout(200));
  const at = () => g.page.evaluate(() => ({ name: document.activeElement?.getAttribute("aria-label") ?? "", checked: document.activeElement?.checked ?? null }));
  const free = g.screen.locator("[data-wat-primary]");
  await g.keysLive();
  // The first key only shows where focus is (the yellow button); the next ones move it.
  await key("k");
  await key("k");
  const a = await at();
  await key("k");
  const b = await at();
  await key("j");
  t.ok(/, [\d.]+ [KMG]B$/.test(a.name) && b.name !== a.name && (await at()).name === a.name, `k and j move between folder rows and back (${a.name} / ${b.name})`);
  await key(" ");
  t.eq((await at()).checked, !a.checked, "Space flips the focused row's tick");
  t.ok(!/41\.2 GB/.test((await free.textContent()) ?? ""), "the yellow button's amount follows the tick");
  const h = await free.locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await key("1");
  t.eq(await g.phase(h), "confirm", "1 presses the numbered button, which only asks");
  await key("Escape");
  t.eq(await g.phase(h), "idle", "Esc takes the question back");
  t.eq((await g.mutations()).length, 0, "nothing ran on the way");
  await key("Enter");
  t.eq(await g.phase(h), "confirm", "Enter asks again");
  await beat(g);
  if ((await g.phase(h)) === "confirm") g.confirmed++; // a confirm given from the keyboard counts like a click
  await key("Enter");
  const call = await g.settled("trash_paths");
  const sent = [...(call?.args.paths ?? [])].sort();
  const stale = STALE(before);
  // The row's label starts with its folder's project ("tauri-notes target, 2.4 GB").
  const row = (p) => before.junk.find((j) => j.path === p);
  if (a.checked) {
    const left = stale.filter((p) => !sent.includes(p));
    t.ok(sent.every((p) => stale.includes(p)) && left.length === 1 && a.name.startsWith(row(left[0])?.project ?? "\0"), `exactly the old folders but the unticked one go (kept: ${left.join(", ")})`);
  } else {
    const added = sent.filter((p) => !stale.includes(p));
    t.ok(stale.every((p) => sent.includes(p)) && added.length === 1 && a.name.startsWith(row(added[0])?.project ?? "\0"), `the old folders and the ticked one go (added: ${added.join(", ")})`);
  }
});

/* File screens: looking is free, reveal runs only on a click, and Put Back asks first naming what moves. */
flow("trash: Show in Finder reveals the selected item without changing the Trash", [["trash", "Show in Finder"]], async (t, g) => {
  const before = await g.machine();
  const h = await g.run("Show in Finder");
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["reveal_path"], "only reveal_path ran");
  t.eq(muts[0]?.args.path, "/Users/sam/.Trash/node_modules 2026-12-06 14.32.10", "the preselected Trash item is revealed");
  t.eq((await g.machine()).trashItems.length, before.trashItems.length, "nothing left the Trash");
});
flow("trash: Put Back asks first, names the item and destination, then moves exactly it and rereads the Trash", [["trash", "Put it back"]], async (t, g) => {
  const before = await g.machine();
  const h = await g.run("Put it back");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "first click only asks");
  t.ok(await g.sees("Put node_modules 2026-12-06 14.32.10 back where it was?"), "the question names the item");
  t.ok(await g.sees("~/code/old-landing/node_modules"), "and its exact destination");
  t.eq((await g.mutations()).length, 0, "nothing ran yet");
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["trash_put_back"], "only the restore ran");
  t.has(muts[0]?.args ?? {}, { path: "/Users/sam/.Trash/node_modules 2026-12-06 14.32.10", originalPath: "/Users/sam/code/old-landing/node_modules" }, "restore args");
  t.eq((await g.machine()).trashItems.length, before.trashItems.length - 1, "exactly one item left the Trash");
  t.ok((await g.calls("trash_list")).length >= 2, "the Trash is read again after");
});
flow("folder-find: Show in Finder reveals the selected match", [["folder-find", "Show in Finder"]], async (t, g) => {
  const h = await g.run("Show in Finder");
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["reveal_path"], "only reveal_path ran");
  t.eq(muts[0]?.args.path, "/Users/sam/Documents/invoices", "the first match is revealed");
});
flow("folder-size: Show in Finder reveals the measured folder", [["folder-size", "Show in Finder"]], async (t, g) => {
  const h = await g.run("Show in Finder");
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["reveal_path"], "only reveal_path ran");
  t.eq(muts[0]?.args.path, "/Users/sam/Downloads", "the measured folder is revealed");
});
flow("trash: Put Back failing is owned up to and moves nothing", [], async (t, g) => {
  const before = await g.machine();
  const h = await g.run("Put it back");
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("trash_put_back failed on the demo machine (simulated)."), "the failure is on the screen");
  t.eq((await g.machine()).trashItems.length, before.trashItems.length, "the Trash is unchanged");
}).query = "&fail-tool=trash_put_back";

/* Undo: Ctrl+Z (or the footer's Undo) first shows what wat would put back, naming each thing, and
   changes nothing; Ctrl+Z again (or the big button) does it, and the screen says what is back.
   Where wat can't put it back itself, the screen says how, step by step. */
const undoAt = (g, phase) => g.page.locator(`main [data-wat-undo=${phase}]`);
const undoShows = (g, phase, timeout = 5000) => undoAt(g, phase).waitFor({ timeout }).then(() => true, () => false);
/** Free the 63 old folders (the confirm, then the press that runs it), and wait for the freed screen. */
async function freeOld(g) {
  const h = await g.run(/^Free 41\.2 GB/);
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.settled("trash_paths");
  await g.page.waitForFunction(() => /freed/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
}
const paths = (m) => m.junk.map((i) => i.path).sort();
flow("disk: Ctrl+Z after Free names every folder it would put back and moves nothing; Ctrl+Z again puts each back, and the screen under it is read again", [], async (t, g) => {
  const before = await g.machine();
  await freeOld(g);
  const freed = await g.machine();
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "the first Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "run", "wat can put it back itself");
  t.ok(await g.sees("Put 63 folders back from the Trash?"), "it asks, naming how many");
  t.ok(await g.sees("Moved 63 folders to the Trash, just now."), "and says what wat did, and when");
  const named = await undoAt(g, "plan").locator("[data-wat-undo-items] li").allTextContents();
  t.eq(named.map((p) => p.trim().replace(/^~/, "/Users/sam")).sort(), STALE(before), "it names each folder, by its path");
  t.eq(paths(await g.machine()), paths(freed), "nothing has moved yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.eq(await undoAt(g, "done").getAttribute("data-ok"), "true", "and it worked");
  t.ok(await g.sees("63 folders are back"), "the screen says what is back");
  const after = await g.machine();
  t.eq(paths(after), paths(before), "every folder is back where it was");
  t.eq(after.trashed, before.trashed, "and none is left in the Trash");
  await g.page.keyboard.press("Escape");
  t.ok(await undoAt(g, "done").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "Esc closes the undo screen");
  t.ok(await g.screen.getByRole("button", { name: /^Free 41\.2 GB/ }).first().waitFor({ timeout: 8000 }).then(() => true, () => false), "the disk screen is read again: 41.2 GB to free, as before");
  await g.key("Control+z");
  t.ok(await g.page.getByText("Nothing to undo").first().waitFor({ timeout: 5000 }).then(() => true, () => false), "Ctrl+Z once more: nothing left to undo");
});
flow("disk: Esc and Cancel on the undo question put nothing back", [], async (t, g) => {
  await freeOld(g);
  const freed = await g.machine();
  await g.key("Control+z");
  await undoShows(g, "plan");
  await g.page.keyboard.press("Escape");
  t.ok(await undoAt(g, "plan").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "Esc closes it");
  await g.page.locator("[data-wat-undo-entry]").click();
  t.ok(await undoShows(g, "plan"), "the footer's Undo shows it again");
  await g.page.locator("main [data-wat-undo] [data-wat-cancel]").click();
  t.ok(await undoAt(g, "plan").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "Cancel closes it");
  await g.page.waitForTimeout(800);
  t.eq(paths(await g.machine()), paths(freed), "nothing came back from the Trash");
});
flow("disk: a fast double Ctrl+Z, or holding it down, only shows what undo would do", [], async (t, g) => {
  await freeOld(g);
  const freed = await g.machine();
  await g.keysLive();
  await g.page.keyboard.press("Control+z");
  await g.page.waitForTimeout(120);
  await g.page.keyboard.press("Control+z");
  await g.page.waitForTimeout(1000);
  t.ok(await undoAt(g, "plan").isVisible(), "still asking");
  t.eq(paths(await g.machine()), paths(freed), "nothing came back");
  await g.page.keyboard.press("Escape");
  await g.keysLive();
  // held down: the key repeats
  await g.page.keyboard.down("Control");
  for (let i = 0; i < 8; i++) (await g.page.keyboard.down("z"), await g.page.waitForTimeout(60));
  await g.page.keyboard.up("z");
  await g.page.keyboard.up("Control");
  await g.page.waitForTimeout(1000);
  t.ok(await undoAt(g, "plan").isVisible(), "held down, it shows the question once and goes no further");
  t.eq(paths(await g.machine()), paths(freed), "nothing came back");
});
flow("disk: the footer's Undo: a click shows what comes back, a click on its button puts it back", [], async (t, g) => {
  const before = await g.machine();
  t.eq(await g.page.locator("[data-wat-undo-entry]").count(), 0, "no Undo before wat has changed anything");
  await freeOld(g);
  await g.page.locator("[data-wat-undo-entry]").click();
  t.ok(await undoShows(g, "plan"), "a click shows the undo screen");
  const run = undoAt(g, "plan").locator("[data-wat-undo-run]");
  t.ok(/Put them back/.test(await run.innerText()), "its button says what it does");
  await g.page.waitForTimeout(450);
  await run.click();
  t.ok(await undoShows(g, "done"), "the click does it");
  t.eq(paths(await g.machine()), paths(before), "every folder is back");
  await undoAt(g, "done").locator("[data-wat-undo-close]").click();
  t.ok(await undoAt(g, "done").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "Back to the screen closes it");
  t.eq(await g.page.locator("[data-wat-undo-entry]").count(), 0, "and the footer has nothing left to undo");
});
flow("disk: when the list has changed since, undo puts nothing back and says how, in Finder's words", [], async (t, g) => {
  await freeOld(g);
  // something else changed the folders after wat did
  await g.page.evaluate(() => window.__watGallery.machine.junk.pop());
  const changed = await g.machine();
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "how", "wat won't put it back itself");
  t.ok(await g.sees("How to get them back"), "it says how instead");
  t.ok(/Finder.*File → Put Back/.test(await undoAt(g, "plan").locator("[data-wat-undo-steps]").innerText()), "the steps are Finder's (the demo machine is a Mac)");
  t.eq(await undoAt(g, "plan").locator("[data-wat-undo-run]").count(), 0, "there is no button that runs anything");
  await g.key("Control+z");
  t.eq(paths(await g.machine()), paths(changed), "Ctrl+Z again changes nothing");
});
flow("disk: when the list changes between the question and the press, undo refuses and says how", [], async (t, g) => {
  await freeOld(g);
  await g.key("Control+z");
  await undoShows(g, "plan");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "run", "it offers to put them back");
  await g.page.evaluate(() => window.__watGallery.machine.junk.pop());
  const changed = await g.machine();
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "the press gets an answer");
  t.eq(await undoAt(g, "done").getAttribute("data-ok"), "false", "a refusal, not a success");
  t.ok(/File → Put Back/.test(await undoAt(g, "done").innerText()), "with how to do it by hand");
  t.eq(paths(await g.machine()), paths(changed), "and nothing was put back");
});
flow("env: Ctrl+Z after Undo commit, keep changes, ignore .env takes all three back together, newest first", [], async (t, g) => {
  const before = (await g.machine()).repos[API];
  const h = await g.run("Undo commit, keep changes, ignore .env");
  await g.press(h);
  await g.waitPhase(h, "done");
  t.ok(/(?:Ctrl\+Z|⌘Z) puts it all back as it was\./.test(await g.screen.locator("[data-wat-undo-hint]").innerText().catch(() => "")), "the done screen says the undo key puts it back");
  const undone = (await g.machine()).repos[API];
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.ok(await g.sees("Undo all 3 of those changes?"), "the three changes of that press go back together");
  t.eq((await undoAt(g, "plan").locator("[data-wat-undo-items] li").allTextContents()).map((s) => s.trim()), ["Take .env out of .gitignore", "Track .env again", 'Bring back "ship it"'], "each named, newest first");
  t.ok(await g.sees("Undid the last commit, then stopped tracking .env and added .env to .gitignore, just now."), "it says what wat did, in order");
  t.eq((await g.machine()).repos[API], undone, "nothing changed yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.ok(await g.sees("All 3 undone"), "the screen says all three are undone");
  const fields = (r) => ({ commits: r.commits, staged: r.staged, unstaged: r.unstaged, ignore: r.ignore });
  t.eq(fields((await g.machine()).repos[API]), fields(before), "commits, index and .gitignore are exactly as before the press (the backup ref stays)");
});
flow("env: a commit made after wat's undo: that undo stays (undo says how, naming the backup); the rest of the press still goes back", [], async (t, g) => {
  const h = await g.run("Undo commit, keep changes, ignore .env");
  await g.press(h);
  await g.waitPhase(h, "done");
  // the user commits on top, outside wat
  await g.page.evaluate((api) => {
    const r = window.__watGallery.machine.repos[api];
    r.commits.unshift({ ...r.commits[0], sha: "f00dfeed".repeat(5), short: "f00dfee", subject: "my own commit" });
  }, API);
  const changed = (await g.machine()).repos[API];
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "run", "the .gitignore line can still go back");
  t.ok(await g.sees("Undo 2 of those 3 changes?"), "it offers only what is still as wat left it");
  t.ok(/Undid the last commit/.test(await undoAt(g, "plan").locator("[data-wat-undo-blocked]").innerText().catch(() => "")), "the commit stays as it is, and it says so");
  const steps = await undoAt(g, "plan").locator("[data-wat-undo-steps]").innerText();
  t.ok(/refs\/wat\/backup\//.test(steps) && /git cherry-pick/.test(steps), `the steps name the backup and how to bring "ship it" back (${steps.replace(/\s+/g, " ").slice(0, 160)})`);
  t.eq((await g.machine()).repos[API], changed, "nothing changed yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does what it can");
  t.ok(await g.sees("2 of 3 undone"), "and says how much");
  const after = (await g.machine()).repos[API];
  t.eq(after.commits, changed.commits, "the commits are untouched: my own commit is still on top");
  t.ok(after.staged.includes(".env") && !after.ignore.includes(".env"), ".env is tracked again and out of .gitignore");
});
flow("port: stopping a process can't be undone: undo says so, with the command that starts it again; Leave it moves on", [], async (t, g) => {
  const h = await g.run("Stop it and rerun");
  await pressFix(t, g, h, ["Stop old-landing?"]);
  await g.waitPhase(h, "done");
  // (once the rerun is up and the card has said so: a key pressed as the screen changes waits)
  await g.screen.getByText("Running on :3000").first().waitFor({ timeout: 8000 }).catch(() => {});
  await g.page.waitForTimeout(500);
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can", { timeout: 2000 }), "how", "nothing to run");
  t.ok(await g.sees("Stopping old-landing can't be undone"), "it says a stop can't be undone");
  const cmd = await undoAt(g, "plan").locator("[data-wat-undo-cmd]").first().innerText().catch(() => "");
  t.ok(/^\$?\s*cd ~\/code\/old-landing && .*next dev$/.test(cmd.trim()), `it offers the command that started it, where it ran (${cmd})`);
  t.eq(await undoAt(g, "plan").locator("[data-wat-undo-run]").count(), 0, "no button runs anything");
  await g.page.waitForTimeout(400);
  await undoAt(g, "plan").locator("[data-wat-undo-pass]").click();
  t.ok(await g.page.getByText("Nothing to undo").first().waitFor({ timeout: 5000 }).then(() => true, () => false), "Leave it: undo looks further back (here there is nothing more)");
  t.ok(!(await g.machine()).ports.some((p) => p.pid === 48211), "old-landing stays stopped");
});
flow("permission: Ctrl+Z, Ctrl+Z passes over the typed rerun and takes the run bit back off", [], async (t, g) => {
  const h = await g.run("Make it executable and rerun");
  await pressFix(t, g, h, ["Make deploy.sh executable"]);
  await g.waitPhase(h, "done");
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.ok(await g.sees("Take the run bit off deploy.sh?"), "it names the file");
  t.eq((await g.machine()).modes[`${API}/scripts/deploy.sh`], 0o744, "nothing changed yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.ok(await g.sees("deploy.sh is back to 644"), "the screen says the mode it is back to");
  t.eq((await g.machine()).modes[`${API}/scripts/deploy.sh`], 0o644, "deploy.sh is 644 again");
});
flow("missing-module: Ctrl+Z, Ctrl+Z removes the package it added", [], async (t, g) => {
  const h = await g.run("Add dotenv and rerun");
  await pressFix(t, g, h, ["Add dotenv to api with pnpm?"]);
  await g.waitPhase(h, "done");
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.ok(await g.sees("Remove dotenv from api?"), "it names the package and the project");
  t.eq((await g.machine()).projects[API].deps.dotenv, "^16.4.7", "nothing changed yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.eq((await g.machine()).projects[API].deps.dotenv, undefined, "dotenv is out of api's package.json");
});
flow("port: the ? sheet says exactly what Ctrl+Z does", [], async (t, g) => {
  await g.page.keyboard.press("?");
  await g.page.locator("[data-wat-key-rule]").waitFor({ timeout: 3000 }).catch(() => {});
  t.ok(await g.page.getByText("undo wat's last change: shows what comes back, again does it").first().isVisible().catch(() => false), "Ctrl+Z: undo wat's last change, shown first, done on the second press");
});

module.exports = { undoShows, undoAt };
