/**
 * `wat run this`: what it takes to run the project in a folder, read from its manifest files and
 * nothing else. Pure: a map of file names to their text goes in, a plan of steps comes out.
 *
 * What is read (`MANIFESTS`): .nvmrc, .node-version, .tool-versions, package.json, compose files,
 * Makefile, justfile, pyproject.toml, requirements.txt, .python-version, turbo.json,
 * pnpm-workspace.yaml. Of lockfiles and a few folders only whether they are there (`PRESENCE`).
 * Of .env files only the NAMES (`envNames`): whoever loads the files hands this function the names
 * and never a value, and no value appears in a plan.
 *
 * Every command in a plan is one of the fixed shapes below with a checked word in it (a script
 * name, a make target, a version, a compose service). Text from a file never becomes shell syntax:
 * a name with anything but letters, digits and `:._-` in it is left out.
 */

/** Files whose text is read (each at most a few hundred KB, by the loader). */
export const MANIFESTS = [
  ".nvmrc", ".node-version", ".tool-versions", ".python-version", "package.json", "turbo.json", "pnpm-workspace.yaml",
  "compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml", "Makefile", "makefile", "GNUmakefile", "justfile", "Justfile",
  "pyproject.toml", "requirements.txt", "Pipfile",
] as const;
/** Files and folders of which only "is it there" is asked. */
export const PRESENCE = [
  "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock", "uv.lock", "poetry.lock", "Pipfile.lock",
  "node_modules", ".venv", "venv", "manage.py", "main.py", "app.py",
] as const;
/** Env files: names only. The example first, then the file it is a template for. */
export const ENV_FILES = [".env.example", ".env.sample", ".env.template", ".env.local.example", ".env", ".env.local"] as const;

export type StepKind = "runtime" | "tool" | "install" | "env" | "services" | "setup" | "dev";
export type RunStep = {
  id: string;
  kind: StepKind;
  /** the button, verb first */
  label: string;
  /** one sentence: which file says so */
  why: string;
  /** what a click types into the terminal; null for a step only the person can do */
  command: string | null;
  /** the file this step was read from */
  from: string;
  /** already the case on this machine, and why wat thinks so (the step starts ticked; it can still be run) */
  fine?: string;
  /** keeps running until stopped (a dev server) */
  long?: boolean;
};
export type RunPlan = {
  /** the project's own name, else the folder's */
  name: string;
  dir: string;
  /** what it is, in a few words each: "Next.js", "pnpm 9.1.0", "Node 20" */
  stack: string[];
  /** the files the plan was read from */
  read: string[];
  steps: RunStep[];
  /** things worth saying that are not steps */
  notes: string[];
};
export type RunContext = {
  dir: string;
  /** the Node this machine runs now ("22.3.0"), when known */
  node?: string | null;
  /** programs that are installed, by name: nvm, fnm, mise, asdf, pnpm, yarn, bun, corepack, docker, uv, poetry, pipenv, make, just */
  programs?: readonly string[];
  /** which of PRESENCE are there */
  present?: readonly string[];
};

const WORD = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,63}$/;
const VERSION = /^\d{1,3}(?:\.\d{1,4}){0,2}$/;
const safe = (s: unknown): s is string => typeof s === "string" && WORD.test(s);
const list = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const few = (names: string[], n = 4) => (names.length > n ? `${names.slice(0, n).join(", ")} and ${names.length - n} more` : list(names));

/** The variable names an env file sets, in order, each once. Never a value. */
export function envNames(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,80})\s*=/.exec(line);
    if (m && !out.includes(m[1]!)) out.push(m[1]!);
  }
  return out;
}
/** An env file with its values taken out: what a loader keeps of one. */
export const namesOnly = (text: string): string => envNames(text).map((n) => `${n}=`).join("\n");

