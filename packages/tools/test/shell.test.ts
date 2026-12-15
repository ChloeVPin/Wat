/**
 * wat's shell notes ("how?" on copy and open buttons): every note matches its command and takes
 * its words apart; a near miss (a flag it has no note on, a value it doesn't know) is never
 * explained; joins, sudo, settings and blanks are drawn for what they are.
 */
import { describe, expect, it } from "vitest";
import { explain } from "../src/notes.ts";
import { matchShell, SHELL_NOTES, splitShell, wordsOf } from "../src/shell.ts";

/** Each note: a command it explains, the parts it draws (slots filled from the command), and a near miss. */
const CASES: Record<string, [cmd: string, parts: string[], nearMiss: string]> = {
  "shell.nvm-install": ["nvm install 22", ["nvm install", "22"], "nvm install --latest-npm 22"],
  "shell.nvm-use": ["nvm use --lts", ["nvm use", "--lts"], "nvm use --silent 22"],
  "shell.nvm-default": ["nvm alias default 22", ["nvm alias default", "22"], "nvm alias default"],
  "shell.fnm-install": ["fnm install 20", ["fnm install", "20"], "fnm install --progress=never 20"],
  "shell.fnm-use": ["fnm use --install-if-missing 20", ["fnm use", "--install-if-missing", "20"], "fnm use --silent-if-unchanged 20"],
  "shell.fnm-default": ["fnm default 20", ["fnm default", "20"], "fnm default"],
  "shell.volta-install": ["volta install node@22", ["volta install", "node@22"], "volta install typescript"],
  "shell.volta-pin": ["volta pin node@22 pnpm@9", ["volta pin", "node@22 pnpm@9"], "volta pin --verbose node@22"],
  "shell.corepack-enable": ["corepack enable pnpm", ["corepack enable", "pnpm"], "corepack enable --install-directory /x"],
  "shell.npm-install-all": ["npm install --legacy-peer-deps", ["npm install", "--legacy-peer-deps"], "npm install --force"],
  "shell.npm-install": ["npm i -D vitest @types/node", ["npm i", "-D", "vitest @types/node"], "npm install --save-optional vitest"],
  "shell.npm-ci": ["npm ci", ["npm ci"], "npm ci --omit=dev"],
  "shell.npm-uninstall": ["npm uninstall lodash", ["npm uninstall", "lodash"], "npm uninstall --no-save lodash"],
  "shell.npm-run": ["npm run dev -- --port 5174", ["npm run", "dev", "-- --port 5174"], "npm run dev --port 5174"],
  "shell.npm-start": ["npm test", ["npm test"], "npm test --watch"],
  "shell.npm-cache-clean": ["npm cache clean --force", ["npm cache clean", "--force"], "npm cache clean"],
  "shell.npm-view": ["npm view react versions", ["npm view", "react", "versions"], "npm view react --json"],
  "shell.npm-config-set": ['npm config set prefix "$HOME/.npm-global"', ["npm config set", 'prefix "$HOME/.npm-global"'], "npm config set --location=project x=y"],
  "shell.npx": ["npx prisma migrate dev", ["npx", "prisma", "migrate dev"], "npx --yes prisma"],
  "shell.pnpm-install": ["pnpm install --frozen-lockfile", ["pnpm install", "--frozen-lockfile"], "pnpm install --prod"],
  "shell.pnpm-add": ["pnpm add -D vitest", ["pnpm add", "-D", "vitest"], "pnpm add --save-peer vitest"],
  "shell.pnpm-remove": ["pnpm rm lodash", ["pnpm rm", "lodash"], "pnpm rm --recursive lodash"],
  "shell.pnpm-run": ["pnpm run build", ["pnpm run", "build"], "pnpm run --parallel build"],
  "shell.pnpm-script": ["pnpm vitest run -t 'adds'", ["pnpm vitest", "run -t 'adds'"], "pnpm audit"],
  "shell.yarn-install": ["yarn --frozen-lockfile", ["yarn", "--frozen-lockfile"], "yarn --check-files"],
  "shell.yarn-add": ["yarn add --dev jest", ["yarn add", "--dev", "jest"], "yarn add --peer jest"],
  "shell.yarn-remove": ["yarn remove jest", ["yarn remove", "jest"], "yarn remove"],
  "shell.yarn-run": ["yarn run dev", ["yarn run", "dev"], "yarn run --silent dev"],
  "shell.yarn-script": ["yarn tsc --noEmit", ["yarn tsc", "--noEmit"], "yarn upgrade"],
  "shell.bun-install": ["bun i", ["bun i"], "bun i --production"],
  "shell.bun-add": ["bun add -d zod", ["bun add", "-d", "zod"], "bun add --optional zod"],
  "shell.bun-remove": ["bun rm zod", ["bun rm", "zod"], "bun rm"],
  "shell.bun-run": ["bun run dev", ["bun run", "dev"], "bun run --watch dev"],
  "shell.node": ["node scripts/seed.js --dry", ["node", "scripts/seed.js", "--dry"], "node --inspect server.js"],
  "shell.version": ["node --version", ["node --version"], "node --versions"],
  "shell.venv": ["python3 -m venv .venv", ["python3 -m venv", ".venv"], "python3 -m venv --clear .venv"],
  "shell.activate": ["source .venv/bin/activate", ["source", ".venv/bin/activate"], "source ~/.zshrc"],
  "shell.pip-install": ["pip install -r requirements.txt", ["pip install", "-r requirements.txt"], "pip install --pre httpx"],
  "shell.pip-uninstall": ["pip uninstall -y flask", ["pip uninstall", "-y", "flask"], "pip uninstall -r reqs.txt"],
  "shell.python": ["python manage.py runserver 8001", ["python", "manage.py", "runserver 8001"], "python -c 'print(1)'"],
  "shell.brew-install": ["brew install ffmpeg", ["brew install", "ffmpeg"], "brew install --cask docker"],
  "shell.brew-upgrade": ["brew upgrade node", ["brew upgrade", "node"], "brew upgrade --greedy"],
  "shell.brew-services": ["brew services start postgresql@16", ["brew services start", "postgresql@16"], "brew services start --all"],
  "shell.brew-services-stop": ["brew services stop redis", ["brew services stop", "redis"], "brew services stop --keep redis"],
  "shell.apt-install": ["apt install -y ffmpeg", ["apt install", "-y", "ffmpeg"], "apt install --no-install-recommends ffmpeg"],
  "shell.apt-update": ["apt-get update", ["apt-get update"], "apt-get update -q"],
  "shell.lsof": ["lsof -iTCP:3000 -sTCP:LISTEN -n -P", ["lsof", "-iTCP:3000", "-sTCP:LISTEN", "-n", "-P"], "lsof +D /tmp -i"],
  "shell.ps": ["ps -p 48211", ["ps", "-p 48211"], "ps -o pid,comm"],
  "shell.kill": ["kill -9 48211", ["kill", "-9", "48211"], "kill -HUP 48211"],
  "shell.pkill": ["pkill -f 'next dev'", ["pkill", "-f", "'next dev'"], "pkill -u sam node"],
  "shell.git-status": ["git status -s", ["git status", "-s"], "git status --ignored"],
  "shell.git-fetch": ["git fetch --prune origin", ["git fetch", "--prune", "origin"], "git fetch --unshallow"],
  "shell.git-clone": ["git clone --depth 1 https://code.example/kit-maintainer/starter-kit.git kit", ["git clone", "--depth 1", "https://code.example/kit-maintainer/starter-kit.git", "kit"], "git clone --bare https://code.example/a.git"],
  "shell.git-pull": ["git pull --rebase origin main", ["git pull", "--rebase", "origin", "main"], "git pull --no-verify"],
  "shell.git-push": ["git push -u origin feat/x", ["git push", "-u", "origin", "feat/x"], "git push --force"],
  "shell.git-push-lease": ["git push --force-with-lease -u origin HEAD:main", ["git push", "--force-with-lease", "-u", "origin", "HEAD:main"], "git push --force-with-lease=main:abc origin"],
  "shell.git-branch-new": ["git branch kept/main-9f3c2ab origin/main", ["git branch", "kept/main-9f3c2ab", "origin/main"], "git branch -m old new"],
  "shell.git-reset-hard": ["git reset --hard HEAD~1", ["git reset --hard", "HEAD~1"], "git reset --hard --recurse-submodules"],
  "shell.git-checkout-files": ["git checkout -- .", ["git checkout --", "."], "git checkout ."],
  "shell.git-restore": ["git restore src/a.ts src/b.ts", ["git restore", "src/a.ts src/b.ts"], "git restore --staged src/a.ts"],
  "shell.git-clean-dry": ["git clean -n -d", ["git clean", "-n", "-d"], "git clean -f -d"],
  "shell.curl-download": ['curl -fsSL https://get.example.sh/i -o "${TMPDIR:-/tmp}/wat-review.sh"', ["curl", "-fsSL", "https://get.example.sh/i", '-o "${TMPDIR:-/tmp}/wat-review.sh"'], "curl -fsSL https://get.example.sh/i"],
  "shell.wget-download": ["wget -q -O /tmp/i.sh https://x.dev/i", ["wget", "-q", "-O /tmp/i.sh", "https://x.dev/i"], "wget -qO- https://x.dev/i"],
  "shell.wat-trash": ["wat trash -- dist node_modules", ["wat trash --", "dist node_modules"], "wat trash dist"],
  "shell.git-stash": ['git stash -u -m "wip"', ["git stash", "-u", '-m "wip"'], "git stash drop"],
  "shell.git-stash-pop": ["git stash pop", ["git stash pop"], "git stash pop --index"],
  "shell.git-stash-list": ["git stash list", ["git stash list"], "git stash list --stat"],
  "shell.git-rebase-continue": ["git rebase --continue", ["git rebase --continue"], "git rebase --continue now"],
  "shell.git-rebase-abort": ["git rebase --abort", ["git rebase --abort"], "git rebase --quit"],
  "shell.git-merge-abort": ["git merge --abort", ["git merge --abort"], "git merge --quit"],
  "shell.git-switch": ["git switch -c feat/x", ["git switch", "-c", "feat/x"], "git switch --discard-changes main"],
  "shell.git-checkout": ["git checkout -b fix-1", ["git checkout", "-b", "fix-1"], "git checkout ."],
  "shell.git-branch-delete": ["git branch -D old-a old-b", ["git branch", "-D", "old-a old-b"], "git branch -m old new"],
  "shell.git-remote": ["git remote -v", ["git remote", "-v"], "git remote add up x"],
  "shell.git-add": ["git add -A", ["git add", "-A"], "git add -p"],
  "shell.git-commit": ['git commit -am "hook up mailer"', ["git commit", '-am "hook up mailer"'], 'git commit --no-verify -m "x"'],
  "shell.git-log": ["git log --oneline -n 5", ["git log", "--oneline", "-n 5"], "git log -p"],
  "shell.docker-ps": ["docker ps --filter publish=6379", ["docker ps", "--filter publish=6379"], "docker ps --size"],
  "shell.docker-logs": ["docker logs -f --tail 50 api", ["docker logs", "-f", "--tail 50", "api"], "docker logs --since 5m api"],
  "shell.docker-start": ["docker start cache", ["docker start", "cache"], "docker start -a cache"],
  "shell.docker-stop": ["docker stop cache", ["docker stop", "cache"], "docker stop -t 0 cache"],
  "shell.compose-up": ["docker compose up -d --build", ["docker compose up", "-d", "--build"], "docker compose up --force-recreate"],
  "shell.compose-down": ["docker compose down -v", ["docker compose down", "-v"], "docker compose down --rmi all"],
  "shell.docker-run": ["docker run -d --name cache -p 6380:6379 redis:7", ["docker run", "-d", "--name cache", "-p 6380:6379", "redis:7"], "docker run --privileged redis:7"],
  "shell.docker-build": ["docker build -t ingest .", ["docker build", "-t ingest", "."], "docker build --no-cache ."],
  "shell.chmod": ["chmod 755 bin/run", ["chmod", "755", "bin/run"], "chmod 666 bin/run"],
  "shell.mkdir": ["mkdir -p src/lib", ["mkdir", "-p", "src/lib"], "mkdir -m 700 x"],
  "shell.cp": ["cp -n .env.example .env.local", ["cp", "-n", ".env.example", ".env.local"], "cp -f a b"],
  "shell.ls": ["ls -la ~/code", ["ls", "-la", "~/code"], "ls -R"],
  "shell.du": ["du -sh ~/code", ["du", "-sh", "~/code"], "du -a ~/code"],
  "shell.find": ["find . -name '*.log' -not -path './node_modules/*'", ["find", ".", "-name '*.log'", "-not", "-path './node_modules/*'"], "find . -name '*.log' -delete"],
  "shell.grep": ["grep -in config", ["grep", "-in", "config"], "grep -E 'a|b' x"],
  "shell.cat": ["cat .nvmrc", ["cat", ".nvmrc"], "cat -n .nvmrc"],
  "shell.tail": ["tail -f -n 100 log.txt", ["tail", "-f", "-n 100", "log.txt"], "tail -c 10 log.txt"],
  "shell.cd": ["cd ~/code/api", ["cd", "~/code/api"], "cd -P x"],
  "shell.export": ["export PATH=$HOME/.npm-global/bin:$PATH", ["export", "PATH=$HOME/.npm-global/bin:$PATH"], "export -n PATH"],
  "shell.clear": ["clear", ["clear"], "clear -x"],
  "shell.which": ["which node pnpm", ["which", "node pnpm"], "which -a node"],
  "shell.run-file": ["./build.sh --release", ["./build.sh", "--release"], "/bin/rm -rf /"],
};
// (grep -in: wat's notes have -i and -n, not the two joined; that near miss is the point of the next line)
CASES["shell.grep"] = ["grep -i -n config app.log", ["grep", "-i", "-n", "config", "app.log"], "grep -in config"];

