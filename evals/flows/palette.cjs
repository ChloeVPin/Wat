// The palette (0.1.6): everything wat can do, over the demo's terminal, on the app's key.
const { flow } = require("./harness.cjs");
const { onDemo, settled } = require("./demo.cjs");
// (the demo has the palette with ?next until 0.1.6 is out: landing/release.ts)
const onNext = (g, fn) => onDemo(g, fn, undefined, "?next&recorded&theme=light");

/* ── the palette: Ctrl+Shift+P here (the checks' browser is not a Mac), Cmd+P on one ── */
const KEY = "Control+Shift+P";
// (with nothing typed, in groups under small headings, in this order; the keys go through them as one list)
const GROUPS = [
  ["This tab", ["The last command", "What runs here", "What a command would do", "Run this project"]],
  ["Agents and git", ["My agents at work", "What an agent changed", "My git, drawn", "Branches I can delete", "What I did yesterday", "Undo my last commit"]],
  ["This machine", ["My disk", "Dev servers and ports", "My trash", "How big a folder is"]],
  ["Tabs and panes", ["Split right", "Split down"]],
  ["wat", ["My field guide", "Settings"]],
];
const COMMANDS = GROUPS.flatMap(([, lines]) => lines);
const termText = (page) => page.locator("#demo-term-body").innerText();
const isOpen = (page) => page.locator(".demo-palette").count().then((n) => n > 0);
const lines = (page) => page.locator(".demo-palette [role=option] .name").allInnerTexts();
/** Each group in the listbox, by the name its heading gives it, with its lines. */
const groups = (page) =>
  page.evaluate(() => [...document.querySelectorAll(".demo-palette [role=listbox] [role=group]")].map((g) => [document.getElementById(g.getAttribute("aria-labelledby"))?.textContent ?? null, [...g.querySelectorAll("[role=option] .name")].map((n) => n.textContent)]));
const notes = (page) => page.locator(".demo-palette [role=option] .note").allInnerTexts();
/** The option the field says is in front, and the one marked selected: the same one, or null. */
const inFront = (page) =>
  page.evaluate(() => {
    const id = document.querySelector(".demo-palette [role=combobox]")?.getAttribute("aria-activedescendant");
    const sel = [...document.querySelectorAll(".demo-palette [role=option][aria-selected=true]")];
    return sel.length === 1 && sel[0].id === id ? sel[0].querySelector(".name").textContent : null;
  });
const focused = (page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.className || null);
const openPalette = async (page) => {
  await page.keyboard.press(KEY);
  return page.locator(".demo-palette [role=combobox]").waitFor({ timeout: 2000 }).then(() => true, () => false);
};

