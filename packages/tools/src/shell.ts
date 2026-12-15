/**
 * wat's shell notes: the hand-written dictionary behind "how?" for commands wat only copies or
 * opens (a copy button's text, an open_url button), where no tool's own note applies.
 *
 * Each note is a command's fixed words (its head), the flags wat has notes on, and its arguments.
 * A segment is explained only when every word in it is accounted for: one flag wat has no note on
 * and the segment is drawn whole, saying which flag, never a guess. Every flag here was checked
 * against the program's own --help, man page or documentation before it was written down.
 *
 * Like notes.ts: no model writes any of this, and opening a fold reads only this module.
 */
import type { Part, PageId } from "./notes.ts";

type Tok = string | RegExp;
/** One flag: its spellings (a word, or a pattern for attached values like -iTCP:3000). */
export type Flag = {
  f: Tok[];
  /** takes the next word as its value, which must fit */
  v?: RegExp;
  /** ...only when the next word fits (lsof -i :3000 and lsof -i alike) */
  vOpt?: boolean;
  says: string;
  without?: string;
};
/** One argument, in order. `says` by value: only those values are known (chmod's modes). */
export type Arg = {
  says: string | Record<string, string>; re?: RegExp; many?: boolean; opt?: boolean;
  /** shown on the part: what happens without it */
  without?: string;
  /** said when it is left out */
  none?: string;
};

export type ShellNote = {
  id: string;
  page: PageId;
  canon: string;
  /** the command's fixed words; any of these spellings */
  head: Tok[][];
  says: string;
  without?: string;
  flags?: Flag[];
  args?: Arg[];
  /** what follows `--` (or, with `all`, everything after the head) goes on as is: wat has no notes on it */
  rest?: { says: string; all?: boolean };
  /** one of these flags must be there */
  need?: string[];
  reads: string;
  changes: string;
  undo: string;
  also?: string;
};

/* ── words that recur ── */
const VERSION = /^(?:v?\d+(?:\.\d+){0,2}|node|lts\/\*|lts\/[a-z]+|latest)$/;
const PKG = /^(?!-)[@\w./:^~<>=*-]+$/;
const BRANCH = /^(?![-.])[\w./@{}-]+$/;
const NOT_RUN = "nothing to undo";
const NOTHING = "nothing";
const BY_WAT = "can't be undone by wat";
const SCRIPT_ARGS = { says: "handed to it as is: what they mean is up to it" };