describe("the shell notes", () => {
  it("have unique ids, a case each, and nothing a person can't read", () => {
    expect(new Set(SHELL_NOTES.map((n) => n.id)).size).toBe(SHELL_NOTES.length);
    expect(Object.keys(CASES).sort()).toEqual(SHELL_NOTES.map((n) => n.id).sort());
    for (const n of SHELL_NOTES) {
      expect(n.reads && n.changes && n.undo && n.says, n.id).toBeTruthy();
      // wat never runs these: its own Ctrl+Z never takes them back
      expect(n.undo, n.id).not.toMatch(/Ctrl\+Z|⌘Z/);
    }
  });

  it.each(Object.entries(CASES))("%s: matches, fills its slots, and refuses the near miss", (id, [cmd, parts, near]) => {
    const hit = matchShell(cmd);
    expect(hit && "note" in hit ? hit.note.id : hit, cmd).toBe(id);
    if (hit && "note" in hit) {
      expect(hit.parts.map((p) => p.text), cmd).toEqual(parts);
      for (const p of hit.parts) expect(p.says, `${cmd}: ${p.text}`).not.toBe("");
    }
    const miss = matchShell(near);
    expect(miss && "note" in miss ? miss.note.id : null, near).not.toBe(id);
  });

  it("say which word is missing when the command is theirs but a flag isn't", () => {
    expect(matchShell("pip install --pre httpx")).toEqual({ miss: "--pre", of: "pip install" });
    expect(matchShell("git push --force")).toEqual({ miss: "--force", of: "git push" });
    expect(matchShell("chmod 666 x")).toEqual({ miss: "666", of: "chmod" });
    // A longer head's miss is never read as a shorter head's hit: pnpm add is no script called "add".
    expect(matchShell("pnpm add --foo x")).toEqual({ miss: "--foo", of: "pnpm add" });
    // Nothing starts this way at all.
    expect(matchShell("aws sts get-caller-identity")).toBe(null);
    expect(matchShell("rm -rf node_modules")).toBe(null);
  });
});