flow("demo: the palette (Ctrl+Shift+P) lists everything wat can do; words in any order find a line; Esc closes it and the keys go back to the prompt", [], async (t, g) => {
  await onNext(g, async (page) => {
    const before = await termText(page);
    await page.locator("#demo-input").focus();
    await page.keyboard.press("Control+p");
    t.ok(!(await isOpen(page)), "plain Ctrl+P stays the shell's: no palette");
    t.ok(await openPalette(page), "Ctrl+Shift+P opens it");
    const dialog = page.getByRole("dialog", { name: "Everything wat can do" });
    t.eq(await dialog.getAttribute("aria-modal"), "true", "it is a dialog, and modal");
    t.eq(await focused(page), "palette-field", "the keys are in its field");
    const listbox = page.getByRole("listbox", { name: "wat's commands" });
    t.eq(await listbox.getByRole("option").count(), COMMANDS.length, "a listbox of options (the headings are not among them)");
    t.eq(await lines(page), COMMANDS, "every command of wat's, one line each, in the list's order");
    t.eq(await groups(page), GROUPS, "in groups, each named by its small heading");
    t.eq(await listbox.getByRole("group", { name: "This machine" }).getByRole("option").count(), 4, "a screen reader hears each group's name (role group, labelled by its heading)");
    const n = await notes(page);
    t.eq([n[0], n[1], n[2], n[5], n[14], n[15], n[17]], ["wat", "wat what runs here", "wat if <command>", "wat what changed", "Ctrl+Shift+O", "Ctrl+Shift+E", "Ctrl+, in the panel"], "each line says the wat words it stands for, or its keys, dimmed");
    t.eq(await inFront(page), "The last command", "the first line is in front, and the field points at it (aria-activedescendant)");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    t.eq(await inFront(page), "What a command would do", "Down moves down");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    t.eq(await inFront(page), "My agents at work", "and on past a heading, to the next group's first line");
    await page.keyboard.press("ArrowUp");
    t.eq(await inFront(page), "Run this project", "Up goes back over it");
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp");
    t.eq(await inFront(page), "Settings", "Up from the top goes round to the last line");
    t.ok(await page.locator(".demo-palette .palette-line[aria-selected=true]").evaluate((li) => { const l = li.closest(".palette-list").getBoundingClientRect(), r = li.getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; }), "and it is in view (the list scrolls to it)");
    await page.keyboard.type("disk my");
    t.eq(await lines(page), ["My disk"], "two words, either order, find one line");
    t.eq(await page.locator(".demo-palette .palette-head").count(), 0, "typed, it is one list: no headings");
    t.eq(await listbox.getByRole("group").count(), 0, "and no groups");
    t.eq(await inFront(page), "My disk", "and it is in front");
    await page.locator(".demo-palette [role=combobox]").fill("BRANCHES");
    t.eq(await lines(page), ["Branches I can delete"], "case doesn't matter");
    await page.locator(".demo-palette [role=combobox]").fill("wat trash");
    t.eq(await lines(page), ["My trash"], "a wat typed first is fine");
    await page.locator(".demo-palette [role=combobox]").fill("zebra");
    t.eq(await lines(page), [], "a word nothing has finds nothing");
    t.ok(await page.getByText("Nothing here matches.").isVisible(), "and it says so");
    t.eq(await page.locator(".demo-palette [role=combobox]").getAttribute("aria-activedescendant"), null, "pointing at no line");
    await page.keyboard.press("Escape");
    t.ok(!(await isOpen(page)), "Esc closes it");
    await page.waitForTimeout(100);
    t.eq(await focused(page), "demo-input", "and the keys are back at the prompt");
    t.eq(await termText(page), before, "nothing was typed or asked");
    t.eq(await page.locator("#demo-side").getAttribute("aria-hidden"), "true", "the panel stayed away");
    // the key again closes it; so does a press outside the box
    t.ok(await openPalette(page), "open again");
    await page.keyboard.press(KEY);
    t.ok(!(await isOpen(page)), "its key closes it");
    await openPalette(page);
    await page.mouse.click(300, 600);
    t.ok(!(await isOpen(page)), "a click outside the box closes it");
    t.eq(await termText(page), before, "still nothing typed");
    // reduced motion: it comes up without moving
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openPalette(page);
    const ms = await page.locator(".demo-palette .palette-box").evaluate((e) => parseFloat(getComputedStyle(e).animationDuration) * 1000);
    t.ok(ms < 1, `with reduced motion it doesn't slide in (${ms}ms)`);
    await page.keyboard.press("Escape");
    await page.emulateMedia({ reducedMotion: null });
  });
});

