/**
 * Runs before every test file. Points HOME / WAT_HOME / WAT_ROOTS at a throwaway directory
 * so that no test can touch the real home directory, Trash or config, even if it forgets
 * to call sandbox() before creating tools.
 */
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "wat-test-default-")));
process.env.HOME = path.join(base, "home");
process.env.WAT_HOME = path.join(base, "home", ".wat");
process.env.WAT_ROOTS = path.join(base, "home", "code");
mkdirSync(process.env.WAT_ROOTS, { recursive: true });
delete process.env.XDG_DATA_HOME;
