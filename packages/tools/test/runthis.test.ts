import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readManifests, runThisPlan } from "../src/node/runthis.ts";
import { composeServices, envNames, justRecipes, makeTargets, namesOnly, nodeFits, packageManager, planRun, wantedNode, type RunPlan } from "../src/runthis.ts";

const SECRET = ["sk", "live", "51NxRunThisSecretValue0123456789"].join("_");
const cmds = (p: RunPlan) => p.steps.map((s) => s.command);
const step = (p: RunPlan, kind: string) => p.steps.find((s) => s.kind === kind);
const all = (p: RunPlan) => JSON.stringify(p);

/** Six repos, as the files wat reads of them. */
const REPOS = {
  pnpmNext: {
    ".nvmrc": "20\n",
    "package.json": JSON.stringify({ name: "storefront", packageManager: "pnpm@9.1.0", scripts: { dev: "next dev", build: "next build", start: "next start", lint: "next lint" }, dependencies: { next: "14.2.0", react: "18.3.0" } }),
    ".env.example": `DATABASE_URL=postgres://user:pass@localhost/db\nSTRIPE_SECRET_KEY=${SECRET}\n# a comment\nNEXT_PUBLIC_URL=\n`,
  },
  npmCompose: {
    "package.json": JSON.stringify({ name: "api", engines: { node: ">=18" }, scripts: { start: "node server.js", dev: "nodemon server.js", "db:migrate": "knex migrate:latest", test: "jest" }, dependencies: { express: "^4", pg: "^8" } }),
    "docker-compose.yml": `version: "3.9"\nservices:\n  postgres:\n    image: postgres:16\n    environment:\n      POSTGRES_PASSWORD: ${SECRET}\n    ports:\n      - "5432:5432"\n  redis:\n    image: redis:7\n    ports: ["127.0.0.1:6379:6379"]\nvolumes:\n  pgdata:\n`,
    ".env.example": "DATABASE_URL=\nREDIS_URL=\nSESSION_SECRET=\n",
    ".env": `DATABASE_URL=\nSESSION_SECRET=\n`,
  },
  pythonUv: {
    ".python-version": "3.12\n",
    "pyproject.toml": `[project]\nname = "ledger"\nversion = "0.1.0"\ndependencies = ["fastapi>=0.110", "uvicorn[standard]"]\n\n[tool.uv]\ndev-dependencies = ["pytest"]\n`,
  },
  bun: {
    "package.json": JSON.stringify({ name: "edge-thing", scripts: { dev: "bun --hot src/index.ts", test: "bun test" }, dependencies: { hono: "^4" } }),
  },
  turbo: {
    ".node-version": "v22.3.0\n",
    "package.json": JSON.stringify({ name: "acme", private: true, packageManager: "pnpm@9.12.1+sha512.abc", workspaces: ["apps/*", "packages/*"], scripts: { dev: "turbo dev", build: "turbo build", setup: "node scripts/setup.mjs" }, devDependencies: { turbo: "^2" } }),
    "turbo.json": JSON.stringify({ tasks: { dev: { persistent: true } } }),
    "pnpm-workspace.yaml": "packages:\n  - apps/*\n  - packages/*\n",
  },
  makefileOnly: {
    Makefile: `.PHONY: setup dev test\nBIN := ./bin\n\nsetup:\n\tgo mod download\n\ndev: setup\n\tgo run ./cmd/server\n\ntest:\n\tgo test ./...\n\n%.o: %.c\n\tcc -c $<\n`,
  },
};