flow("demo: a palette line does what typing its wat does: What runs here prints its wat and the panel draws it, keys back at the prompt; a question asked before is in the list", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await page.locator("#demo-input").focus();
    await openPalette(page);
    await page.keyboard.type("runs here");
    t.eq(await inFront(page), "What runs here", "found");
    await page.keyboard.press("Enter");
    t.ok(!(await isOpen(page)), "Enter closes it");
    t.ok(await settled(page, /new-app \$ wat what runs here\nwat → panel/), "the terminal shows the wat it stands for, as typed");
    t.ok(await side.locator("[data-runs-here]").waitFor({ timeout: 6000 }).then(() => true, () => false), "the panel draws what runs here (no model)");
    await page.waitForTimeout(100);
    t.eq(await focused(page), "demo-input", "the keys are back at the prompt");
    t.eq((await termText(page)).match(/\$ wat what runs here/g)?.length, 1, "asked once");

    // what typing the same thing does, for comparison
    await page.locator("#demo-input").fill("wat where did my space go");
    await page.keyboard.press("Enter");
    t.ok(await settled(page, /\$ wat where did my space go\nwat → panel/), "a question typed at the prompt");
    await page.locator("#demo-input").focus();
    await openPalette(page);
    const recent = page.locator(".demo-palette [role=option][data-recent]");
    t.eq(await recent.locator(".name").allInnerTexts(), ["where did my space go"], "it comes back as a line of its own (what runs here is a command's line already)");
    t.eq((await groups(page)).at(-1), ["Asked before", ["where did my space go"]], "last, under Asked before");
    await page.keyboard.type("space go");
    t.eq((await lines(page))[0], "where did my space go", "found by its words, first");
    t.eq(await recent.locator(".note").innerText(), "asked before", "and found, it says it was asked before");
    await page.getByRole("option", { name: /where did my space go/ }).click();
    t.ok(!(await isOpen(page)), "a click on a line runs it too");
    t.ok(await settled(page, /\$ wat where did my space go\nwat → panel[\s\S]*\$ wat where did my space go\nwat → panel/), "asked again, as typing it again would");
  });
});

flow("demo: the palette's wat if line starts the field, and what follows is asked as wat if; Settings opens the panel's settings; Esc there leaves the panel open", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await page.locator("#demo-input").focus();
    await openPalette(page);
    await page.keyboard.type("would do");
    await page.keyboard.press("Enter");
    t.ok(await isOpen(page), "a line that needs a command stays open");
    t.eq(await page.locator(".demo-palette [role=combobox]").inputValue(), "if ", "and starts the field with if");
    await page.keyboard.type("git push --force");
    t.eq((await notes(page))[0], "wat if git push --force", "the first line asks it");
    t.eq(await inFront(page), "What a command would do", "and it is in front");
    await page.keyboard.press("Enter");
    t.ok(await settled(page, /new-app \$ wat if git push --force\nwat → panel/), "the terminal shows wat if git push --force");
    t.ok(await side.locator("[data-wat-if]").waitFor({ timeout: 6000 }).then(() => true, () => false), "the panel draws what it would do");
    // open over the panel: Esc closes the palette and leaves the panel be
    await page.locator("#demo-input").focus();
    await openPalette(page);
    await page.keyboard.press("Escape");
    t.ok(!(await isOpen(page)), "Esc closes the palette");
    t.eq(await page.locator("#demo-side").getAttribute("aria-hidden"), "false", "and only the palette");
    await openPalette(page);
    await page.keyboard.type("settings");
    await page.keyboard.press("Enter");
    t.ok(await side.getByText("Who draws your screens?").first().waitFor({ timeout: 4000 }).then(() => true, () => false), "Settings opens the panel's settings");
    t.ok(await page.waitForFunction(() => !!document.activeElement?.closest("#demo-side"), null, { timeout: 2000 }).then(() => true, () => false), "with the keys, as the app's Settings come up");
    t.ok(!/\$ wat settings/.test(await termText(page)), "nothing typed for it");
  });
});

flow("demo: 0.1.6 is out: the site's demo opens the palette on its key without ?next", [], async (t, g) => {
  await onDemo(g, async (page) => {
    await page.locator("#demo-input").focus();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+p" : "Control+Shift+p");
    await page.waitForTimeout(300);
    t.eq(await isOpen(page), true, "the palette");
    await page.keyboard.press("Escape");
  });
});
