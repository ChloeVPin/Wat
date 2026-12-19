#!/usr/bin/env node
// `pnpm check`'s size step: no source file over 800 lines, so a new part gets its own file.
//
// The files below were over that when the check came in (Dec 17, 2026). Each may stay as long as
// its cap and no longer: the cap is its length then, rounded up, so wiring a feature in fits and
// growing past it is a choice made here, with the reason beside it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIMIT = 800;
const CAPS = {
  "apps/web-demo/src/sim.ts": [1400, "the demo machine: one closure over its whole state"],
  "evals/electron-e2e.cjs": [1400, "one run of the real app, step by step"],
  "apps/panel/src/main/index.ts": [1300, "the main process: its windows, bridge and IPC share state"],
  "apps/panel/src/renderer/terminal.ts": [1100, "the terminal page: its tabs share state"],
  "apps/web-demo/src/App.tsx": [1170, "the demo page: one component (0.1.8's three scenes wire in here, their parts in files of their own)"],
  "packages/library/src/host/PanelView.tsx": [1000, "one component (its parts are in host/panel/)"],
  "packages/library/src/components/shared.tsx": [1000, "the components every screen shares"],
  "apps/web-demo/src/landing/ScrollDuck.tsx": [1000, "the landing page's duck and its hops"],
  "apps/web-demo/src/landing/landing.css": [1000, "the landing page's styles"],
  "evals/e2e-tier2.cjs": [1000, "the second tier of the real app's checks"],
  "packages/tools/src/autoruns.ts": [1000, "what runs on its own in a folder: one rule per kind of file"],
  "packages/library/src/ink/ink.tsx": [900, "the ink: pens, boxes and their motion"],
  "apps/panel/src/main/terminal/window.ts": [900, "the terminal window and its panel view"],
  "packages/tools/src/risk.ts": [900, "how risky a command is: one rule per command family"],
  "evals/checks.test.ts": [900, "the evals' own checks"],
};

const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter((f) => /\.(ts|tsx|cjs|mjs|js|css)$/.test(f) && !/(^|\/)(node_modules|dist|out)\//.test(f) && !f.startsWith("apps/web-demo/public/") && !f.includes(".generated."));
const over = [];
let checked = 0;
for (const f of files) {
  const abs = path.join(ROOT, f);
  if (!fs.existsSync(abs)) continue;
  checked++;
  const lines = fs.readFileSync(abs, "utf8").split("\n").length - 1;
  const cap = CAPS[f]?.[0] ?? LIMIT;
  if (lines > cap) over.push(`${f}: ${lines} lines, over ${cap}${CAPS[f] ? ` (its cap: ${CAPS[f][1]})` : ""}`);
}
for (const f of Object.keys(CAPS)) if (!files.includes(f)) over.push(`${f} is listed in scripts/sizes.mjs but is gone: take it off the list`);
if (over.length) {
  console.log(`${over.length} file(s) too long. Split by what each part does, or raise a cap in scripts/sizes.mjs with its reason:`);
  for (const o of over) console.log(`  ${o}`);
  process.exit(1);
}
console.log(`${checked} files, none over ${LIMIT} lines (${Object.keys(CAPS).length} capped longer, see scripts/sizes.mjs)`);