describe("wat run this: six repo shapes", () => {
  it("a pnpm Next app", () => {
    const p = planRun(REPOS.pnpmNext, { dir: "/home/me/code/storefront", node: "22.3.0", programs: ["nvm", "pnpm", "docker"], present: ["pnpm-lock.yaml"] });
    expect(p.name).toBe("storefront");
    expect(p.stack).toEqual(["Next.js", "Node 20", "pnpm 9.1.0"]);
    expect(cmds(p)).toEqual(["nvm install", "pnpm install", "cp .env.example .env", "pnpm dev"]);
    expect(step(p, "runtime")).toMatchObject({ label: "Switch to Node 20", from: ".nvmrc" });
    expect(step(p, "runtime")!.why).toBe(".nvmrc asks for Node 20; this machine runs Node 22.3.0.");
    expect(step(p, "env")!.why).toContain("3 names to fill in: DATABASE_URL, STRIPE_SECRET_KEY and NEXT_PUBLIC_URL");
    expect(step(p, "dev")).toMatchObject({ label: "Start the dev server", long: true });
    expect(p.read).toEqual([".nvmrc", "package.json", ".env.example"]);
  });
  it("the same app once it is set up: the steps that are already true start ticked", () => {
    const p = planRun({ ...REPOS.pnpmNext, ".env": "DATABASE_URL=x\nSTRIPE_SECRET_KEY=y\nNEXT_PUBLIC_URL=z\n" }, { dir: "/x/storefront", node: "20.11.1", programs: ["nvm", "pnpm"], present: ["pnpm-lock.yaml", "node_modules"] });
    expect(p.steps.map((s) => !!s.fine)).toEqual([true, true, true, false]);
    expect(step(p, "runtime")!.fine).toBe("This machine runs Node 20.11.1.");
  });
  it("npm with compose and postgres", () => {
    const p = planRun(REPOS.npmCompose, { dir: "/home/me/code/api", node: "20.11.0", programs: ["docker"], present: ["package-lock.json"] });
    expect(p.stack).toEqual(["Express", "Node >=18", "npm", "Docker Compose"]);
    expect(cmds(p)).toEqual([null, "npm install", null, "docker compose up -d", "npm run db:migrate", "npm run dev"]);
    expect(step(p, "runtime")!.fine).toBeTruthy();
    expect(step(p, "services")).toMatchObject({ label: "Start postgres and redis" });
    expect(step(p, "services")!.why).toContain("postgres on 5432 and redis on 6379");
    expect(step(p, "env")).toMatchObject({ label: "Add 1 name to .env", command: null });
    expect(step(p, "env")!.why).toContain("REDIS_URL");
  });
  it("python with uv", () => {
    const p = planRun(REPOS.pythonUv, { dir: "/home/me/code/ledger", programs: ["uv"], present: ["uv.lock", "main.py"] });
    expect(p.name).toBe("ledger");
    expect(p.stack).toEqual(["Python 3.12", "uv"]);
    expect(cmds(p)).toEqual(["uv sync", "uv run uvicorn main:app --reload"]);
  });
  it("python with only a requirements.txt: a venv in the folder, never the system's pip", () => {
    const p = planRun({ "requirements.txt": "flask==3.0\n" }, { dir: "/x/site", present: ["app.py"] });
    expect(cmds(p)).toEqual(["python3 -m venv .venv", ".venv/bin/pip install -r requirements.txt", ".venv/bin/flask --app app run --debug"]);
    expect(planRun({ "requirements.txt": "django\n" }, { dir: "/x/site", present: ["manage.py", "venv"] }).steps.map((s) => s.command)).toEqual(["python3 -m venv venv", "venv/bin/pip install -r requirements.txt", "venv/bin/python manage.py runserver"]);
  });
  it("bun", () => {
    const p = planRun(REPOS.bun, { dir: "/home/me/code/edge-thing", node: "22.1.0", programs: ["bun"], present: ["bun.lockb"] });
    expect(p.stack).toEqual(["Hono", "bun"]);
    expect(cmds(p)).toEqual(["bun install", "bun run dev"]);
    expect(step(p, "install")!.why).toBe("bun.lockb says bun.");
  });
  it("a turbo monorepo", () => {
    const p = planRun(REPOS.turbo, { dir: "/home/me/code/acme", node: "20.9.0", programs: ["fnm", "corepack"], present: ["pnpm-lock.yaml"] });
    expect(p.stack).toEqual(["Node 22.3.0", "pnpm 9.12.1", "a Turborepo monorepo"]);
    expect(cmds(p)).toEqual(["fnm use --install-if-missing", "corepack enable pnpm", "pnpm install", "pnpm run setup", "pnpm dev"]);
  });
  it("a Makefile and nothing else", () => {
    const p = planRun(REPOS.makefileOnly, { dir: "/home/me/code/server", programs: ["make"] });
    expect(p.name).toBe("server");
    expect(p.stack).toEqual(["Makefile"]);
    expect(cmds(p)).toEqual(["make setup", "make dev"]);
    expect(makeTargets(REPOS.makefileOnly.Makefile)).toEqual(["setup", "dev", "test"]);
  });
  it("a folder with nothing wat knows: no steps", () => {
    expect(planRun({}, { dir: "/home/me/notes" }).steps).toEqual([]);
    expect(planRun({ "package.json": "{ not json" }, { dir: "/home/me/notes" }).steps).toEqual([]);
  });
});