function json(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The Node a version file asks for: "20", "20.11.0", or a name like "lts/iron". */
export function wantedNode(files: Record<string, string | undefined>): { version: string; from: string; exact: boolean } | null {
  const clean = (s: string) => s.trim().split("\n")[0]!.trim().replace(/^v/, "");
  if (files[".nvmrc"]?.trim()) return { version: clean(files[".nvmrc"]!), from: ".nvmrc", exact: true };
  if (files[".node-version"]?.trim()) return { version: clean(files[".node-version"]!), from: ".node-version", exact: true };
  const tv = /^\s*(?:nodejs|node)\s+v?(\S+)/m.exec(files[".tool-versions"] ?? "");
  if (tv) return { version: tv[1]!, from: ".tool-versions", exact: true };
  const engines = rec(json(files["package.json"])?.engines).node;
  if (typeof engines === "string" && engines.trim()) return { version: engines.trim().slice(0, 40), from: "package.json", exact: false };
  return null;
}

/** Whether Node `have` ("22.3.0") is what `want` asks for. Null when wat can't tell (a name, an odd range). */
export function nodeFits(want: string, exact: boolean, have: string): boolean | null {
  const major = Number(/^v?(\d+)/.exec(have)?.[1]);
  if (!Number.isFinite(major)) return null;
  if (exact) {
    const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(want);
    if (!m) return null;
    const got = /^v?(\d+)\.(\d+)\.(\d+)/.exec(have);
    if (Number(m[1]) !== major) return false;
    if (m[2] !== undefined && got && Number(m[2]) !== Number(got[2])) return false;
    if (m[3] !== undefined && got && Number(m[3]) !== Number(got[3])) return false;
    return true;
  }
  let any: boolean | null = false;
  for (const alt of want.split("||")) {
    const a = alt.trim();
    let m: RegExpExecArray | null;
    if ((m = /^>=\s*v?(\d+)(?:\.[\dx*.]+)?(?:\s+<\s*v?(\d+)(?:\.[\dx*.]+)?)?$/.exec(a))) {
      if (major >= Number(m[1]) && (m[2] === undefined || major < Number(m[2]))) return true;
    } else if ((m = /^(?:\^|~|=)?\s*v?(\d+)(?:\.[\dx*]+){0,2}$/.exec(a))) {
      if (major === Number(m[1])) return true;
    } else if (a === "*" || a === "") return true;
    else any = null;
  }
  return any;
}
/** The first whole number in a version or a range: the major to install. */
const majorOf = (want: string) => /(\d{1,3})/.exec(want)?.[1] ?? null;

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";
/** Which package manager, and how wat knows: the packageManager field, else the lockfile, else npm. */
export function packageManager(pkg: Record<string, unknown> | null, present: readonly string[]): { name: PackageManager; version: string | null; from: string } | null {
  if (!pkg) return null;
  const m = /^(npm|pnpm|yarn|bun)@(\d[\w.+-]{0,30})/.exec(typeof pkg.packageManager === "string" ? pkg.packageManager : "");
  if (m) return { name: m[1] as PackageManager, version: m[2]!.split("+")[0]!, from: "package.json" };
  if (present.includes("pnpm-lock.yaml")) return { name: "pnpm", version: null, from: "pnpm-lock.yaml" };
  if (present.includes("yarn.lock")) return { name: "yarn", version: null, from: "yarn.lock" };
  if (present.includes("bun.lockb") || present.includes("bun.lock")) return { name: "bun", version: null, from: present.includes("bun.lockb") ? "bun.lockb" : "bun.lock" };
  if (present.includes("package-lock.json") || present.includes("npm-shrinkwrap.json")) return { name: "npm", version: null, from: "package-lock.json" };
  return { name: "npm", version: null, from: "package.json" };
}
/** `pnpm dev`, `yarn start`, `npm run dev`: the short form only where it can't be taken for one of the manager's own commands. */
const runScript = (pm: PackageManager, script: string) => ((pm === "pnpm" || pm === "yarn") && (script === "dev" || script === "start") ? `${pm} ${script}` : pm === "npm" && script === "start" ? "npm start" : `${pm} run ${script}`);

const FRAMEWORKS: [string, string][] = [["next", "Next.js"], ["nuxt", "Nuxt"], ["astro", "Astro"], ["@remix-run/dev", "Remix"], ["@sveltejs/kit", "SvelteKit"], ["vite", "Vite"], ["react-scripts", "Create React App"], ["expo", "Expo"], ["@nestjs/core", "NestJS"], ["express", "Express"], ["fastify", "Fastify"], ["hono", "Hono"]];

export type ComposeService = { name: string; image: string | null; build: boolean; ports: number[] };
/** The services of a compose file and the host ports they publish. A reader for the plain shape compose files have, not a YAML parser. */
export function composeServices(text: string): ComposeService[] {
  const out: ComposeService[] = [];
  let inServices = false, indent = -1, cur: ComposeService | null = null, inPorts = false, portsAt = 0;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").replace(/\s+$/, "");
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const depth = line.length - line.trimStart().length;
    const body = line.trim();
    if (depth === 0) {
      inServices = /^services\s*:$/.test(body);
      cur = null;
      indent = -1;
      continue;
    }
    if (!inServices) continue;
    if (indent < 0) indent = depth;
    if (depth === indent) {
      const m = /^["']?([A-Za-z0-9][\w.-]*)["']?\s*:$/.exec(body);
      cur = m ? { name: m[1]!, image: null, build: false, ports: [] } : null;
      if (cur) out.push(cur);
      inPorts = false;
      continue;
    }
    if (!cur || depth < indent) continue;
    const kv = /^([\w-]+)\s*:\s*(.*)$/.exec(body);
    if (kv && !body.startsWith("- ") && !(inPorts && depth > portsAt + 1)) {
      inPorts = false;
      if (kv[1] === "image") cur.image = kv[2]!.replace(/^["']|["']$/g, "").slice(0, 80) || null;
      else if (kv[1] === "build") cur.build = true;
      else if (kv[1] === "ports") {
        inPorts = true;
        portsAt = depth;
        for (const m of kv[2]!.matchAll(/["']?([\d.:${}A-Z_a-z-]+)["']?/g)) addPort(cur, m[1]!);
      }
      continue;
    }
    if (inPorts && body.startsWith("- ")) {
      const item = body.slice(2).trim();
      const pub = /^published\s*:\s*["']?(\d+)/.exec(item);
      if (pub) cur.ports.push(Number(pub[1]));
      else if (!/^[A-Za-z_]\w*\s*:(?:\s|$)/.test(item)) addPort(cur, item.replace(/^["']|["']$/g, ""));
    } else if (inPorts) {
      const pub = /^published\s*:\s*["']?(\d+)/.exec(body);
      if (pub) cur.ports.push(Number(pub[1]));
    }
  }
  for (const s of out) s.ports = [...new Set(s.ports)].filter((p) => p >= 1 && p <= 65535);
  return out;
}
/** "5432:5432", "127.0.0.1:5432:5432", "${PG_PORT:-5432}:5432", "8080:80/tcp": the host side. A bare "5432" publishes a random port: none. */
function addPort(s: ComposeService, item: string) {
  const plain = item.replace(/\$\{[A-Za-z_]\w*:-(\d+)\}/g, "$1").replace(/\/(?:tcp|udp)$/, "");
  const parts = plain.split(":");
  if (parts.length < 2) return;
  const host = Number(parts[parts.length - 2]);
  if (Number.isInteger(host)) s.ports.push(host);
}

/** A Makefile's targets, in order (no pattern rules, no dot targets, no variables). */
export function makeTargets(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?!=)/.exec(line);
    if (m && !out.includes(m[1]!)) out.push(m[1]!);
  }
  return out;
}
/** A justfile's recipes, in order. */
export function justRecipes(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^@?([A-Za-z_][A-Za-z0-9_-]*)(?:\s+[^:]*)?:(?!=)/.exec(line);
    if (m && !out.includes(m[1]!) && !/^(?:set|export|alias|import|mod)$/.test(m[1]!)) out.push(m[1]!);
  }
  return out;
}

const SETUP_TARGETS = ["setup", "bootstrap", "install", "deps", "init"];
const DEV_TARGETS = ["dev", "run", "start", "serve", "up"];
const SETUP_SCRIPTS = ["setup", "bootstrap", "db:setup", "db:migrate", "migrate", "db:push"];
const DEV_SCRIPTS = ["dev", "start", "serve", "develop"];

/** The plan for the project in `ctx.dir`, from its manifest files. No steps: wat found nothing it knows how to run. */
export function planRun(files: Record<string, string | undefined>, ctx: RunContext): RunPlan {
  const present = ctx.present ?? [];
  const has = (p: string) => !!ctx.programs?.includes(p);
  const steps: RunStep[] = [];
  const notes: string[] = [];
  const stack: string[] = [];
  const read = [...MANIFESTS, ...ENV_FILES].filter((f) => files[f] !== undefined);
  const add = (s: Omit<RunStep, "id">) => void steps.push({ ...s, id: `s${steps.length + 1}` });
  const pkg = json(files["package.json"]);
  const scripts = rec(pkg?.scripts);
  const py = files["pyproject.toml"];
  const pyDeps = `${py ?? ""}\n${files["requirements.txt"] ?? ""}\n${files.Pipfile ?? ""}`.toLowerCase();
  const pyName = /^\s*name\s*=\s*["']([\w.-]{1,60})["']/m.exec(/\[(?:project|tool\.poetry)\][\s\S]*?(?=\n\[|$)/.exec(py ?? "")?.[0] ?? "")?.[1];
  const name = (typeof pkg?.name === "string" && /^[@\w./-]{1,80}$/.test(pkg.name) ? pkg.name : null) ?? pyName ?? (ctx.dir.replace(/\/+$/, "").split("/").pop() || "this folder");

  // 1. Node, as the version file says
  const node = wantedNode(files);
  if (node && (pkg || node.exact)) {
    const fits = ctx.node ? nodeFits(node.version, node.exact, ctx.node) : null;
    const major = majorOf(node.version);
    stack.push(`Node ${node.version}`);
    const have = ctx.node ? `this machine runs Node ${ctx.node.replace(/^v/, "")}` : "wat couldn't tell which Node this shell runs";
    const exactOk = node.exact && (VERSION.test(node.version) || /^lts\/[a-z*]{1,20}$/.test(node.version));
    let command: string | null = null;
    if (node.from === ".tool-versions" && has("mise")) command = "mise install";
    else if (node.from === ".tool-versions" && has("asdf")) command = "asdf install";
    else if (node.from === ".nvmrc" && has("nvm")) command = "nvm install";
    else if (has("fnm") && node.exact && node.from !== ".tool-versions") command = "fnm use --install-if-missing";
    else if (has("nvm") && (exactOk || (!node.exact && major))) command = `nvm install ${node.exact ? node.version : major}`;
    else if (has("fnm") && major) command = `fnm use --install-if-missing ${node.exact && exactOk ? node.version : major}`;
    else if (has("mise") && major) command = `mise use node@${node.exact && VERSION.test(node.version) ? node.version : major}`;
    if (fits === true) add({ kind: "runtime", label: `Use Node ${node.exact ? node.version : (major ?? node.version)}`, why: `${node.from} asks for Node ${node.version}.`, command, from: node.from, fine: `${have[0]!.toUpperCase()}${have.slice(1)}.` });
    else if (fits === false || node.exact) add({ kind: "runtime", label: `Switch to Node ${node.exact ? node.version : (major ?? node.version)}`, why: `${node.from} asks for Node ${node.version}; ${have}.${command ? "" : " wat found no version manager (nvm, fnm, mise, asdf) to switch with."}`, command, from: node.from });
  }

  // 2. JavaScript: the package manager, then its install
  const pm = packageManager(pkg, present);
  if (pkg && pm) {
    const deps = { ...rec(pkg.dependencies), ...rec(pkg.devDependencies) };
    const fw = FRAMEWORKS.find(([d]) => d in deps);
    if (fw) stack.unshift(fw[1]);
    stack.push(pm.version ? `${pm.name} ${pm.version}` : pm.name);
    const mono = files["turbo.json"] !== undefined ? "Turborepo" : files["pnpm-workspace.yaml"] !== undefined || pkg.workspaces ? "workspaces" : null;
    if (mono) stack.push(mono === "Turborepo" ? "a Turborepo monorepo" : "a monorepo");
    if (pm.name !== "npm" && ctx.programs && !has(pm.name)) {
      if (pm.name !== "bun" && has("corepack")) add({ kind: "tool", label: `Turn on ${pm.name}`, why: `${pm.from} says this is a ${pm.name} project, and ${pm.name} isn't installed. Corepack ships with Node and provides it.`, command: `corepack enable ${pm.name}`, from: pm.from });
      else notes.push(`${pm.from} says this is a ${pm.name} project, and ${pm.name} isn't installed.`);
    }
    add({
      kind: "install", label: "Install dependencies", why: pm.from === "package.json" && !pm.version ? "package.json lists them; there is no lockfile, so npm it is." : `${pm.from} says ${pm.name}.`, command: `${pm.name} install`, from: pm.from,
      ...(present.includes("node_modules") ? { fine: "node_modules is already here. Run it again if dependencies changed." } : {}),
    });
  }

  // 3. Python
  const python = py !== undefined || files["requirements.txt"] !== undefined || files.Pipfile !== undefined;
  let pyRun = "";
  if (python) {
    const ver = files[".python-version"]?.trim().split("\n")[0]?.trim();
    stack.push(ver && /^[\w.-]{1,20}$/.test(ver) ? `Python ${ver}` : "Python");
    const venv = present.includes(".venv") ? ".venv" : present.includes("venv") ? "venv" : null;
    if (present.includes("uv.lock") || /^\[tool\.uv\b/m.test(py ?? "")) {
      stack.push("uv");
      if (ctx.programs && !has("uv")) notes.push("This is a uv project, and uv isn't installed.");
      add({ kind: "install", label: "Install dependencies", why: `${present.includes("uv.lock") ? "uv.lock" : "pyproject.toml"} says uv. It makes .venv and installs what the lockfile pins.`, command: "uv sync", from: present.includes("uv.lock") ? "uv.lock" : "pyproject.toml", ...(venv ? { fine: `${venv} is already here. Run it again if dependencies changed.` } : {}) });
      pyRun = "uv run ";
    } else if (present.includes("poetry.lock") || /^\[tool\.poetry\b/m.test(py ?? "")) {
      stack.push("Poetry");
      if (ctx.programs && !has("poetry")) notes.push("This is a Poetry project, and poetry isn't installed.");
      add({ kind: "install", label: "Install dependencies", why: `${present.includes("poetry.lock") ? "poetry.lock" : "pyproject.toml"} says Poetry.`, command: "poetry install", from: present.includes("poetry.lock") ? "poetry.lock" : "pyproject.toml" });
      pyRun = "poetry run ";
    } else if (files.Pipfile !== undefined) {
      stack.push("Pipenv");
      add({ kind: "install", label: "Install dependencies", why: "Pipfile says Pipenv.", command: "pipenv install", from: "Pipfile" });
      pyRun = "pipenv run ";
    } else {
      const dir = venv ?? ".venv";
      add({ kind: "tool", label: "Make a virtual environment", why: `Python packages go in ${dir}, in this folder, not into the system's Python.`, command: `python3 -m venv ${dir}`, from: files["requirements.txt"] !== undefined ? "requirements.txt" : "pyproject.toml", ...(venv ? { fine: `${venv} is already here.` } : {}) });
      if (files["requirements.txt"] !== undefined) add({ kind: "install", label: "Install dependencies", why: "requirements.txt lists them.", command: `${dir}/bin/pip install -r requirements.txt`, from: "requirements.txt" });
      else add({ kind: "install", label: "Install the project", why: "pyproject.toml describes it; this installs it and what it needs, editable.", command: `${dir}/bin/pip install -e .`, from: "pyproject.toml" });
      pyRun = `${dir}/bin/`;
    }
  }

  // 4. The env file: names only
  const example = ([".env.example", ".env.sample", ".env.template", ".env.local.example"] as const).find((f) => files[f] !== undefined);
  if (example) {
    const target = example === ".env.local.example" ? ".env.local" : ".env";
    const wanted = envNames(files[example]!);
    if (files[target] === undefined) {
      add({ kind: "env", label: `Make ${target} from ${example}`, why: wanted.length ? `${example} lists ${wanted.length} ${wanted.length === 1 ? "name" : "names"} to fill in: ${few(wanted)}. wat reads the names, never the values.` : `${example} is the template for ${target}.`, command: `cp ${example} ${target}`, from: example });
    } else {
      const have = new Set(envNames(files[target]!));
      const missing = wanted.filter((n) => !have.has(n));
      if (missing.length) add({ kind: "env", label: `Add ${missing.length} ${missing.length === 1 ? "name" : "names"} to ${target}`, why: `${example} has ${few(missing)}; ${target} doesn't. That one is yours to fill in: wat reads the names, never the values.`, command: null, from: example });
      else if (wanted.length) add({ kind: "env", label: `Fill in ${target}`, why: `${example} lists ${wanted.length} ${wanted.length === 1 ? "name" : "names"}.`, command: null, from: example, fine: `${target} has every name ${example} lists.` });
    }
  }

  // 5. Compose: the services that come as images (a database, a cache), not the app's own build
  const composeFile = (["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"] as const).find((f) => files[f] !== undefined);
  if (composeFile) {
    const all = composeServices(files[composeFile]!);
    const backing = all.filter((s) => !s.build && safe(s.name));
    if (backing.length) {
      stack.push("Docker Compose");
      const names = backing.map((s) => s.name);
      const where = backing.map((s) => (s.ports.length ? `${s.name} on ${s.ports.join(", ")}` : s.name));
      if (ctx.programs && !has("docker")) notes.push("docker isn't installed, or isn't on the PATH wat sees.");
      add({ kind: "services", label: `Start ${few(names, 3)}`, why: `${composeFile}: ${list(where.slice(0, 6))}. Started in the background (docker compose down to stop).`, command: `docker compose up -d${backing.length === all.length ? "" : ` ${names.slice(0, 12).join(" ")}`}`, from: composeFile });
    } else if (all.length) notes.push(`${composeFile} builds the app itself (${few(all.map((s) => s.name))}); docker compose up runs it in containers instead.`);
  }

  // 6. Setup and the dev server: package.json's scripts, else Python's, else make or just
  const makefile = (["Makefile", "makefile", "GNUmakefile"] as const).find((f) => files[f] !== undefined);
  const justfile = (["justfile", "Justfile"] as const).find((f) => files[f] !== undefined);
  const targets = makefile ? makeTargets(files[makefile]!).filter(safe) : [];
  const recipes = justfile ? justRecipes(files[justfile]!).filter(safe) : [];
  const runner = recipes.length ? { tool: "just", from: justfile!, names: recipes } : targets.length ? { tool: "make", from: makefile!, names: targets } : null;
  let dev = false;
  if (pkg && pm) {
    for (const s of SETUP_SCRIPTS.filter((n) => typeof scripts[n] === "string").slice(0, 2)) add({ kind: "setup", label: `Run ${s}`, why: `package.json has a ${s} script.`, command: runScript(pm.name, s), from: "package.json" });
    const script = DEV_SCRIPTS.find((n) => typeof scripts[n] === "string");
    if (script) {
      dev = true;
      add({ kind: "dev", label: script === "dev" || script === "develop" ? "Start the dev server" : `Run ${script}`, why: `package.json's ${script} script. It keeps running in the terminal until you stop it.`, command: runScript(pm.name, script), from: "package.json", long: true });
    }
  }
  if (!dev && python) {
    const script = /\[project\.scripts\]\s*\n\s*([A-Za-z0-9][\w.-]*)\s*=/.exec(py ?? "")?.[1];
    const bin = (prog: string) => `${pyRun}${prog}`;
    const mod = present.includes("main.py") ? "main" : present.includes("app.py") ? "app" : null;
    let command: string | null = null, why = "";
    if (present.includes("manage.py")) (command = `${bin("python")} manage.py runserver`), (why = "manage.py is here: Django's own dev server.");
    else if (/\bfastapi\b/.test(pyDeps) && /\buvicorn\b/.test(pyDeps) && mod) (command = `${bin("uvicorn")} ${mod}:app --reload`), (why = `FastAPI and uvicorn are in the dependencies, and ${mod}.py is here.`);
    else if (/\bflask\b/.test(pyDeps) && mod) (command = `${bin("flask")} --app ${mod} run --debug`), (why = `Flask is in the dependencies, and ${mod}.py is here.`);
    else if (script && safe(script)) (command = bin(script)), (why = `pyproject.toml's [project.scripts] names ${script}.`);
    else if (mod) (command = `${bin("python")} ${mod}.py`), (why = `${mod}.py is here.`);
    if (command) {
      dev = true;
      add({ kind: "dev", label: "Start it", why: `${why} It keeps running in the terminal until you stop it.`, command, from: present.includes("manage.py") ? "manage.py" : "pyproject.toml", long: true });
    }
  }
  if (runner) {
    const lone = !pkg && !python;
    const setup = SETUP_TARGETS.find((t) => runner.names.includes(t));
    const start = DEV_TARGETS.find((t) => runner.names.includes(t));
    if (lone) stack.push(runner.tool === "make" ? "Makefile" : "justfile");
    if (lone && setup) add({ kind: "setup", label: `Run ${runner.tool} ${setup}`, why: `${runner.from} has a ${setup} target.`, command: `${runner.tool} ${setup}`, from: runner.from });
    if (!dev && start) {
      dev = true;
      add({ kind: "dev", label: `Run ${runner.tool} ${start}`, why: `${runner.from} has a ${start} target. It may keep running in the terminal until you stop it.`, command: `${runner.tool} ${start}`, from: runner.from, long: true });
    } else if (!lone || !start) {
      const other = runner.names.filter((n) => n !== setup || !lone).slice(0, 8);
      if (other.length) notes.push(`${runner.from} also has: ${other.join(", ")}.`);
    }
  }
  if (steps.length && !dev) notes.push("wat found no start command in these files (no dev or start script, no make or just target).");
  return { name, dir: ctx.dir, stack, read, steps, notes };
}
