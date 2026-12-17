/**
 * wat's shell notes for Python.
 */
import type { ShellNote } from "./types.ts";
import { PKG, NOTHING, BY_WAT, SCRIPT_ARGS } from "./common.ts";

export const PYTHON_NOTES: ShellNote[] = [
  /* ── Python ── */
  {
    id: "shell.venv", page: "python", canon: "python3 -m venv .venv",
    head: [["python3", "-m", "venv"], ["python", "-m", "venv"]], says: "make a virtual environment: a Python of this project's own",
    args: [{ says: "the folder it goes in", re: /^(?!-)[\w./~-]+$/ }],
    reads: NOTHING,
    changes: "a new folder with its own python and pip",
    undo: `${BY_WAT}; delete the folder`,
    also: "Nothing uses it until you activate it: `source .venv/bin/activate`.",
  },
  {
    id: "shell.activate", page: "python", canon: "source .venv/bin/activate",
    head: [["source"], ["."]], says: "run a script inside this terminal itself",
    args: [{ says: "the venv's script: its python and pip come first on PATH", re: /^[\w./~-]*bin\/activate$/ }],
    reads: "the script",
    changes: "this terminal only: python and pip are now the venv's",
    undo: "`deactivate`",
  },
  {
    id: "shell.pip-install", page: "python", canon: "pip install <package>",
    head: [["pip", "install"], ["pip3", "install"], ["python3", "-m", "pip", "install"], ["python", "-m", "pip", "install"]],
    says: "download and install Python packages",
    flags: [
      { f: ["-r", "--requirement"], v: /^(?!-)\S+$/, says: "every package listed in this file" },
      { f: ["-U", "--upgrade"], says: "to the newest version, even if one is installed" },
      { f: ["-e", "--editable"], v: /^(?!-)\S+$/, says: "this project, so edits to its code apply at once" },
      { f: ["--user"], says: "into your own folder, not the system Python's" },
    ],
    args: [{ says: "the package", re: PKG, many: true, opt: true }],
    reads: "PyPI, over the network",
    changes: "packages in this Python (the venv's, when one is active)",
    undo: `${BY_WAT}; \`pip uninstall\` removes one`,
  },
  {
    id: "shell.pip-uninstall", page: "python", canon: "pip uninstall <package>",
    head: [["pip", "uninstall"], ["pip3", "uninstall"], ["python3", "-m", "pip", "uninstall"], ["python", "-m", "pip", "uninstall"]],
    says: "remove Python packages",
    flags: [{ f: ["-y", "--yes"], says: "don't ask before removing", without: "pip asks first" }],
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "the installed packages",
    changes: "packages in this Python",
    undo: `${BY_WAT}; \`pip install\` it again`,
  },
  {
    id: "shell.python", page: "python", canon: "python3 <file>",
    head: [["python3"], ["python"]], says: "run a Python file",
    args: [{ says: "the file", re: /^(?!-)[\w./~-]+\.py$/ }],
    rest: { ...SCRIPT_ARGS, all: true },
    reads: "the file",
    changes: "whatever the file does: it's the project's own",
    undo: `${BY_WAT}: it depends on the file`,
  },
];