describe("what never ends up in a plan", () => {
  it("no value from an env file or a compose file, only names", () => {
    for (const [name, files] of Object.entries(REPOS)) {
      const p = planRun(files, { dir: `/x/${name}`, node: "22.0.0", programs: ["nvm", "docker"] });
      expect(all(p), name).not.toContain(SECRET);
      expect(all(p), name).not.toContain("postgres://");
    }
    expect(envNames(`A=1\nexport B="two"\n  C = 3\n#D=4\nnot a line\nA=again\n`)).toEqual(["A", "B", "C"]);
    expect(namesOnly(`STRIPE=${SECRET}\nexport DB="postgres://u:p@h/db"\n`)).toBe("STRIPE=\nDB=");
  });
  it("a script or target name that is not a plain word never reaches a command", () => {
    const evil = planRun({ "package.json": JSON.stringify({ name: "x; rm -rf ~", scripts: { "dev; rm -rf ~": "x", "setup$(curl evil)": "y" } }), Makefile: "dev;rm:\n\ttrue\n$(shell rm -rf ~):\n\ttrue\n" }, { dir: "/x/evil" });
    expect(cmds(evil)).toEqual(["npm install"]);
    expect(evil.name).toBe("evil");
    const compose = planRun({ "compose.yaml": "services:\n  db:\n    image: postgres\n  'web;rm':\n    image: x\n  app:\n    build: .\n" }, { dir: "/x/c" });
    expect(cmds(compose)).toEqual(["docker compose up -d db"]);
    const node = planRun({ ".nvmrc": "20; rm -rf ~\n", "package.json": "{}" }, { dir: "/x/n", programs: ["fnm"] });
    expect(node.steps[0]!.command).toBe("fnm use --install-if-missing");
    expect(planRun({ ".node-version": "$(reboot)\n", "package.json": "{}" }, { dir: "/x/n", programs: ["nvm"] }).steps[0]!.command).toBeNull();
  });
});