export const SHELL_NOTES: ShellNote[] = [
  /* ── Node versions ── */
  {
    id: "shell.nvm-install", page: "node", canon: "nvm install <version>",
    head: [["nvm", "install"]], says: "download and install a Node version, then use it here",
    flags: [{ f: ["--lts"], says: "the newest long-term-support release" }],
    args: [{ says: "which version: a number alone means its newest release", re: VERSION, opt: true, none: "No version given: nvm reads it from `.nvmrc`." }],
    reads: "nodejs.org, over the network",
    changes: "a new Node in ~/.nvm; this terminal switches to it",
    undo: "remove it with `nvm uninstall` and its version",
    also: "This terminal only: new ones start on nvm's default (`nvm alias default`).",
  },
  {
    id: "shell.nvm-use", page: "node", canon: "nvm use <version>",
    head: [["nvm", "use"]], says: "switch this terminal to an installed Node version",
    flags: [{ f: ["--lts"], says: "the newest long-term-support release you have" }],
    args: [{ says: "which version", re: VERSION, opt: true, none: "No version given: nvm reads it from `.nvmrc`." }],
    reads: "the versions nvm has installed",
    changes: "which Node this terminal runs; nothing on disk",
    undo: "`nvm use` the old version, or open a new terminal",
  },
  {
    id: "shell.nvm-default", page: "node", canon: "nvm alias default <version>",
    head: [["nvm", "alias", "default"]], says: "the version every new terminal starts with",
    args: [{ says: "which version", re: VERSION }],
    reads: NOTHING,
    changes: "nvm's default; this terminal keeps the Node it has",
    undo: "`nvm alias default` the old version",
  },
  {
    id: "shell.fnm-install", page: "node", canon: "fnm install <version>",
    head: [["fnm", "install"]], says: "download and install a Node version",
    flags: [{ f: ["--lts"], says: "the newest long-term-support release" }],
    args: [{ says: "which version: a number alone means its newest release", re: VERSION, opt: true }],
    reads: "nodejs.org, over the network",
    changes: "a new Node in fnm's folder",
    undo: "remove it with `fnm uninstall` and its version",
  },
  {
    id: "shell.fnm-use", page: "node", canon: "fnm use <version>",
    head: [["fnm", "use"]], says: "switch this terminal to that Node version",
    flags: [{ f: ["--install-if-missing"], says: "install it first if it isn't yet" }],
    args: [{ says: "which version", re: VERSION, opt: true }],
    reads: "the versions fnm has installed",
    changes: "which Node this terminal runs",
    undo: "`fnm use` the old version, or open a new terminal",
  },
  {
    id: "shell.fnm-default", page: "node", canon: "fnm default <version>",
    head: [["fnm", "default"]], says: "make that version fnm's default",
    args: [{ says: "which version", re: VERSION }],
    reads: NOTHING,
    changes: "fnm's default version",
    undo: "`fnm default` the old version",
  },
  {
    id: "shell.volta-install", page: "node", canon: "volta install node@<version>",
    head: [["volta", "install"]], says: "set your default version of a tool, fetching it if needed",
    args: [{ says: "the tool and version: node@22", re: /^(?:node|npm|pnpm|yarn)(?:@[\w.^~*-]+)?$/, many: true }],
    reads: "the network, unless it's already fetched",
    changes: "the version you get outside pinned projects",
    undo: `${BY_WAT}; \`volta install\` the old version`,
  },
  {
    id: "shell.volta-pin", page: "node", canon: "volta pin node@<version>",
    head: [["volta", "pin"]], says: "write the version this project uses into its package.json",
    args: [{ says: "the tool and version: node@22", re: /^(?:node|npm|pnpm|yarn)(?:@[\w.^~*-]+)?$/, many: true }],
    reads: "the network, unless it's already fetched",
    changes: "package.json",
    undo: `${BY_WAT}; pin the old version`,
  },
  {
    id: "shell.corepack-enable", page: "node", canon: "corepack enable",
    head: [["corepack", "enable"]], says: "put pnpm and Yarn on your PATH, at the version each project asks for",
    args: [{ says: "only these managers", re: /^(?:pnpm|yarn|npm)$/, many: true, opt: true }],
    reads: NOTHING,
    changes: "adds small launchers next to Node",
    undo: "`corepack disable`",
  },
  /* ── npm ── */
  {
    id: "shell.npm-install-all", page: "node", canon: "npm install",
    head: [["npm", "install"], ["npm", "i"]], says: "install everything package.json lists",
    flags: [
      { f: ["--legacy-peer-deps"], says: "ignore peer dependency conflicts", without: "npm stops on a conflict" },
      { f: ["--ignore-scripts"], says: "don't run the packages' install scripts" },
    ],
    reads: "package.json, the lockfile and the npm registry",
    changes: "node_modules, and package-lock.json if it was out of date",
    undo: BY_WAT,
  },
  {
    id: "shell.npm-install", page: "node", canon: "npm install <package>",
    head: [["npm", "install"], ["npm", "i"], ["npm", "add"]], says: "download a package and list it in package.json",
    flags: [
      { f: ["-D", "--save-dev"], says: "as a dev dependency", without: "a regular dependency" },
      { f: ["-g", "--global"], says: "for your whole machine, not this project" },
      { f: ["--ignore-scripts"], says: "don't run its install scripts" },
      { f: ["--legacy-peer-deps"], says: "ignore peer dependency conflicts" },
    ],
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "the npm registry, over the network",
    changes: "package.json, the lockfile and node_modules (with -g, npm's global folder instead)",
    undo: `${BY_WAT}; \`npm uninstall\` removes it`,
  },
  {
    id: "shell.npm-ci", page: "node", canon: "npm ci",
    head: [["npm", "ci"]], says: "a clean install: exactly what package-lock.json says",
    flags: [{ f: ["--ignore-scripts"], says: "don't run the packages' install scripts" }],
    reads: "package-lock.json and the npm registry",
    changes: "node_modules is deleted and installed fresh; package.json and the lockfile stay",
    undo: BY_WAT,
  },
  {
    id: "shell.npm-uninstall", page: "node", canon: "npm uninstall <package>",
    head: [["npm", "uninstall"], ["npm", "remove"], ["npm", "rm"], ["npm", "un"]], says: "remove a package",
    flags: [{ f: ["-g", "--global"], says: "the one installed for your whole machine" }],
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "package.json",
    changes: "package.json, the lockfile and node_modules",
    undo: `${BY_WAT}; \`npm install\` it again`,
  },
  {
    id: "shell.npm-run", page: "node", canon: "npm run <script>",
    head: [["npm", "run"], ["npm", "run-script"]], says: "run one of package.json's scripts",
    args: [{ says: "the script's name", re: /^(?!-)[\w:.-]+$/ }],
    rest: { says: "-- : what follows goes to the script, not to npm" },
    reads: "package.json's scripts",
    changes: "whatever that script does: it's the project's own",
    undo: `${BY_WAT}: it depends on the script`,
  },
  {
    id: "shell.npm-start", page: "node", canon: "npm start",
    head: [["npm", "start"], ["npm", "test"], ["npm", "t"]], says: "run the package.json script of that name",
    rest: { says: "-- : what follows goes to the script, not to npm" },
    reads: "package.json's scripts",
    changes: "whatever that script does: it's the project's own",
    undo: `${BY_WAT}: it depends on the script`,
  },
  {
    id: "shell.npm-cache-clean", page: "node", canon: "npm cache clean --force",
    head: [["npm", "cache", "clean"]], says: "empty npm's download cache",
    flags: [{ f: ["--force"], says: "npm insists on it: it won't clean without", without: "npm refuses" }],
    need: ["--force"],
    reads: NOTHING,
    changes: "npm's cache folder; packages download again next time",
    undo: "nothing to put back: npm downloads them again",
  },
  {
    id: "shell.npm-view", page: "node", canon: "npm view <package> versions",
    head: [["npm", "view"], ["npm", "info"], ["npm", "show"]], says: "ask the registry about a package",
    args: [{ says: "the package", re: PKG }, { says: "just this field", re: /^[\w.]+$/, opt: true }],
    reads: "the npm registry, over the network",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.npm-config-set", page: "node", canon: "npm config set <key> <value>",
    head: [["npm", "config", "set"]], says: "save an npm setting for you",
    args: [{ says: "the setting (key=value, or key then value)", re: /^(?!-)\S+$/, many: true }],
    reads: NOTHING,
    changes: "your ~/.npmrc",
    undo: "`npm config delete` with the setting's name",
  },
  {
    id: "shell.npx", page: "node", canon: "npx <package>",
    head: [["npx"]], says: "run a package's command, downloading it first if needed",
    args: [{ says: "the package", re: PKG }],
    rest: { says: "handed to it as is: what they mean is up to it", all: true },
    reads: "node_modules, else the npm registry",
    changes: "whatever that command does; a download goes in npm's cache",
    undo: `${BY_WAT}: it depends on the command`,
  },
  /* ── pnpm ── */
  {
    id: "shell.pnpm-install", page: "node", canon: "pnpm install",
    head: [["pnpm", "install"], ["pnpm", "i"]], says: "install everything package.json lists",
    flags: [{ f: ["--frozen-lockfile"], says: "fail instead of changing the lockfile" }],
    reads: "package.json, pnpm-lock.yaml and the registry",
    changes: "node_modules, and pnpm-lock.yaml if it was out of date",
    undo: BY_WAT,
  },
  {
    id: "shell.pnpm-add", page: "node", canon: "pnpm add <package>",
    head: [["pnpm", "add"]], says: "download a package and list it in package.json",
    flags: [
      { f: ["-D", "--save-dev"], says: "as a dev dependency", without: "a regular dependency" },
      { f: ["-g", "--global"], says: "for your whole machine, not this project" },
    ],
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "the npm registry, over the network",
    changes: "package.json, pnpm-lock.yaml and node_modules",
    undo: `${BY_WAT}; \`pnpm remove\` takes it out`,
  },
  {
    id: "shell.pnpm-remove", page: "node", canon: "pnpm remove <package>",
    head: [["pnpm", "remove"], ["pnpm", "rm"], ["pnpm", "uninstall"], ["pnpm", "un"]], says: "remove a package",
    flags: [{ f: ["-g", "--global"], says: "the one installed for your whole machine" }],
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "package.json",
    changes: "package.json, pnpm-lock.yaml and node_modules",
    undo: `${BY_WAT}; \`pnpm add\` it again`,
  },
  {
    id: "shell.pnpm-run", page: "node", canon: "pnpm run <script>",
    head: [["pnpm", "run"], ["pnpm", "run-script"]], says: "run one of package.json's scripts",
    args: [{ says: "the script's name", re: /^(?!-)[\w:.-]+$/ }],
    rest: { ...SCRIPT_ARGS, all: true },
    reads: "package.json's scripts",
    changes: "whatever that script does: it's the project's own",
    undo: `${BY_WAT}: it depends on the script`,
  },
  {
    // `pnpm dev`: not one of pnpm's own commands, so pnpm runs the script, or the installed tool, of that name
    id: "shell.pnpm-script", page: "node", canon: "pnpm <script>",
    head: [["pnpm", /^(?!(?:add|audit|bin|c|cache|cat-file|cat-index|catalog|completion|config|create|deploy|dlx|doctor|env|exec|fetch|find-hash|help|i|import|init|install|install-test|it|licenses|link|list|ln|ls|outdated|pack|patch|patch-commit|patch-remove|prune|publish|rb|rebuild|recursive|remove|rm|root|run|run-script|self-update|server|setup|store|un|uninstall|unlink|up|update|upgrade|why|x)$)[a-z][\w:.-]*$/]],
    says: "run package.json's script of that name, or the project's installed tool if there's no such script",
    rest: { ...SCRIPT_ARGS, all: true },
    reads: "package.json's scripts",
    changes: "whatever that script or tool does",
    undo: `${BY_WAT}: it depends on the script`,
  },
  /* ── yarn ── */
  {
    id: "shell.yarn-install", page: "node", canon: "yarn install",
    head: [["yarn", "install"], ["yarn"]], says: "install everything package.json lists",
    flags: [{ f: ["--frozen-lockfile"], says: "fail instead of changing yarn.lock" }],
    reads: "package.json, yarn.lock and the registry",
    changes: "node_modules, and yarn.lock if it was out of date",
    undo: BY_WAT,
  },
  {
    id: "shell.yarn-add", page: "node", canon: "yarn add <package>",
    head: [["yarn", "add"]], says: "download a package and list it in package.json",
    flags: [{ f: ["-D", "--dev"], says: "as a dev dependency", without: "a regular dependency" }],
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "the npm registry, over the network",
    changes: "package.json, yarn.lock and node_modules",
    undo: `${BY_WAT}; \`yarn remove\` takes it out`,
  },
  {
    id: "shell.yarn-remove", page: "node", canon: "yarn remove <package>",
    head: [["yarn", "remove"]], says: "remove a package",
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "package.json",
    changes: "package.json, yarn.lock and node_modules",
    undo: `${BY_WAT}; \`yarn add\` it again`,
  },
  {
    id: "shell.yarn-run", page: "node", canon: "yarn run <script>",
    head: [["yarn", "run"]], says: "run one of package.json's scripts",
    args: [{ says: "the script's name", re: /^(?!-)[\w:.-]+$/ }],
    rest: { ...SCRIPT_ARGS, all: true },
    reads: "package.json's scripts",
    changes: "whatever that script does: it's the project's own",
    undo: `${BY_WAT}: it depends on the script`,
  },
  {
    id: "shell.yarn-script", page: "node", canon: "yarn <script>",
    head: [["yarn", /^(?!(?:access|add|audit|autoclean|bin|cache|check|config|create|exec|generate-lock-entry|global|help|import|info|init|install|licenses|link|list|login|logout|node|outdated|owner|pack|policies|publish|remove|run|tag|team|unlink|unplug|upgrade|upgrade-interactive|version|versions|why|workspace|workspaces)$)[a-z][\w:.-]*$/]],
    says: "run package.json's script of that name, or the project's installed tool if there's no such script",
    rest: { ...SCRIPT_ARGS, all: true },
    reads: "package.json's scripts",
    changes: "whatever that script or tool does",
    undo: `${BY_WAT}: it depends on the script`,
  },
  /* ── bun ── */
  {
    id: "shell.bun-install", page: "node", canon: "bun install",
    head: [["bun", "install"], ["bun", "i"]], says: "install everything package.json lists",
    reads: "package.json, bun's lockfile and the registry",
    changes: "node_modules, and the lockfile if it was out of date",
    undo: BY_WAT,
  },
  {
    id: "shell.bun-add", page: "node", canon: "bun add <package>",
    head: [["bun", "add"], ["bun", "a"]], says: "download a package and list it in package.json",
    flags: [{ f: ["-d", "--dev"], says: "as a dev dependency", without: "a regular dependency" }],
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "the npm registry, over the network",
    changes: "package.json, bun's lockfile and node_modules",
    undo: `${BY_WAT}; \`bun remove\` takes it out`,
  },
  {
    id: "shell.bun-remove", page: "node", canon: "bun remove <package>",
    head: [["bun", "remove"], ["bun", "rm"]], says: "remove a package",
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "package.json",
    changes: "package.json, bun's lockfile and node_modules",
    undo: `${BY_WAT}; \`bun add\` it again`,
  },
  {
    id: "shell.bun-run", page: "node", canon: "bun run <script>",
    head: [["bun", "run"]], says: "run a package.json script, or a file, with Bun",
    args: [{ says: "the script or file", re: /^(?!-)[\w:./-]+$/ }],
    rest: { ...SCRIPT_ARGS, all: true },
    reads: "package.json's scripts",
    changes: "whatever that script does: it's the project's own",
    undo: `${BY_WAT}: it depends on the script`,
  },
  {
    id: "shell.node", page: "node", canon: "node <file>",
    head: [["node"]], says: "run a JavaScript file with Node",
    args: [{ says: "the file", re: /^(?!-)[\w./~-]+\.(?:c|m)?js$/ }],
    rest: { ...SCRIPT_ARGS, all: true },
    reads: "the file",
    changes: "whatever the file does: it's the project's own",
    undo: `${BY_WAT}: it depends on the file`,
  },
  {
    id: "shell.version", page: "shell", canon: "node --version",
    head: [
      ["node", "-v"], ["node", "--version"], ["npm", "-v"], ["npm", "--version"], ["pnpm", "-v"], ["pnpm", "--version"],
      ["yarn", "-v"], ["yarn", "--version"], ["bun", "-v"], ["bun", "--version"], ["python3", "--version"], ["python3", "-V"],
      ["python", "--version"], ["python", "-V"], ["pip", "--version"], ["pip3", "--version"], ["git", "--version"], ["docker", "--version"],
    ],
    says: "print which version you have",
    reads: "the program itself",
    changes: NOTHING,
    undo: NOT_RUN,
  },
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
  /* ── system packages ── */
  {
    id: "shell.brew-install", page: "system", canon: "brew install <formula>",
    head: [["brew", "install"]], says: "install a package with Homebrew",
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "Homebrew's servers, over the network",
    changes: "Homebrew's folder; it may also upgrade packages that depend on it",
    undo: `${BY_WAT}; \`brew uninstall\` removes it`,
  },
  {
    id: "shell.brew-upgrade", page: "system", canon: "brew upgrade",
    head: [["brew", "upgrade"]], says: "update outdated Homebrew packages",
    args: [{ says: "only these", re: PKG, many: true, opt: true, none: "No names given: every outdated package." }],
    reads: "Homebrew's servers, over the network",
    changes: "installed packages get their newest versions",
    undo: BY_WAT,
  },
  {
    id: "shell.brew-services", page: "system", canon: "brew services start <formula>",
    head: [["brew", "services", "start"], ["brew", "services", "restart"]], says: "start a background service, and again at every login",
    args: [{ says: "the service, by its Homebrew name", re: PKG }],
    reads: NOTHING,
    changes: "the service runs, now and after you log in",
    undo: "stop it with `brew services stop`",
  },
  {
    id: "shell.brew-services-stop", page: "system", canon: "brew services stop <formula>",
    head: [["brew", "services", "stop"]], says: "stop a background service, and stop it starting at login",
    args: [{ says: "the service, by its Homebrew name", re: PKG }],
    reads: NOTHING,
    changes: "the service stops",
    undo: "start it with `brew services start`",
  },
  {
    id: "shell.apt-install", page: "system", canon: "apt install <package>",
    head: [["apt", "install"], ["apt-get", "install"]], says: "install a system package (Debian, Ubuntu)",
    flags: [{ f: ["-y", "--yes"], says: "answer yes to its questions", without: "apt asks before installing" }],
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "your package sources, over the network",
    changes: "system packages, for every user of this machine",
    undo: `${BY_WAT}; \`apt remove\` it`,
  },
  {
    id: "shell.apt-update", page: "system", canon: "apt update",
    head: [["apt", "update"], ["apt-get", "update"]], says: "refresh the list of packages apt can install",
    reads: "your package sources, over the network",
    changes: "apt's package list; nothing is installed",
    undo: NOT_RUN,
  },
  /* ── ports & processes ── */
  {
    id: "shell.lsof", page: "ports", canon: "lsof -i :<port>",
    head: [["lsof"]], says: "list open files, network connections included",
    flags: [
      { f: [/^-i(?:4|6)?(?:TCP|UDP)?(?::[\w,-]+)?$/], v: /^:[\w,-]+$/, vOpt: true, says: "network connections (on this port)" },
      { f: [/^-sTCP:LISTEN$/], says: "only ones listening" },
      { f: ["-n"], says: "show addresses as numbers, not names" },
      { f: ["-P"], says: "show ports as numbers, not names" },
      { f: ["-nP", "-Pn"], says: "addresses and ports as numbers" },
      { f: ["-t"], says: "print only the process ids" },
    ],
    reads: "which process holds what",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.ps", page: "ports", canon: "ps aux",
    head: [["ps", "aux"], ["ps", "-ef"], ["ps", "-e"], ["ps"]], says: "list processes",
    flags: [{ f: ["-p"], v: /^(?:\d+|<\w+>)$/, says: "just this process id" }],
    reads: "the process list",
    changes: NOTHING,
    undo: NOT_RUN,
    also: "`aux`: every process with who runs it; `-ef`: every process, full command.",
  },
  {
    id: "shell.kill", page: "ports", canon: "kill <pid>",
    head: [["kill"]], says: "ask a process to quit",
    flags: [
      { f: ["-9", "-KILL", "-SIGKILL"], says: "force it: no time to tidy up", without: "the polite ask, it may tidy up first" },
      { f: ["-15", "-TERM", "-SIGTERM"], says: "the polite ask (the default)" },
    ],
    args: [{ says: "which one: its process id", re: /^(?:\d+|<\w+>)$/, many: true }],
    reads: NOTHING,
    changes: "the process stops; what it hadn't saved is gone",
    undo: "can't be undone; start it again",
  },
  {
    id: "shell.pkill", page: "ports", canon: "pkill <name>",
    head: [["pkill"]], says: "ask every process whose name matches to quit",
    flags: [
      { f: ["-f", "--full"], says: "match the whole command line, not just the name" },
      { f: ["-x", "--exact"], says: "the name must match exactly" },
      { f: ["-9", "-KILL"], says: "force it: no time to tidy up" },
    ],
    args: [{ says: "the pattern to match", re: /^(?!-).+$/ }],
    reads: "the process list",
    changes: "every matching process stops, perhaps more than one",
    undo: "can't be undone; start them again",
  },
  /* ── git ── */
  {
    id: "shell.git-status", page: "git", canon: "git status",
    head: [["git", "status"]], says: "show what's changed and not committed",
    flags: [{ f: ["-s", "--short"], says: "one line per file" }],
    reads: "your files and git's index",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.git-fetch", page: "git", canon: "git fetch",
    head: [["git", "fetch"]], says: "download the remote's new commits, without touching your branch",
    flags: [
      { f: ["--all"], says: "from every remote" },
      { f: ["-p", "--prune"], says: "forget remote branches that were deleted there" },
    ],
    args: [{ says: "the remote", re: BRANCH, opt: true }],
    reads: "the remote, over the network",
    changes: "your copy of the remote's branches (origin/…); your branches and files stay",
    undo: "nothing of yours changed",
  },
  {
    id: "shell.git-clone", page: "git", canon: "git clone <url>",
    head: [["git", "clone"]], says: "download a repo, with all its history, into a new folder",
    flags: [
      { f: ["--depth"], v: /^\d+$/, says: "only that many of the latest commits" },
      { f: ["-b", "--branch"], v: BRANCH, says: "check out this branch, not the default one" },
      { f: ["--recurse-submodules"], says: "and the repos it points to inside it" },
    ],
    args: [
      { says: "where the repo is", re: /^(?:https?:\/\/|ssh:\/\/|git@|file:\/\/)\S+$/ },
      { says: "the folder to put it in", re: /^(?!-)[\w./~-]+$/, opt: true, none: "a folder named after the repo, here" },
    ],
    reads: "the repo, over the network",
    changes: "a new folder here; nothing else",
    undo: "move the new folder to the Trash",
    also: "git doesn't bring a repo's own git hooks along, so cloning runs none. Opening the folder in an editor, or starting an agent in it, can run things: `wat what runs here` shows what.",
  },
  {
    id: "shell.git-pull", page: "git", canon: "git pull",
    head: [["git", "pull"]], says: "fetch the remote's new commits and bring them into your branch",
    flags: [
      { f: ["--rebase", "-r"], says: "replay your commits on top", without: "git merges, or stops to ask" },
      { f: ["--ff-only"], says: "only if no merge is needed; else stop" },
    ],
    args: [{ says: "the remote", re: BRANCH, opt: true }, { says: "the branch", re: BRANCH, opt: true }],
    reads: "the remote, over the network",
    changes: "your branch and your files",
    undo: BY_WAT,
  },
  {
    id: "shell.git-push", page: "git", canon: "git push",
    head: [["git", "push"]], says: "send your commits to the remote",
    flags: [{ f: ["-u", "--set-upstream"], says: "and remember it: plain git pull and push use it from now on" }],
    args: [{ says: "the remote", re: BRANCH, opt: true }, { says: "the branch", re: BRANCH, opt: true }],
    reads: "your branch",
    changes: "the remote: your commits leave this machine",
    undo: "a push can't be taken back",
  },
  {
    id: "shell.git-push-lease", page: "git", canon: "git push --force-with-lease",
    head: [["git", "push"]], says: "send your commits to the remote",
    flags: [
      { f: ["--force-with-lease"], says: "and replace the branch there, unless it moved after your last fetch", without: "git refuses a push that would drop commits there; --force replaces whatever is there" },
      { f: ["-u", "--set-upstream"], says: "and remember it: plain git pull and push use it from now on" },
    ],
    need: ["--force-with-lease"],
    args: [{ says: "the remote", re: BRANCH, opt: true }, { says: "the branch, or yours:theirs", re: /^(?![-.])[\w./@{}:-]+$/, opt: true }],
    reads: "your branch, and your copy of the remote's (origin/…)",
    changes: "the branch on the remote: commits only there are dropped from it",
    undo: "a push can't be taken back",
    also: "The lease only compares the remote with what your last fetch saw: commits you have already fetched don't stop it.",
  },
  {
    id: "shell.git-stash", page: "git", canon: "git stash",
    head: [["git", "stash", "push"], ["git", "stash"]], says: "put your uncommitted changes aside",
    flags: [
      { f: ["-u", "--include-untracked"], says: "new files too", without: "only files git already tracks" },
      { f: ["-m", "--message"], v: /^.+$/, says: "with this note" },
    ],
    reads: "your changes",
    changes: "your files go back to the last commit; the changes wait in the stash",
    undo: "`git stash pop` brings them back",
  },
  {
    id: "shell.git-stash-pop", page: "git", canon: "git stash pop",
    head: [["git", "stash", "pop"]], says: "bring back the last changes you put aside",
    reads: "the stash",
    changes: "your files; the stash entry goes, unless it hit a conflict",
    undo: BY_WAT,
    also: "On a conflict the stash is kept: fix the files, then `git stash drop`.",
  },
  {
    id: "shell.git-stash-list", page: "git", canon: "git stash list",
    head: [["git", "stash", "list"]], says: "list what you've put aside",
    reads: "the stash",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.git-rebase-continue", page: "git", canon: "git rebase --continue",
    head: [["git", "rebase", "--continue"]], says: "carry on replaying, after you fixed and added the conflicted files",
    reads: "the files you added",
    changes: "your branch: the next commits are replayed",
    undo: "`git rebase --abort`, while it's still going",
  },
  {
    id: "shell.git-rebase-abort", page: "git", canon: "git rebase --abort",
    head: [["git", "rebase", "--abort"]], says: "stop the rebase and put the branch back as it was",
    reads: NOTHING,
    changes: "your branch, back to before the rebase",
    undo: BY_WAT,
  },
  {
    id: "shell.git-merge-abort", page: "git", canon: "git merge --abort",
    head: [["git", "merge", "--abort"]], says: "stop the merge and go back to before it",
    reads: NOTHING,
    changes: "your branch and files, back to before the merge",
    undo: BY_WAT,
    also: "Changes you hadn't committed before the merge may not all come back.",
  },
  {
    id: "shell.git-switch", page: "git", canon: "git switch <branch>",
    head: [["git", "switch"]], says: "move to another branch",
    flags: [{ f: ["-c", "--create"], says: "make it first, from where you are" }],
    args: [{ says: "the branch", re: BRANCH }],
    reads: "the branch",
    changes: "which branch your files show; uncommitted changes come along",
    undo: "`git switch -` goes back",
    also: "git refuses if a change of yours would be overwritten.",
  },
  {
    id: "shell.git-checkout", page: "git", canon: "git checkout <branch>",
    head: [["git", "checkout"]], says: "move to another branch",
    flags: [{ f: ["-b"], says: "make it first, from where you are" }],
    args: [{ says: "the branch", re: BRANCH }],
    reads: "the branch",
    changes: "which branch your files show",
    undo: "`git checkout -` goes back",
    also: "If the name is a file and not a branch, git puts back that file's committed version: your edits to it are lost.",
  },
  {
    id: "shell.git-branch-delete", page: "git", canon: "git branch -d <branch>",
    head: [["git", "branch"]], says: "list or change branches",
    flags: [
      { f: ["-d", "--delete"], says: "delete, only if it's merged" },
      { f: ["-D"], says: "delete, even if it isn't merged", without: "-d refuses to lose unmerged work" },
    ],
    need: ["-d", "--delete", "-D"],
    args: [{ says: "the branch", re: BRANCH, many: true }],
    reads: "which branches are merged",
    changes: "the branch name goes (with -D, maybe commits nothing else has)",
    undo: BY_WAT,
  },
  {
    id: "shell.git-branch-new", page: "git", canon: "git branch <name> <start>",
    head: [["git", "branch"]], says: "make a branch",
    args: [{ says: "by this name", re: BRANCH }, { says: "at this commit or branch", re: BRANCH, opt: true, none: "where you are now" }],
    reads: "the commit it starts at",
    changes: "a new branch name; your files and the branch you're on stay as they are",
    undo: "`git branch -d <name>` takes the name away; git refuses while it holds commits nothing else has",
  },
  {
    id: "shell.git-reset-hard", page: "git", canon: "git reset --hard <commit>",
    head: [["git", "reset", "--hard"]], says: "move the branch, and make every tracked file match it",
    args: [{ says: "to this commit", re: /^(?![-.])[\w./@{}~^-]+$/, opt: true, none: "to the last commit" }],
    reads: "the commit",
    changes: "your branch, and every tracked file: their uncommitted changes are gone",
    undo: "uncommitted changes can't be brought back; stash them first",
    also: "Files git doesn't track stay. Commits the branch leaves stay in git's reflog for a while.",
  },
  {
    id: "shell.git-checkout-files", page: "git", canon: "git checkout -- <file>",
    head: [["git", "checkout", "--"]], says: "throw away the changes to files that aren't staged",
    args: [{ says: "these files (. is everything here)", re: /^.+$/, many: true }],
    reads: "what is staged (the last commit, if nothing is)",
    changes: "those files go back to what is staged; their other changes are gone",
    undo: "can't be undone; stash first to keep the changes",
  },
  {
    id: "shell.git-restore", page: "git", canon: "git restore <file>",
    head: [["git", "restore"]], says: "throw away the changes to files that aren't staged",
    args: [{ says: "these files (. is everything here)", re: /^(?!-).+$/, many: true }],
    reads: "what is staged (the last commit, if nothing is)",
    changes: "those files go back to what is staged; their other changes are gone",
    undo: "can't be undone; stash first to keep the changes",
  },
  {
    id: "shell.git-clean-dry", page: "git", canon: "git clean -n",
    head: [["git", "clean"]], says: "remove files git doesn't track",
    flags: [
      { f: ["-n", "--dry-run"], says: "only list what would go: nothing is removed", without: "with -f the files go, and git can't bring them back" },
      { f: ["-d"], says: "folders too" },
      { f: ["-x"], says: "files git ignores too" },
      { f: ["-X"], says: "only files git ignores" },
    ],
    need: ["-n", "--dry-run"],
    args: [{ says: "only under these paths", re: /^(?!-).+$/, many: true, opt: true }],
    reads: "which files git doesn't track",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.git-remote", page: "git", canon: "git remote -v",
    head: [["git", "remote"]], says: "list the remotes this repo talks to",
    flags: [{ f: ["-v", "--verbose"], says: "with their addresses" }],
    reads: "the repo's settings",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.git-add", page: "git", canon: "git add <file>",
    head: [["git", "add"]], says: "stage changes: they go in the next commit",
    flags: [{ f: ["-A", "--all"], says: "every change in the repo" }],
    args: [{ says: "these files (. is everything here)", re: /^(?!-)\S+$/, many: true, opt: true }],
    reads: "your files",
    changes: "git's index: what the next commit holds",
    undo: "unstage it with `git restore --staged`",
  },
  {
    id: "shell.git-commit", page: "git", canon: "git commit -m <message>",
    head: [["git", "commit"]], says: "record a commit",
    flags: [
      { f: ["-m", "--message"], v: /^.+$/, says: "with this message", without: "git opens your editor" },
      { f: ["-a", "--all"], says: "stage every changed tracked file first" },
      { f: ["-am"], v: /^.+$/, says: "stage changed tracked files, with this message" },
    ],
    reads: "the staged changes",
    changes: "a new commit on this branch",
    undo: "`git reset --soft HEAD~1` takes it back, changes kept",
  },
  {
    id: "shell.git-log", page: "git", canon: "git log --oneline",
    head: [["git", "log"]], says: "show the commit history",
    flags: [
      { f: ["--oneline"], says: "one line per commit" },
      { f: ["-n"], v: /^\d+$/, says: "only this many" },
      { f: [/^-\d+$/], says: "only this many" },
    ],
    reads: "the history",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  /* ── docker ── */
  {
    id: "shell.docker-ps", page: "docker", canon: "docker ps",
    head: [["docker", "ps"]], says: "list running containers",
    flags: [
      { f: ["-a", "--all"], says: "stopped ones too" },
      { f: ["-q", "--quiet"], says: "ids only" },
      { f: ["-f", "--filter"], v: /^[\w.]+=\S+$/, says: "only those that fit this" },
      { f: [/^--filter=[\w.]+=\S+$/], says: "only those that fit this" },
    ],
    reads: "Docker's containers",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.docker-logs", page: "docker", canon: "docker logs <container>",
    head: [["docker", "logs"]], says: "show what a container printed",
    flags: [
      { f: ["-f", "--follow"], says: "and keep showing new lines" },
      { f: ["-n", "--tail"], v: /^(?:\d+|all)$/, says: "only the last lines" },
    ],
    args: [{ says: "the container", re: /^(?!-)[\w.-]+$/ }],
    reads: "the container's output",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.docker-start", page: "docker", canon: "docker start <container>",
    head: [["docker", "start"], ["docker", "restart"]], says: "start a stopped container again",
    args: [{ says: "the container", re: /^(?!-)[\w.-]+$/, many: true }],
    reads: NOTHING,
    changes: "the container runs",
    undo: "stop it with `docker stop`",
  },
  {
    id: "shell.docker-stop", page: "docker", canon: "docker stop <container>",
    head: [["docker", "stop"]], says: "stop a running container",
    args: [{ says: "the container", re: /^(?!-)[\w.-]+$/, many: true }],
    reads: NOTHING,
    changes: "the container stops; what's inside it stays",
    undo: "start it with `docker start`",
  },
  {
    id: "shell.compose-up", page: "docker", canon: "docker compose up -d",
    head: [["docker", "compose", "up"]], says: "start the services in this project's compose file",
    flags: [
      { f: ["-d", "--detach"], says: "in the background", without: "they hold this terminal" },
      { f: ["--build"], says: "build their images first" },
    ],
    args: [{ says: "only these services", re: /^(?!-)[\w.-]+$/, many: true, opt: true }],
    reads: "the compose file",
    changes: "containers, networks and maybe downloaded images",
    undo: "`docker compose down`",
  },
  {
    id: "shell.compose-down", page: "docker", canon: "docker compose down",
    head: [["docker", "compose", "down"]], says: "stop and remove this project's containers",
    flags: [{ f: ["-v", "--volumes"], says: "and their named volumes: that data goes", without: "volumes are kept" }],
    reads: "the compose file",
    changes: "the containers and networks are removed",
    undo: "`docker compose up` starts them again",
  },
  {
    id: "shell.docker-run", page: "docker", canon: "docker run <image>",
    head: [["docker", "run"]], says: "start a new container from an image",
    flags: [
      { f: ["-d", "--detach"], says: "in the background" },
      { f: ["--name"], v: /^[\w.-]+$/, says: "call it this" },
      { f: ["-p", "--publish"], v: /^[\d.:]+(?:\/(?:tcp|udp))?$/, says: "your port : its port" },
      { f: ["--rm"], says: "remove it when it stops" },
    ],
    args: [{ says: "the image", re: /^(?!-)[\w./:@-]+$/ }],
    rest: { says: "the command for it to run", all: false },
    reads: "the image, downloaded if it isn't here",
    changes: "a new container",
    undo: `${BY_WAT}; remove it with \`docker rm -f\``,
  },
  {
    id: "shell.docker-build", page: "docker", canon: "docker build -t <name> .",
    head: [["docker", "build"]], says: "build an image from a Dockerfile",
    flags: [{ f: ["-t", "--tag"], v: /^[\w./:-]+$/, says: "name it this" }],
    args: [{ says: "the folder it builds from", re: /^(?!-)\S+$/ }],
    reads: "the folder and its Dockerfile",
    changes: "a new image",
    undo: "remove it with `docker image rm`",
  },
  /* ── files ── */
  {
    id: "shell.chmod", page: "files", canon: "chmod <mode> <file>",
    head: [["chmod"]], says: "change who may read, write or run a file",
    flags: [{ f: ["-R", "--recursive"], says: "and everything inside the folder" }],
    args: [
      {
        says: {
          "+x": "everyone may run it", "a+x": "everyone may run it", "u+x": "you may run it",
          "755": "you: read, write, run; everyone else: read, run", "644": "you: read, write; everyone else: read",
          "700": "only you: read, write, run", "600": "only you: read, write", "777": "everyone: read, write, run",
          "400": "only you, and only read",
        },
      },
      { says: "this file", re: /^(?!-)\S+$/, many: true },
    ],
    reads: "the file's current mode",
    changes: "who may do what to that file",
    undo: `${BY_WAT}; chmod it back`,
  },
  {
    id: "shell.mkdir", page: "files", canon: "mkdir -p <folder>",
    head: [["mkdir"]], says: "make a folder",
    flags: [{ f: ["-p", "--parents"], says: "and any missing folders above it; fine if it exists" }],
    args: [{ says: "the folder", re: /^(?!-)\S+$/, many: true }],
    reads: NOTHING,
    changes: "a new folder",
    undo: `${BY_WAT}; delete the folder`,
  },
  {
    id: "shell.cp", page: "files", canon: "cp <from> <to>",
    head: [["cp"]], says: "copy a file",
    flags: [
      { f: ["-n", "--no-clobber"], says: "never overwrite a file that's there", without: "an existing file is replaced" },
      { f: ["-r", "-R", "--recursive"], says: "folders too, with everything inside" },
    ],
    args: [{ says: "from this file", re: /^(?!-)\S+$/ }, { says: "to this one", re: /^(?!-)\S+$/ }],
    reads: "the first file",
    changes: "the second file: made, or replaced if it's there",
    undo: BY_WAT,
  },
  {
    id: "shell.ls", page: "files", canon: "ls -la",
    head: [["ls"]], says: "list a folder's files",
    flags: [
      { f: ["-l"], says: "one per line, with size and date" },
      { f: ["-a", "--all"], says: "hidden ones too (names starting with .)" },
      { f: ["-la", "-al"], says: "every file, one per line with size and date" },
      { f: ["-lah", "-lha", "-alh"], says: "every file, with sizes like 4.0K" },
      { f: ["-lh"], says: "one per line, sizes like 4.0K" },
    ],
    args: [{ says: "this folder", re: /^(?!-)\S+$/, many: true, opt: true }],
    reads: "the folder",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.du", page: "files", canon: "du -sh <folder>",
    head: [["du"]], says: "measure how much space files take",
    flags: [
      { f: ["-s", "--summarize"], says: "one total per folder" },
      { f: ["-h", "--human-readable"], says: "sizes like 1.2G" },
      { f: ["-sh", "-hs"], says: "one total, sized like 1.2G" },
    ],
    args: [{ says: "this folder", re: /^(?!-)\S+$/, many: true, opt: true }],
    reads: "every file under it",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.find", page: "files", canon: "find <folder> -name <pattern>",
    head: [["find"]], says: "look for files by name, type or place",
    flags: [
      { f: ["-name"], v: /^\S+$/, says: "whose name fits this" },
      { f: ["-iname"], v: /^\S+$/, says: "whose name fits this, any case" },
      { f: ["-type"], v: /^[fd]$/, says: "only files (f) or folders (d)" },
      { f: ["-maxdepth"], v: /^\d+$/, says: "no deeper than this" },
      { f: ["-not", "!"], says: "leave out what the next test matches" },
      { f: ["-path"], v: /^\S+$/, says: "whose path fits this" },
    ],
    args: [{ says: "where to look", re: /^(?!-)\S+$/, many: true, opt: true }],
    reads: "the folders, all the way down",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.grep", page: "files", canon: "grep <pattern> <file>",
    head: [["grep"]], says: "show only the lines that match",
    flags: [
      { f: ["-i", "--ignore-case"], says: "any case" },
      { f: ["-v", "--invert-match"], says: "the lines that don't match instead" },
      { f: ["-n", "--line-number"], says: "with line numbers" },
      { f: ["-r", "--recursive"], says: "in every file under a folder" },
    ],
    args: [{ says: "what to look for", re: /^.+$/ }, { says: "in these files", re: /^(?!-)\S+$/, many: true, opt: true }],
    reads: "the files, or what's passed in",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.curl-download", page: "files", canon: "curl -fsSL <url> -o <file>",
    head: [["curl"]], says: "download from the web",
    flags: [
      { f: ["-fsSL"], says: "stop on an HTTP error, quietly but showing errors, following redirects" },
      { f: ["-f", "--fail"], says: "stop on an HTTP error, instead of saving the error page" },
      { f: ["-s", "--silent"], says: "no progress bar" },
      { f: ["-S", "--show-error"], says: "but still say what went wrong" },
      { f: ["-L", "--location"], says: "follow redirects" },
      { f: ["-o", "--output"], v: /^.+$/, says: "save it as this file", without: "curl prints it instead" },
    ],
    need: ["-o", "--output"],
    args: [{ says: "from this address", re: /^https?:\/\/\S+$/ }],
    reads: "the address, over the network",
    changes: "one file is written; nothing runs",
    undo: "delete the file",
  },
  {
    id: "shell.wget-download", page: "files", canon: "wget -O <file> <url>",
    head: [["wget"]], says: "download from the web",
    flags: [
      { f: ["-q", "--quiet"], says: "no progress output" },
      { f: ["-O", "--output-document"], v: /^.+$/, says: "save it as this file" },
    ],
    need: ["-O", "--output-document"],
    args: [{ says: "from this address", re: /^https?:\/\/\S+$/ }],
    reads: "the address, over the network",
    changes: "one file is written; nothing runs",
    undo: "delete the file",
  },
  {
    id: "shell.wat-trash", page: "files", canon: "wat trash -- <path>",
    head: [["wat", "trash", "--"]], says: "move to the Trash",
    args: [{ says: "these files or folders", re: /^.+$/, many: true }],
    reads: "the paths",
    changes: "they move to the Trash; nothing is deleted",
    undo: "put them back from the Trash",
  },
  {
    id: "shell.cat", page: "files", canon: "cat <file>",
    head: [["cat"]], says: "print a file",
    args: [{ says: "this file", re: /^(?!-)\S+$/, many: true }],
    reads: "the file",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.tail", page: "files", canon: "tail -f <file>",
    head: [["tail"]], says: "print the end of a file",
    flags: [
      { f: ["-f", "--follow"], says: "and keep printing what's added" },
      { f: ["-n", "--lines"], v: /^\d+$/, says: "this many lines", without: "the last 10" },
    ],
    args: [{ says: "this file", re: /^(?!-)\S+$/, many: true }],
    reads: "the file",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  /* ── the shell itself ── */
  {
    id: "shell.cd", page: "shell", canon: "cd <folder>",
    head: [["cd"]], says: "move into a folder: what follows runs there",
    args: [{ says: "this folder (- is the one you were in)", re: /^\S+$/, opt: true, none: "No folder given: your home folder." }],
    reads: NOTHING,
    changes: "only where this terminal is",
    undo: "`cd -` goes back",
  },
  {
    id: "shell.export", page: "shell", canon: "export NAME=value",
    head: [["export"]], says: "set a variable for everything run after it here",
    args: [{ says: "the variable and its value", re: /^[A-Za-z_]\w*=/, many: true }],
    reads: NOTHING,
    changes: "this terminal only; nothing on disk",
    undo: "`unset` the name, or close the terminal",
  },
  {
    id: "shell.clear", page: "shell", canon: "clear",
    head: [["clear"]], says: "clear the terminal screen",
    reads: NOTHING,
    changes: "only what the screen shows",
    undo: NOT_RUN,
  },
  {
    id: "shell.which", page: "shell", canon: "which <program>",
    head: [["which"], ["command", "-v"]], says: "say where a program is",
    args: [{ says: "this program", re: /^(?!-)[\w.-]+$/, many: true }],
    reads: "your PATH",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    // a file run by its path: ./deploy.sh, bin/rails (a word with a slash is run as a file)
    id: "shell.run-file", page: "shell", canon: "./<file>",
    head: [[/^(?=[^/]*\/)(?![-/])[\w.~-]*(?:\/[\w.-]+)+$/]], says: "run this file, found by its path",
    rest: { ...SCRIPT_ARGS, all: true },
    reads: "the file",
    changes: "whatever the file does: it's the project's own",
    undo: `${BY_WAT}: it depends on the file`,
  },
];

/* ── what isn't a command ── */
export const TEXT_NOTES = {
  url: {
    id: "text.url", page: "shell" as PageId, canon: "a web address",
    says: "a web address: copied, not run",
    reads: NOTHING, changes: "only your clipboard", undo: NOT_RUN,
  },
  path: {
    id: "text.path", page: "shell" as PageId, canon: "a path",
    says: "where a file or folder is: copied, not run",
    reads: NOTHING, changes: "only your clipboard", undo: NOT_RUN,
  },
  open: {
    id: "shell.open-url", page: "shell" as PageId, canon: "open <url>",
    says: "your browser opens this address",
    reads: NOTHING, changes: "nothing: a browser tab opens", undo: "close the tab",
    also: "wat opens local addresses only (localhost), in your default browser.",
  },
};

/* ── the joins and prefixes ── */
export type Join = "&&" | "||" | ";" | "|";
export const JOINS: Record<Join, string> = {
  "&&": "then, only if that worked",
  "||": "or, if that failed",
  ";": "then, whether or not that worked",
  "|": "and pass its output into",
};
export const SUDO: Part = { text: "sudo", role: "verb", says: "run the rest as the administrator; it asks your password", without: "it runs as you" };
export const SUDO_ASIDE = "wat itself never runs `sudo`: a command with it is yours to run.";
export const COPIED_ASIDE = "wat only copies this. Nothing runs until you paste it in your terminal.";
export const BLANK_ASIDE = (b: string) => `\`${b}\` is a blank: fill it in before you run it.`;
const REDIRECTS: Record<string, string> = {
  "2>&1": "errors go where the output goes",
  ">/dev/null": "throw the output away",
  "2>/dev/null": "throw the error messages away",
  "&>/dev/null": "throw all its output away",
};

/* ── reading a command ── */

/** A word as written (quotes kept) and as the shell reads it. */
export type Word = { raw: string; value: string };

/**
 * A command split at its top-level && || ; | (and newlines), outside quotes. null when it can't be
 * read safely: an unclosed quote, $( ), a backtick, a lone & (run in the background).
 */
export function splitShell(command: string): Array<{ text: string; join?: Join }> | null {
  const out: Array<{ text: string; join?: Join }> = [];
  let cur = "";
  let join: Join | undefined;
  let q: '"' | "'" | null = null;
  const s = command.trim();
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === "\\" && q === '"' && i + 1 < s.length) { cur += c + s[++i]; continue; }
      if (c === q) q = null;
      cur += c;
      continue;
    }
    if (c === "\\" && i + 1 < s.length) { cur += c + s[++i]; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === "`" || (c === "$" && s[i + 1] === "(")) return null;
    const two = s.slice(i, i + 2);
    let op: Join | null = null;
    if (two === "&&" || two === "||") op = two;
    else if (c === ";" || c === "\n") op = ";";
    else if (c === "|") op = "|";
    else if (c === "&" && s[i + 1] !== ">" && s[i - 1] !== ">") return null;
    if (op) {
      if (!cur.trim()) return null;
      out.push({ text: cur.trim(), ...(join ? { join } : {}) });
      cur = "";
      join = op;
      if (two === "&&" || two === "||") i++;
      continue;
    }
    cur += c;
  }
  if (q || !cur.trim()) return out.length && !q && !cur.trim() && join === ";" ? out : null;
  out.push({ text: cur.trim(), ...(join ? { join } : {}) });
  return out;
}