describe("reading a command", () => {
  it("splits at && || ; | outside quotes, and says how each step joins", () => {
    expect(splitShell("a && b || c; d | e")).toEqual([{ text: "a" }, { text: "b", join: "&&" }, { text: "c", join: "||" }, { text: "d", join: ";" }, { text: "e", join: "|" }]);
    expect(splitShell("grep 'a|b' x && echo \"x && y\"")).toEqual([{ text: "grep 'a|b' x" }, { text: 'echo "x && y"', join: "&&" }]);
    expect(splitShell("clear;")).toEqual([{ text: "clear" }]);
    // What it won't read: a command inside a command, a background job, an unclosed quote.
    for (const c of ["kill $(lsof -t -i:3000)", "kill `cat pid`", "npm run dev &", "echo 'oops"]) expect(splitShell(c), c).toBe(null);
  });

  it("keeps quotes as written, and refuses a redirect into a file", () => {
    expect(wordsOf(`git commit -m "fix it"`)).toEqual([{ raw: "git", value: "git" }, { raw: "commit", value: "commit" }, { raw: "-m", value: "-m" }, { raw: '"fix it"', value: "fix it" }]);
    expect(wordsOf("echo hi > out.txt")).toBe(null);
    expect(wordsOf("node server.js > /dev/null")!.map((w) => w.raw)).toEqual(["node", "server.js", ">/dev/null"]);
  });
});

