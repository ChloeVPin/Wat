/**
 * Runs before every test file. Points HOME / WAT_HOME / WAT_ROOTS at a throwaway directory
 * so that no test can touch the real home directory, Trash or config, even if it forgets
 * to call sandbox() before creating tools.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";
import { sandboxes } from "./helpers.ts";

const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "wat-test-default-")));
process.env.HOME = path.join(base, "home");
process.env.WAT_HOME = path.join(base, "home", ".wat");
process.env.WAT_ROOTS = path.join(base, "home", "code");
mkdirSync(process.env.WAT_ROOTS, { recursive: true });
delete process.env.XDG_DATA_HOME;

// When the file is done (after its own afterAll hooks), nothing it made stays in the temp dir.
afterAll(() => {
  for (const d of [base, ...sandboxes.splice(0)]) rmSync(d, { recursive: true, force: true });
});