/** One segment's words, quotes kept as written. null on anything wat won't read: < > other than a known redirect or a <blank>. */
export function wordsOf(segment: string): Word[] | null {
  const words: Word[] = [];
  let raw = "";
  let value = "";
  let q: '"' | "'" | null = null;
  let any = false;
  const flush = () => {
    if (any) words.push({ raw, value });
    raw = ""; value = ""; any = false;
  };
  for (let i = 0; i < segment.length; i++) {
    const c = segment[i]!;
    if (q) {
      raw += c;
      if (c === q) q = null;
      else if (c === "\\" && q === '"' && i + 1 < segment.length) { raw += segment[++i]; value += segment[i]; }
      else value += c;
      continue;
    }
    if (/\s/.test(c) || (c === "\\" && segment[i + 1] === "\n")) { if (c === "\\") i++; flush(); continue; }
    any = true;
    if (c === '"' || c === "'") { q = c; raw += c; continue; }
    if (c === "\\" && i + 1 < segment.length) { raw += c + segment[++i]; value += segment[i]; continue; }
    raw += c;
    value += c;
  }
  if (q) return null;
  flush();
  // Rejoin "> /dev/null" written with a space.
  for (let i = 0; i < words.length - 1; i++)
    if (/^(?:\d|&)?>$/.test(words[i]!.raw) && words[i + 1]!.raw === "/dev/null") words.splice(i, 2, { raw: `${words[i]!.raw}/dev/null`, value: `${words[i]!.value}/dev/null` });
  for (const w of words) {
    const quoted = /^['"]/.test(w.raw);
    if (!quoted && /[<>]/.test(w.raw) && !REDIRECTS[w.raw] && !isBlank(w)) return null;
  }
  return words;
}

/** <pkg>, <pid>: a blank the person fills in. */
const isBlank = (w: Word) => /^<[\w.-]+>$/.test(w.raw);

const tokFits = (t: Tok, w: Word) => (typeof t === "string" ? w.value === t && !/^['"]/.test(w.raw) : t.test(w.value));

export type ShellPart = Part & { unknown?: boolean };
export type ShellHit =
  | { note: ShellNote; parts: ShellPart[]; blanks: string[]; none: string[] }
  | { miss: string; of: string };

/**
 * One segment (no joins) against the notes. A hit: every word explained. A miss: the head is a
 * note's but a word in it isn't (`miss` names it). null: no note starts this way.
 */
export function matchShell(segment: string): ShellHit | null {
  const words = wordsOf(segment);
  if (!words || !words.length) return null;
  const pre: ShellPart[] = [];
  let i = 0;
  if (words[i]?.raw === "sudo") { pre.push(SUDO); i++; }
  const sets: string[] = [];
  while (i < words.length && /^[A-Za-z_]\w*=/.test(words[i]!.raw) && i < words.length - 1) sets.push(words[i++]!.raw);
  if (sets.length) pre.push({ text: sets.join(" "), role: "value", says: "a setting, for this one run only" });
  const post: ShellPart[] = [];
  let end = words.length;
  while (end > i + 1 && REDIRECTS[words[end - 1]!.raw]) {
    post.unshift({ text: words[end - 1]!.raw, role: "op", says: REDIRECTS[words[end - 1]!.raw]! });
    end--;
  }
  const body = words.slice(i, end);
  // The notes whose head fits, longest head first: a longer head's miss beats a shorter one's hit
  // (`pnpm add --foo` is pnpm add's, never "a script called add").
  const fits: Array<{ note: ShellNote; n: number }> = [];
  for (const note of SHELL_NOTES)
    for (const h of note.head) if (h.length <= body.length && h.every((t, k) => tokFits(t, body[k]!))) fits.push({ note, n: h.length });
  if (!fits.length) return null;
  const longest = Math.max(...fits.map((f) => f.n));
  let miss: { miss: string; of: string } | null = null;
  for (const { note, n } of fits.filter((f) => f.n === longest)) {
    const r = fit(note, body, n);
    if ("parts" in r) {
      const blanks = body.filter(isBlank).map((w) => w.raw);
      return { note, parts: [...pre, ...r.parts, ...post], blanks, none: r.none };
    }
    miss ??= { miss: r.miss, of: body.slice(0, n).map((w) => w.raw).join(" ") };
  }
  return miss;
}

function saysFor(a: Arg, w: Word): string | null {
  if (typeof a.says !== "string") return isBlank(w) ? null : a.says[w.value] ?? null;
  if (isBlank(w)) return a.says;
  return !a.re || a.re.test(w.value) ? a.says : null;
}

/** The words after a note's head, read against its flags and arguments. */
function fit(note: ShellNote, body: Word[], n: number): { parts: ShellPart[]; none: string[] } | { miss: string } {
  const head = body.slice(0, n).map((w) => w.raw).join(" ");
  const parts: ShellPart[] = [{ text: head, role: n === 1 ? "program" : "verb", says: note.says, ...(note.without ? { without: note.without } : {}) }];
  const seen = new Set<string>();
  const pos: Array<{ w: Word; at: number }> = [];
  const required = (note.args ?? []).filter((a) => !a.opt).length;
  for (let k = n; k < body.length; k++) {
    const w = body[k]!;
    // Everything after the arguments a note needs is the program's own (a script's, a file's).
    if (note.rest?.all && pos.length >= required && (required > 0 || !note.args?.length)) {
      parts.push({ text: body.slice(k).map((x) => x.raw).join(" "), role: "value", says: note.rest.says });
      break;
    }
    if (w.raw === "--") {
      if (!note.rest) return { miss: "--" };
      parts.push({ text: body.slice(k).map((x) => x.raw).join(" "), role: "value", says: note.rest.says });
      break;
    }
    const flag = note.flags?.find((f) => f.f.some((t) => tokFits(t, w)));
    if (flag) {
      seen.add(w.value);
      let text = w.raw;
      if (flag.v) {
        const next = body[k + 1];
        if (next && (flag.v.test(next.value) || isBlank(next))) { text += ` ${next.raw}`; k++; }
        else if (!flag.vOpt) return { miss: w.raw };
      }
      parts.push({ text, role: "flag", says: flag.says, ...(flag.without ? { without: flag.without } : {}) });
      continue;
    }
    if (/^-./.test(w.raw)) return { miss: w.raw };
    pos.push({ w, at: parts.length });
    parts.push({ text: w.raw, role: "value", says: "" });
  }
  if (note.need && !note.need.some((f) => seen.has(f))) return { miss: "" };
  // Positional words to arguments, in order: optional ones take a word only when there are words to spare.
  const args = note.args ?? [];
  if (!args.length && pos.length && !note.rest?.all) return { miss: pos[0]!.w.raw };
  if (pos.length < required) return { miss: "" };
  let p = 0;
  const owner: number[] = [];
  args.forEach((a, ai) => {
    const reqAfter = args.slice(ai + 1).filter((x) => !x.opt).length;
    const spare = pos.length - p - reqAfter;
    const take = a.many ? (a.opt ? Math.max(0, spare) : Math.max(1, spare)) : a.opt ? (spare > 0 ? 1 : 0) : 1;
    for (let t = 0; t < take && p < pos.length; t++) owner[p++] = ai;
  });
  if (p < pos.length) return { miss: pos[p]!.w.raw };
  for (let k = 0; k < pos.length; k++) {
    const a = args[owner[k]!]!;
    const says = saysFor(a, pos[k]!.w);
    if (says === null) return { miss: pos[k]!.w.raw };
    Object.assign(parts[pos[k]!.at]!, { says, ...(a.without ? { without: a.without } : {}) });
  }
  // Words of one argument side by side are one part.
  const merged: ShellPart[] = [];
  for (let k = 0; k < parts.length; k++) {
    const prev = merged.at(-1);
    const pk = pos.findIndex((x) => x.at === k);
    const prevK = pos.findIndex((x) => x.at === k - 1);
    if (prev && pk >= 0 && prevK >= 0 && owner[pk] === owner[prevK]) prev.text += ` ${parts[k]!.text}`;
    else merged.push({ ...parts[k]! });
  }
  const none = args.flatMap((a, ai) => (a.none && !owner.includes(ai) ? [a.none] : []));
  return { parts: merged, none };
}

/** The whole text, when it is one web address or one path and not a command. */
export function textNote(text: string): { note: typeof TEXT_NOTES.url; part: ShellPart } | null {
  const t = text.trim();
  if (/^https?:\/\/\S+$/.test(t)) return { note: TEXT_NOTES.url, part: { text: t, role: "value", says: TEXT_NOTES.url.says } };
  if (/^(?:~|\/)[^\s;&|<>$`'"]*$/.test(t) || /^(['"])(?:~|\/)[^'"]*\1$/.test(t)) return { note: TEXT_NOTES.path, part: { text: t, role: "value", says: TEXT_NOTES.path.says } };
  return null;
}
