// The agents screen (0.1.4).
const { API, flow, beat } = require("./harness.cjs");

/* AgentsMap: wat show me my agents */
const AGENTS_API_AUTH = "/Users/sam/code/api-auth";
/** The RunButton called `name` on one agent's card (by pid) or one key's card (by data-key id). */
const agentRun = async (g, where, name) => g.screen.locator(where).getByRole("button", { name }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
const saidBy = async (h) => (await h.$eval("button", (b) => b.innerText)).replace(/\s+/g, " ");
const keyIdOf = async (g, rel) => (await g.machine()).crew.keys.find((k) => k.rel === rel)?.id;

flow("agents: the screen reads what runs and draws one red line, between the two agents that changed the same file, and says it once", [], async (t, g) => {
  t.ok(await g.sees("3 agents at work"), "the title counts them");
  t.ok(await g.sees("Claude Code and Codex both changed src/auth/session.ts."), "the lede names the clash");
  t.eq(await g.screen.locator("svg[data-links]").getAttribute("data-links"), "1", "one line in the margin");
  t.eq(await g.screen.locator("[data-agent-clash]").count(), 0, "the cards don't say it again: the line in the margin joins them");
  t.ok(!/changed src\/auth\/session\.ts too/.test(await g.text()), "no card repeats the file the lede names");
  t.eq(await g.screen.locator("[data-key-stamp]").count(), 0, "no stamp: the card's own line says a key is saved");
  t.eq(await g.screen.locator("[data-key-link]").count(), 1, "one card points to the keys below, the one whose folder has them");
  t.eq(await g.screen.locator("[data-agent='52114'] [data-key-link]").count(), 1, "Claude Code's card (api)");
  t.ok(await g.screen.locator("[data-agent='58830'] [data-writing]").isVisible(), "Codex is writing files now");
  const guard = g.screen.locator("[data-agent='52114'] [data-agent-guard]");
  t.eq((await guard.innerText()).replace(/\s+/g, " "), "Today the guard asked you about one of its commands, and you gave it wat's version instead: git push --force origin feat/checkout", "Claude Code's card says what the guard asked about today");
  t.eq(await guard.getAttribute("data-agent-guard"), "safe", "(and how it ended)");
  t.eq(await g.screen.locator("[data-agent-guard]").count(), 1, "the guard asked the others nothing, and their cards say nothing about it");
  const reads = (await g.calls()).map((c) => c.tool);
  t.ok(reads.includes("agents_list") && reads.includes("agent_keys"), `it read agents_list and agent_keys (${reads.join(", ")})`);
  t.eq((await g.mutations()).length, 0, "nothing changed");
});

flow("agents: Save its work asks, then copies that agent's uncommitted files to a new branch; its folder is untouched", [["agents", "Save its work"]], async (t, g) => {
  const h = await agentRun(g, "[data-agent='58830']", "Save its work");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Copy 3 uncommitted files to a new branch?"), `it asks what it copies (${said})`);
  t.ok(said.includes("Codex keeps working; its folder isn't touched"), `and says the agent isn't disturbed (${said})`);
  t.eq((await g.mutations()).length, 0, "nothing ran yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("work_save");
  t.eq(call?.args, { path: AGENTS_API_AUTH, agent: "Codex" }, "work_save copies Codex's folder, by Codex's name");
  await g.waitPhase(h, "done");
  const label = await saidBy(h);
  t.ok(/^Saved to wat\/saved\/codex-\d{8}-\d{6}$/.test(label.trim()), `the button names the branch (${label})`);
  const m = await g.machine();
  t.eq(m.crew.agents.find((a) => a.pid === 58830)?.uncommittedFiles.length, 3, "Codex's 3 files are still uncommitted in its folder");
  t.eq(m.crew.saved.length, 1, "one branch was made");
  t.eq(m.crew.agents.length, 3, "every agent still runs");
});

flow("agents: Stop asks, naming the agent and its pid, then stops exactly it; its card and the red line go", [["agents", "Stop"]], async (t, g) => {
  const h = await agentRun(g, "[data-agent='58830']", "Stop");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Stop Codex in api-auth?") && said.includes("pid 58830"), `it names the agent, its folder and pid (${said})`);
  t.eq((await g.calls("process_kill")).length, 0, "nothing stopped yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("process_kill");
  t.eq(call?.args, { pid: 58830 }, "process_kill stops Codex's pid");
  await g.page.waitForFunction(() => /2 agents at work/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
  const m = await g.machine();
  t.eq(m.crew.agents.map((a) => a.pid), [52114, 61377], "only Codex stopped");
  t.eq(m.ports.map((p) => p.pid), [48211, 61904, 60233, 1877], "no server was touched");
  await g.page.waitForFunction(() => !document.querySelector("main [data-current] svg[data-links]"), null, { timeout: 6000 }).catch(() => {});
  t.eq(await g.screen.locator("svg[data-links]").count(), 0, "the red line is gone with it");
  t.eq(await g.screen.locator("[data-agent-clash]").count(), 0, "and no card says there's a clash");
});

flow("agents: Take it out of the file asks, then takes out only that saved approval; the key's card goes", [["agents", "Take it out of the file"]], async (t, g) => {
  const id = await keyIdOf(g, ".claude/settings.local.json");
  const h = await agentRun(g, `[data-key='${id}']`, "Take it out of the file");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Take this approval out of settings.local.json?"), `it names the file (${said})`);
  t.ok(said.includes("wat keeps a copy"), `and says wat keeps a copy (${said})`);
  t.eq((await g.mutations()).length, 0, "nothing ran yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("agent_key_remove");
  t.eq(call?.args, { file: "/Users/sam/code/api/.claude/settings.local.json", id }, "agent_key_remove takes out that key, in that file");
  t.ok(call?.ok, "it worked");
  await g.page.waitForFunction((k) => !document.querySelector(`main [data-current] [data-key='${k}']:not(.wat-row-out)`), id, { timeout: 10_000 });
  t.eq((await g.machine()).crew.keys.map((k) => k.rel), [".mcp.json"], "only that key is out");
  t.ok(await g.sees("1 key saved in agent settings."), "the lede counts one key now");
});

flow("agents: Stop tracking the file asks, then untracks and ignores it; the pushed key still says it has left the machine", [["agents", "Stop tracking the file"]], async (t, g) => {
  const id = await keyIdOf(g, ".mcp.json");
  const h = await agentRun(g, `[data-key='${id}']`, "Stop tracking the file");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Stop tracking .mcp.json and ignore it?") && said.includes("the file stays on disk"), `it says what changes (${said})`);
  await beat(g);
  await g.press(h);
  await g.settled("gitignore_add");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["git_untrack", "gitignore_add"], "untrack, then ignore");
  t.has(muts[0]?.args, { repo: API, path: ".mcp.json" }, "git_untrack args");
  t.has(muts[1]?.args, { repo: API, pattern: ".mcp.json" }, "gitignore_add args");
  await g.waitPhase(h, "done").catch(() => {});
  const m = await g.machine();
  t.ok(m.repos[API].ignore.includes(".mcp.json"), ".mcp.json is in api's .gitignore");
  t.eq(m.crew.keys.find((k) => k.rel === ".mcp.json")?.git, "pushed", "the key is still in a pushed commit");
  await g.page.waitForFunction(() => !/Stop tracking the file/.test(document.querySelector("main [data-current] [data-git=pushed]")?.textContent ?? "x"), null, { timeout: 8000 }).catch(() => {});
  t.ok(await g.screen.locator(`[data-key='${id}']`).getByText("it has left this machine. Replace it.", { exact: false }).isVisible(), "the card still says to replace it");
  t.eq(await g.screen.locator(`[data-key='${id}']`).getByRole("button", { name: "Stop tracking the file" }).count(), 0, "and no longer offers to stop tracking it");
});

flow("agents: Add it to .gitignore adds that one file, and the key's card says git ignores it now", [["agents", "Add it to .gitignore"]], async (t, g) => {
  const id = await keyIdOf(g, ".claude/settings.local.json");
  const h = await agentRun(g, `[data-key='${id}']`, "Add it to .gitignore");
  await g.press(h);
  const call = await g.settled("gitignore_add");
  t.eq(call?.args, { repo: API, pattern: ".claude/settings.local.json" }, "gitignore_add adds exactly that file");
  t.eq((await g.mutations()).length, 1, "nothing else ran");
  await g.page.waitForFunction((k) => /git ignores this file/.test(document.querySelector(`main [data-current] [data-key='${k}']`)?.textContent ?? ""), id, { timeout: 8000 }).catch(() => {});
  t.ok(await g.screen.locator(`[data-key='${id}']`).getByText("git ignores this file, so it stays on this machine.").isVisible(), "the card says git ignores it now");
  t.ok(await g.sees("1 key saved in agent settings."), "an ignored key isn't counted in the lede");
});

flow("agents: Replace it at opens that site's keys page, asks nothing, changes nothing", [["agents", /^Replace it at /]], async (t, g) => {
  await g.screen.getByRole("button", { name: "Replace it at GitHub" }).click();
  const c = await g.settled("key_page_open");
  t.eq(c?.args, { site: "GitHub" }, "key_page_open args");
  t.eq(c?.result?.url ?? (await g.calls("key_page_open"))[0]?.result?.url, "https://github.com/settings/tokens", "GitHub's tokens page");
  await g.screen.getByRole("button", { name: "Replace it at Anthropic" }).click();
  const a = await g.settled("key_page_open", 2);
  t.eq(a?.args, { site: "Anthropic" }, "the other key's own site");
  t.eq((await g.mutations()).map((m) => m.tool), ["key_page_open", "key_page_open"], "nothing else ran");
});

flow("agents: Save its work fails, the card says why and offers Try again; nothing was copied", [], async (t, g) => {
  const h = await agentRun(g, "[data-agent='61377']", "Save its work");
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("work_save failed on the demo machine (simulated)."), "the failure is on the screen");
  t.ok(await g.screen.locator("[data-agent='61377']").getByRole("button", { name: "Try again" }).isVisible(), "Try again, on that card");
  t.ok(await g.screen.locator("[data-agent='61377']").getByText("Gemini CLI", { exact: true }).isVisible(), "the card still says whose it is");
  t.eq((await g.machine()).crew.saved.length, 0, "no branch was made");
}).query = "&fail-tool=work_save";

flow("agents: an agent that ends by itself leaves its card on the next read; the others stay", [], async (t, g) => {
  await g.page.evaluate(() => {
    const crew = window.__watGallery.machine.crew;
    crew.agents = crew.agents.filter((a) => a.pid !== 61377);
  });
  await g.page.clock.runFor(6000);
  await g.page.waitForFunction(() => /2 agents at work/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
  t.eq(await g.screen.locator("[data-agent]:not(.wat-row-out)").count(), 2, "two cards");
  t.eq((await g.mutations()).length, 0, "wat changed nothing");
});

module.exports = { saidBy };
