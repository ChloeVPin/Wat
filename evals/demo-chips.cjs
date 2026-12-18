// Picking a scenario on the demo page the way a visitor does (apps/web-demo/src/chips.tsx): one of
// the five under the window, or else from "All N", the sheet with every scenario in it.
const shelf = (page) => page.getByRole("navigation", { name: "Things to try" });
const sheet = (page) => page.getByRole("dialog", { name: "Everything to try" });

async function tryChip(page, name) {
  const near = shelf(page).getByRole("button", { name, exact: true });
  if (await near.count()) return near.click();
  await shelf(page).getByRole("button", { name: /^All \d+/ }).click();
  await sheet(page).getByRole("button", { name, exact: true }).click();
}

/** The scenarios on the shelf, and the ones tagged new. */
const shelfChips = (page) => shelf(page).locator(".demo-chip").evaluateAll((bs) => bs.map((b) => ({ name: b.firstChild.textContent, isNew: !!b.querySelector(".demo-new") })));
/** The sheet's groups: each title with its scenarios (the sheet is opened, read and closed with Esc). */
async function sheetGroups(page) {
  await shelf(page).getByRole("button", { name: /^All \d+/ }).click();
  await sheet(page).waitFor();
  const groups = await sheet(page).locator(".demo-group").evaluateAll((gs) => gs.map((g) => ({ title: g.querySelector("h3").textContent, chips: [...g.querySelectorAll(".demo-chip")].map((b) => ({ name: b.firstChild.textContent, isNew: !!b.querySelector(".demo-new") })) })));
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "hidden" });
  return groups;
}

module.exports = { tryChip, shelfChips, sheetGroups, shelf, sheet };