describe("explain: a copy button's command", () => {
  const copied = (c: string) => explain(c, ["clipboard_copy"]);

  it("nvm: every step its own note, joined by &&, and it says wat only copies", () => {
    const x = copied("nvm install 22 && nvm use 22 && npm install");
    expect(x.source).toBe("notes");
    expect(x.segments.map((s) => s.note?.id)).toEqual(["shell.nvm-install", "shell.nvm-use", "shell.npm-install-all"]);
    expect(x.segments.map((s) => s.join)).toEqual([undefined, "&&", "&&"]);
    expect(x.asides?.[0]).toMatch(/wat only copies this/);
    expect(x.ask).toBeUndefined();
    // No version: what nvm does instead is said, not left out.
    expect(copied("nvm use").asides).toContain("No version given: nvm reads it from `.nvmrc`.");
  });

  it("a pipe, a ; and a setting in front are drawn for what they are", () => {
    expect(copied("ps aux | grep -i node").segments.map((s) => s.join)).toEqual([undefined, "|"]);
    expect(copied("clear; pnpm dev").segments[1]!.join).toBe(";");
    expect(copied("PORT=3001 npm run dev").segments[0]!.parts[0]).toMatchObject({ text: "PORT=3001", says: "a setting, for this one run only" });
    expect(copied("node server.js 2>&1").segments[0]!.parts.at(-1)).toMatchObject({ text: "2>&1", role: "op" });
  });

  it("sudo: drawn as a part, and wat says it never runs it", () => {
    const x = copied("sudo apt install -y ffmpeg");
    expect(x.segments[0]!.parts.map((p) => p.text)).toEqual(["sudo", "apt install", "-y", "ffmpeg"]);
    expect(x.asides).toContain("wat itself never runs `sudo`: a command with it is yours to run.");
  });

  it("a blank to fill in is named", () => {
    expect(copied("npm uninstall <pkg>").asides).toContain("`<pkg>` is a blank: fill it in before you run it.");
  });

  it("an unknown flag: the segment whole, naming the flag, and where to ask", () => {
    const x = copied("pip install --pre httpx");
    expect(x.source).toBe("none");
    expect(x.segments).toEqual([{ parts: [{ text: "pip install --pre httpx", role: "program", says: "", unknown: true, missing: "--pre", of: "pip install" }] }]);
    expect(x.ask).toBe("pip");
    // In a chain, only that step: the rest is still explained.
    const chain = copied("cd api && pip install --pre httpx");
    expect(chain.source).toBe("notes");
    expect(chain.segments[1]!.parts[0]).toMatchObject({ unknown: true, missing: "--pre" });
    expect(chain.ask).toBe("pip");
  });

  it("a web address or a path copied as text is said to be one", () => {
    expect(copied("https://nodejs.org/en/download").note?.id).toBe("text.url");
    expect(copied("/Users/sam/code/api/.env").note?.id).toBe("text.path");
  });

  it("an open button: wat hands a local address to the browser", () => {
    const x = explain("open http://localhost:3000", ["open_url"]);
    expect(x.note?.id).toBe("shell.open-url");
    expect(x.segments[0]!.parts.map((p) => p.text)).toEqual(["open", "http://localhost:3000"]);
    expect(explain("open -a Safari", ["open_url"]).source).toBe("none");
  });

  it("a button that changes something is never read with the shell notes", () => {
    // chmod_exec runs exactly chmod u+x: +x is not what it runs, whatever the shell notes say about +x
    expect(explain("chmod +x deploy.sh", ["chmod_exec"]).source).toBe("none");
  });
});