describe("the readers", () => {
  it("the Node a project wants, and whether this one fits", () => {
    expect(wantedNode({ ".nvmrc": "v20.11.0\n" })).toEqual({ version: "20.11.0", from: ".nvmrc", exact: true });
    expect(wantedNode({ ".tool-versions": "python 3.12.1\nnodejs 18.19.0\n" })).toEqual({ version: "18.19.0", from: ".tool-versions", exact: true });
    expect(wantedNode({ "package.json": '{"engines":{"node":"^20 || >=22"}}' })).toEqual({ version: "^20 || >=22", from: "package.json", exact: false });
    expect(nodeFits("20", true, "20.11.0")).toBe(true);
    expect(nodeFits("20.11.0", true, "v20.12.0")).toBe(false);
    expect(nodeFits("lts/iron", true, "20.11.0")).toBeNull();
    expect(nodeFits(">=18", false, "22.0.0")).toBe(true);
    expect(nodeFits(">=18 <21", false, "22.0.0")).toBe(false);
    expect(nodeFits("^20 || >=22", false, "21.0.0")).toBe(false);
    expect(nodeFits("20.x", false, "20.1.0")).toBe(true);
  });
  it("the package manager: the field, else the lockfile, else npm", () => {
    expect(packageManager({ packageManager: "yarn@4.1.0" }, ["pnpm-lock.yaml"])).toEqual({ name: "yarn", version: "4.1.0", from: "package.json" });
    expect(packageManager({}, ["yarn.lock"])?.name).toBe("yarn");
    expect(packageManager({}, [])).toEqual({ name: "npm", version: null, from: "package.json" });
    expect(packageManager(null, ["yarn.lock"])).toBeNull();
  });
  it("compose services and the host ports they publish", () => {
    expect(composeServices("services:\n  pg:\n    image: postgres\n    ports:\n      - 5432:5432\n")[0]!.ports).toEqual([5432]);
    const s = composeServices(`services:\n  db:\n    image: "postgres:16" # the db\n    ports:\n      - "\${PG_PORT:-5433}:5432"\n      - 9000\n  web:\n    build: .\n    ports:\n      - target: 80\n        published: 8080\n  cache:\n    image: redis\n    ports: [ "6379:6379/tcp" ]\nnetworks:\n  x:\n    driver: bridge\n`);
    expect(s).toEqual([{ name: "db", image: "postgres:16", build: false, ports: [5433] }, { name: "web", image: null, build: true, ports: [8080] }, { name: "cache", image: "redis", build: false, ports: [6379] }]);
  });
  it("just recipes", () => {
    expect(justRecipes(`set shell := ["bash", "-c"]\nport := "3000"\n\ndev:\n  cargo watch -x run\n\n@test filter="":\n  cargo test {{filter}}\n\nbuild target: dev\n  cargo build\n`)).toEqual(["dev", "test", "build"]);
    expect(planRun({ justfile: "dev:\n  cargo run\n" }, { dir: "/x/rs" }).steps.map((s) => s.command)).toEqual(["just dev"]);
  });
});

describe("the loader", () => {
  it("reads the manifest files and nothing else; env files keep their names only", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-runthis-"));
    try {
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "shop", scripts: { dev: "vite" }, devDependencies: { vite: "^5" } }));
      fs.writeFileSync(path.join(dir, ".env.example"), "API_KEY=\nDB_URL=\n");
      fs.writeFileSync(path.join(dir, ".env"), `API_KEY=${SECRET}\n`);
      fs.writeFileSync(path.join(dir, "secrets.txt"), SECRET);
      fs.writeFileSync(path.join(dir, "pnpm-lock.yaml"), `lockfileVersion: 9 # ${SECRET}\n`);
      fs.mkdirSync(path.join(dir, "src"));
      fs.writeFileSync(path.join(dir, "src", "index.ts"), `const key = "${SECRET}";\n`);
      fs.mkdirSync(path.join(dir, "node_modules"));
      const m = await readManifests(dir);
      expect(Object.keys(m.files).sort()).toEqual([".env", ".env.example", "package.json"]);
      expect(m.files[".env"]).toBe("API_KEY=");
      expect(m.present.sort()).toEqual(["node_modules", "pnpm-lock.yaml"]);
      expect(JSON.stringify(m)).not.toContain(SECRET);
      const p = await runThisPlan(dir, { node: "22.0.0", programs: ["pnpm"] });
      expect(p.steps.map((s) => s.command)).toEqual(["pnpm install", null, "pnpm dev"]);
      expect(p.steps[0]!.fine).toMatch(/node_modules is already here/);
      expect(p.steps[1]!.why).toContain("DB_URL");
      expect(JSON.stringify(p)).not.toContain(SECRET);
      expect((await runThisPlan(path.join(dir, "nope"), { node: null, programs: [] })).steps).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
