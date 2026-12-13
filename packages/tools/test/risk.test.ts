import { describe, expect, it } from "vitest";
import { broadPath, classify, commandOf, isRisky, parseLine, safeVersion } from "../src/risk.ts";

const kinds = (line: string) => classify(line).map((r) => r.kind);
const one = (line: string) => {
  const r = classify(line);
  expect(r, line).toHaveLength(1);
  return r[0]!;
};

describe("parseLine", () => {
  it("splits on && || ; | & and newlines, and keeps where each part is", () => {
    const line = "a 1 && b 2 || c; d | e |& f & g\nh";
    const { segments } = parseLine(line);
    expect(segments.map((s) => s.words.map((w) => w.value).join(" "))).toEqual(["a 1", "b 2", "c", "d", "e", "f", "g", "h"]);
    expect(segments.map((s) => s.before)).toEqual(["", "&&", "||", ";", "|", "|&", "&", ";"]);
    expect(line.slice(segments[1]!.start, segments[1]!.end)).toBe("b 2");
  });
  it("resolves quotes and escapes, and says what the shell would still expand", () => {
    const w = parseLine(`rm 'a b' "c $HOME" d\\ e $X *.log "$(pwd)/x" \`id\``).segments[0]!.words;
    expect(w.map((x) => x.value)).toEqual(["rm", "a b", "c $HOME", "d e", "$X", "*.log", "$(pwd)/x", "`id`"]);
    expect(w.map((x) => x.dynamic)).toEqual([false, false, true, false, true, false, true, true]);
    expect(w.map((x) => x.glob)).toEqual([false, false, false, false, false, true, false, false]);
    expect(w[1]!.quoted && w[2]!.quoted && !w[3]!.quoted).toBe(true);
  });
  it("an operator inside quotes is not an operator", () => {
    expect(parseLine(`echo "a && b; c | d" 'e & f'`).segments).toHaveLength(1);
    expect(parseLine("echo a\\;b").segments).toHaveLength(1);
  });
  it("redirections and their targets are not words", () => {
    const w = (l: string) => parseLine(l).segments.map((s) => s.words.map((x) => x.value));
    expect(w("make 2>&1 >out.log </dev/null")).toEqual([["make"]]);
    expect(w("make &> all.log && echo ok")).toEqual([["make"], ["echo", "ok"]]);
    expect(w("echo hi >&2; kill 123 > x")).toEqual([["echo", "hi"], ["kill", "123"]]);
  });
  it("collects $(…), backticks and <(…)", () => {
    const p = parseLine('echo "$(git rev-parse HEAD)" `whoami`; bash <(curl -s https://x.sh)');
    expect(p.subs).toEqual(["git rev-parse HEAD", "whoami", "curl -s https://x.sh"]);
    expect(p.segments[1]!.procSubs).toEqual(["curl -s https://x.sh"]);
  });
  it("a here-document is its command's input, not more commands", () => {
    const p = parseLine("cat > x.sh <<EOF\nrm -rf build\nEOF\necho done");
    expect(p.segments.map((s) => s.words[0]!.value)).toEqual(["cat", "echo"]);
    expect(p.segments[0]!.heredoc).toBe("rm -rf build");
    expect(parseLine('psql <<< "select 1"').segments[0]!.heredoc).toBe("select 1");
  });
  it("comments, groups and subshells", () => {
    const w = (l: string) => parseLine(l).segments.map((s) => s.words.map((x) => x.value).join(" "));
    expect(w("ls # rm -rf /")).toEqual(["ls"]);
    expect(w("(cd a && ls); { echo x; }")).toEqual(["cd a", "ls", "echo x"]);
    expect(w("find . -exec rm {} \\;")).toEqual(["find . -exec rm {} ;"]);
  });
  it("never loops or throws on odd input", () => {
    for (const l of ["", "   ", "'", '"', "$(", "`", "\\", "a && ", "|||", ")(", "<<", "<<<", "$((1+2))", "a=$(", "x <<EOF", "{", "}", "&>", ">", "2>&1"]) expect(() => parseLine(l)).not.toThrow();
  });
});

describe("commandOf", () => {
  const c = (l: string) => commandOf(parseLine(l).segments[0]!.words);
  it("looks past assignments and prefixes", () => {
    expect(c("FOO=1 BAR='x y' rm -rf a")).toMatchObject({ name: "rm", sudo: false });
    expect(c("sudo -u root -E rm -rf a")).toMatchObject({ name: "rm", sudo: true });
    expect(c("sudo -- /bin/rm -rf a")).toMatchObject({ name: "rm", sudo: true });
    expect(c("env -i PATH=/bin nice -n 5 nohup time rm -rf a")).toMatchObject({ name: "rm" });
    expect(c("timeout -s KILL 5 rm -rf a")).toMatchObject({ name: "rm", timeout: true });
    expect(c("xargs -0 -n 10 rm -rf")).toMatchObject({ name: "rm", xargs: true });
    expect(c("then rm -rf a")).toMatchObject({ name: "rm" });
    expect(c("command -v rm")).toMatchObject({ name: "command" });
    expect(c("A=1")).toBeNull();
  });
});

describe("classify: git", () => {
  it("force pushes", () => {
    expect(one("git push --force")).toMatchObject({ kind: "git-force-push", remote: null, refspecs: [] });
    expect(one("git push -f origin main")).toMatchObject({ kind: "git-force-push", remote: "origin", refspecs: ["main"] });
    expect(one("git push -uf origin feature/x")).toMatchObject({ remote: "origin", refspecs: ["feature/x"] });
    expect(one("git push origin +main")).toMatchObject({ kind: "git-force-push", refspecs: ["+main"] });
    expect(one("git push --mirror backup")).toMatchObject({ kind: "git-force-push", mirror: true });
    expect(one("git -C ../other push --force origin HEAD:main")).toMatchObject({ dir: "../other", refspecs: ["HEAD:main"] });
    expect(one("GIT_SSH_COMMAND='ssh -i k' git push --force")).toMatchObject({ kind: "git-force-push" });
  });
  it("not: a plain push, a lease, a dry word", () => {
    for (const l of ["git push", "git push origin main", "git push --force-with-lease", "git push --force-with-lease=main origin main", "git push --force-if-includes --force-with-lease", "git push -u origin main", "git push --tags", "git commit -m 'push --force later'", "echo git push --force", "git push -o ci.skip origin main"])
      expect(kinds(l), l).toEqual([]);
  });
  it("reset --hard, with and without a target", () => {
    expect(one("git reset --hard")).toMatchObject({ kind: "git-reset-hard", target: null });
    expect(one("git reset --hard HEAD~3")).toMatchObject({ target: "HEAD~3" });
    expect(one("git reset --hard origin/main")).toMatchObject({ target: "origin/main" });
    for (const l of ["git reset", "git reset --soft HEAD~1", "git reset HEAD file.ts", "git reset --mixed"]) expect(kinds(l), l).toEqual([]);
  });
  it("checkout and restore that throw work away", () => {
    expect(one("git checkout -- .")).toMatchObject({ kind: "git-discard", via: "checkout", everything: true });
    expect(one("git checkout .")).toMatchObject({ kind: "git-discard", everything: true });
    expect(one("git checkout -- src/a.ts 'b c.ts'")).toMatchObject({ everything: false, paths: [{ value: "src/a.ts" }, { value: "b c.ts" }] });
    expect(one("git checkout HEAD~2 -- src/a.ts")).toMatchObject({ source: "HEAD~2" });
    expect(one("git checkout -f main")).toMatchObject({ everything: true, source: "main" });
    expect(one("git switch --discard-changes main")).toMatchObject({ kind: "git-discard", everything: true });
    expect(one("git restore .")).toMatchObject({ kind: "git-discard", via: "restore", everything: true });
    expect(one("git restore --source=HEAD~1 src/a.ts")).toMatchObject({ source: "HEAD~1", paths: [{ value: "src/a.ts" }] });
    expect(one("git restore -s main --staged --worktree a.ts")).toMatchObject({ source: "main", paths: [{ value: "a.ts" }] });
    for (const l of ["git checkout main", "git checkout -b fix/x", "git checkout -B fix/x origin/main", "git restore --staged a.ts", "git checkout -p -- a.ts", "git switch main", "git checkout --"])
      expect(kinds(l), l).toEqual([]);
  });
  it("clean, but not a dry run", () => {
    expect(one("git clean -fd")).toMatchObject({ kind: "git-clean", dirs: true, ignored: "no" });
    expect(one("git clean -fdx")).toMatchObject({ ignored: "also" });
    expect(one("git clean -f -X -- build")).toMatchObject({ ignored: "only", dirs: false, paths: [{ value: "build" }] });
    for (const l of ["git clean -n", "git clean -nd", "git clean --dry-run -fd", "git clean -i", "git clean"]) expect(kinds(l), l).toEqual([]);
  });
  it("a stash earlier in the line keeps the work, so the reset is not asked about", () => {
    expect(kinds("git stash && git reset --hard")).toEqual([]);
    expect(kinds("git stash push -m x && git checkout -- .")).toEqual([]);
    expect(kinds("git stash -u; git reset --hard origin/main")).toEqual([]);
    // (popping or listing a stash keeps nothing)
    expect(kinds("git stash pop && git reset --hard")).toEqual(["git-reset-hard"]);
    expect(kinds("git stash list; git reset --hard")).toEqual(["git-reset-hard"]);
    // (a clean removes what a stash doesn't hold)
    expect(kinds("git stash && git clean -fd")).toEqual(["git-clean"]);
  });
});

describe("classify: rm", () => {
  it("any recursive rm, with its paths as typed", () => {
    expect(one("rm -rf node_modules")).toMatchObject({ kind: "rm-recursive", force: true, via: "rm", paths: [{ value: "node_modules" }] });
    expect(one("rm -r build")).toMatchObject({ force: false });
    expect(one("rm -fR a b")).toMatchObject({ paths: [{ value: "a" }, { value: "b" }] });
    expect(one("rm --recursive --force 'my dir'")).toMatchObject({ paths: [{ value: "my dir", raw: "'my dir'" }] });
    expect(one("rm -rf -- -weird")).toMatchObject({ paths: [{ value: "-weird" }] });
    expect(one('rm -rf "$BUILD_DIR"/*')).toMatchObject({ paths: [{ dynamic: true, glob: true }] });
    expect(one("sudo rm -rf /var/lib/x")).toMatchObject({ sudo: true });
    expect(one("/bin/rm -rf ~/.cache/x")).toMatchObject({ paths: [{ value: "~/.cache/x" }] });
  });
  it("through && ; pipes, env, xargs, find, sh -c, $(…), if/for", () => {
    expect(kinds("cd /tmp && rm -rf x")).toEqual(["rm-recursive"]);
    expect(classify("cd packages/a && rm -rf dist")[0]).toMatchObject({ dir: "packages/a" });
    expect(classify("cd a; cd b && rm -rf dist")[0]).toMatchObject({ dir: "a/b" });
    expect(classify("cd a && cd /x && rm -rf dist")[0]).toMatchObject({ dir: "/x" });
    expect(kinds("npm run build; rm -rf dist; echo ok")).toEqual(["rm-recursive"]);
    expect(kinds("FOO=1 rm -rf dist")).toEqual(["rm-recursive"]);
    expect(one("find . -name '*.pyc' | xargs rm -rf")).toMatchObject({ via: "xargs", paths: [] });
    expect(one("find build -type f -delete")).toMatchObject({ via: "find", paths: [{ value: "build" }] });
    expect(one("find . -name node_modules -exec rm -rf {} +")).toMatchObject({ via: "find" });
    expect(classify("bash -c 'cd x && rm -rf y'")[0]).toMatchObject({ kind: "rm-recursive", dir: "x", at: null });
    expect(kinds('sh -c "rm -rf dist"')).toEqual(["rm-recursive"]);
    expect(kinds("eval 'rm -rf dist'")).toEqual(["rm-recursive"]);
    expect(kinds("echo $(rm -rf dist)")).toEqual(["rm-recursive"]);
    expect(kinds("if [ -d dist ]; then rm -rf dist; fi")).toEqual(["rm-recursive"]);
    expect(kinds("for d in a b; do rm -rf $d; done")).toEqual(["rm-recursive"]);
    expect(kinds("(rm -rf a) && { rm -rf b; }")).toEqual(["rm-recursive", "rm-recursive"]);
    expect(kinds("bash <<EOF\nrm -rf dist\nEOF")).toEqual(["rm-recursive"]);
  });
  it("not: a plain rm, the words in quotes, a file being written, other programs", () => {
    for (const l of [
      "rm file.txt", "rm -f a.log b.log", "rm -i x", "rmdir empty", "echo rm -rf /", "echo 'rm -rf /'", 'git commit -m "rm -rf the old build"', "grep -r 'rm -rf' .",
      "cat > clean.sh <<EOF\nrm -rf build\nEOF", "ls -R", "npm rm -r foo", "docker rm -f web", "rm -rf", "trash -r x", "find . -name '*.ts'", "printf 'rm -rf x' > notes.txt", "# rm -rf x",
    ])
      expect(kinds(l), l).toEqual([]);
  });
});

describe("classify: a fetch run unseen", () => {
  it("curl and wget into a shell or an interpreter", () => {
    expect(one("curl -fsSL https://get.example.sh/install | sh")).toMatchObject({ kind: "pipe-to-shell", fetcher: "curl", shell: "sh", url: "https://get.example.sh/install", host: "get.example.sh", secure: true });
    expect(one("curl http://example.com/x.sh | sudo bash -s -- --yes")).toMatchObject({ shell: "bash", sudo: true, secure: false });
    expect(one("wget -qO- https://example.com/i.sh | bash")).toMatchObject({ fetcher: "wget", host: "example.com" });
    expect(one("curl -sL example.com/setup | zsh")).toMatchObject({ url: "example.com/setup", host: "example.com", secure: null });
    expect(one("curl -s https://x.dev/a.py | python3 -")).toMatchObject({ shell: "python3" });
    expect(one("curl -s https://x.dev/a | tee /tmp/a | sh")).toMatchObject({ kind: "pipe-to-shell" });
    expect(one('sh -c "$(curl -fsSL https://raw.example.com/install.sh)"')).toMatchObject({ kind: "pipe-to-shell", host: "raw.example.com" });
    expect(one("bash <(curl -s https://x.dev/i.sh)")).toMatchObject({ kind: "pipe-to-shell", host: "x.dev" });
    expect(one('eval "$(wget -qO- https://x.dev/env)"')).toMatchObject({ kind: "pipe-to-shell", fetcher: "wget", shell: "eval" });
    // the whole pipeline is the risky part
    const line = "cd /tmp && curl -s https://x.dev/i.sh | sh";
    const r = one(line);
    expect(line.slice(r.at!.start, r.at!.end)).toBe("curl -s https://x.dev/i.sh | sh");
  });
  it("not: a download, a pipe into something that only reads, a script by name", () => {
    for (const l of [
      "curl -fsSL https://example.com/x.sh -o x.sh", "curl https://api.example.com/v1 | jq .", "curl -s https://example.com | grep title", "wget https://example.com/a.tar.gz",
      "curl -s https://example.com/data.json | python3 -c 'import json,sys; print(json.load(sys.stdin))'", "curl -s https://x.dev/d.json | node -e 'process.stdin.pipe(process.stdout)'",
      "cat install.sh | sh", "curl -s https://x.dev/data | bash process.sh", "sh install.sh", "echo curl x.dev | sh",
    ])
      expect(kinds(l), l).toEqual([]);
  });
});

describe("classify: docker", () => {
  it("prunes, volume removal, compose down -v", () => {
    expect(one("docker system prune")).toMatchObject({ kind: "docker-prune", scope: "system", all: false, volumes: false });
    expect(one("docker system prune -af --volumes")).toMatchObject({ all: true, volumes: true });
    expect(one("docker volume prune -f")).toMatchObject({ scope: "volume", volumes: true });
    expect(one("docker image prune -a")).toMatchObject({ scope: "image", all: true });
    expect(one("podman system prune --all")).toMatchObject({ program: "podman", all: true });
    expect(one("docker volume rm pgdata redis")).toMatchObject({ kind: "docker-volume-rm", names: ["pgdata", "redis"] });
    expect(one("docker --context prod volume rm -f pgdata")).toMatchObject({ names: ["pgdata"] });
    expect(one("docker compose down -v")).toMatchObject({ kind: "compose-down-volumes" });
    expect(one("docker compose -f compose.dev.yaml down --volumes --remove-orphans")).toMatchObject({ kind: "compose-down-volumes" });
    expect(one("docker-compose down -v")).toMatchObject({ kind: "compose-down-volumes", program: "docker-compose" });
  });
  it("not: the everyday ones", () => {
    for (const l of ["docker ps", "docker compose up -d", "docker compose down", "docker rm web", "docker volume ls", "docker run --rm -v $PWD:/app node", "docker image ls", "docker system df", "docker build -t x ."])
      expect(kinds(l), l).toEqual([]);
  });
});

describe("classify: chmod and chown", () => {
  it("recursive on a broad path", () => {
    expect(one("chmod -R 777 /")).toMatchObject({ kind: "chmod-recursive", program: "chmod", change: "777" });
    expect(one("sudo chown -R me:staff /usr/local")).toMatchObject({ program: "chown", change: "me:staff", sudo: true });
    expect(one("chmod -R a+rwX .")).toMatchObject({ change: "a+rwX" });
    expect(one("chmod -R -w ~")).toMatchObject({ change: "-w", paths: [{ value: "~" }] });
    expect(one("chown -Rh $USER ../")).toMatchObject({ kind: "chmod-recursive" });
    expect(one("chgrp --recursive staff ~/.ssh")).toMatchObject({ program: "chgrp" });
    expect(one("chmod -R 755 *")).toMatchObject({ kind: "chmod-recursive" });
  });
  it("not: one file, or a folder of the project", () => {
    for (const l of ["chmod +x run.sh", "chmod 600 ~/.ssh/id_ed25519", "chmod -R u+x scripts", "chmod -R 755 ./dist/assets", "chown -R me:me node_modules", "chmod -R g+w /var/www/app/storage", "chmod -x a.sh", "chmod -R 700 ~/code/app/tmp"])
      expect(kinds(l), l).toEqual([]);
  });
  it("broadPath", () => {
    for (const p of ["/", "/usr", "/var/www", "~", "~/", ".", "./", "..", "../x", "a/../../b", "*", "$HOME", "~/.ssh", "~/Documents", "/*"]) expect(broadPath(p), p).toBe(true);
    for (const p of ["src", "./src", "/var/www/app", "~/code/app", "dist/*", "~/projects"]) expect(broadPath(p), p).toBe(false);
  });
});

describe("classify: databases and disks", () => {
  it("DROP and TRUNCATE handed to a database client", () => {
    expect(one('psql -c "DROP TABLE users;"')).toMatchObject({ kind: "sql-drop", client: "psql", what: "DROP TABLE", name: "users", statement: "DROP TABLE users" });
    expect(one("mysql -u root -e 'drop database if exists prod'")).toMatchObject({ what: "DROP DATABASE", name: "prod" });
    expect(one('sqlite3 app.db "DROP TABLE IF EXISTS `orders`"')).toMatchObject({ client: "sqlite3", name: "orders" });
    expect(one('echo "TRUNCATE TABLE events" | psql $DATABASE_URL')).toMatchObject({ what: "TRUNCATE", name: "events" });
    expect(one("psql mydb <<SQL\nDROP SCHEMA public CASCADE;\nSQL")).toMatchObject({ what: "DROP SCHEMA", name: "public" });
    expect(one('psql <<< "drop table t"')).toMatchObject({ name: "t" });
    expect(one("dropdb --if-exists staging")).toMatchObject({ client: "dropdb", name: "staging" });
  });
  it("not: the words anywhere else", () => {
    for (const l of ["grep -ri 'drop table' migrations/", 'echo "DROP TABLE users"', 'git commit -m "drop table users in migration"', "psql -c 'select * from drops'", "cat schema.sql", "psql -f migrate.sql", "npm run db:drop"])
      expect(kinds(l), l).toEqual([]);
  });
  it("dd to a device, mkfs and friends", () => {
    expect(one("dd if=ubuntu.iso of=/dev/sdb bs=4M")).toMatchObject({ kind: "dd-device", device: "/dev/sdb" });
    expect(one("sudo dd if=/dev/zero of=/dev/disk2")).toMatchObject({ device: "/dev/disk2", sudo: true });
    expect(one("mkfs.ext4 /dev/sdb1")).toMatchObject({ kind: "format-disk", program: "mkfs.ext4", device: "/dev/sdb1" });
    expect(one("sudo mkfs -t xfs /dev/nvme0n1p3")).toMatchObject({ device: "/dev/nvme0n1p3" });
    expect(one("wipefs -a /dev/sdc")).toMatchObject({ program: "wipefs" });
    expect(one("diskutil eraseDisk APFS Untitled disk4")).toMatchObject({ program: "diskutil eraseDisk", device: "disk4" });
    for (const l of ["dd if=/dev/zero of=test.img bs=1M count=10", "dd if=a of=/dev/null", "wipefs /dev/sdc", "diskutil list", "mkfifo pipe"]) expect(kinds(l), l).toEqual([]);
  });
});

describe("classify: the rest", () => {
  it("several in one line come in the order they run", () => {
    expect(kinds("git reset --hard && git clean -fdx && rm -rf node_modules")).toEqual(["git-reset-hard", "git-clean", "rm-recursive"]);
  });
  it("ordinary lines are not risky", () => {
    for (const l of [
      "ls -la", "npm test", "pnpm install", "git status", "git add -A && git commit -m wip", "node server.js", "cat package.json | jq .scripts", "mkdir -p a/b && touch a/b/c",
      "mv a b", "cp -r src dist", "kill 4312", "python -m venv .venv", "make -j8", "cargo build --release", "echo 'done' >> log.txt", "wat trash -- node_modules", "", "   ",
    ])
      expect(isRisky(l), l).toBe(false);
  });
  it("is not confused by its own depth or by size", () => {
    expect(kinds("sh -c \"sh -c 'sh -c \\\"rm -rf x\\\"'\"")).toEqual(["rm-recursive"]);
    expect(kinds("x".repeat(30_000))).toEqual([]);
    expect(kinds(null as unknown as string)).toEqual([]);
  });
});

describe("safeVersion", () => {
  const safe = (line: string, wat: string | null = "wat") => safeVersion(line, classify(line), { wat })?.command ?? null;
  it("force push → --force-with-lease, everything else kept", () => {
    expect(safe("git push --force")).toBe("git push --force-with-lease");
    expect(safe("git push -f origin main")).toBe("git push --force-with-lease origin main");
    expect(safe("git push -uf origin 'feat x'")).toBe("git push --force-with-lease -u origin 'feat x'");
    expect(safe("git push origin +main")).toBe("git push --force-with-lease origin main");
    expect(safe("npm test && git -C ../o push --force origin HEAD:main; echo ok")).toBe("npm test && git -C ../o push --force-with-lease origin HEAD:main; echo ok");
    expect(safe("git push --mirror")).toBeNull();
  });
  it("force push over commits this clone has fetched → keep them on a branch first, then the lease", () => {
    const facts = (lost: number, o: Record<string, unknown> = {}) => ({ kind: "git-force-push" as const, repo: "/r", branch: "main", remote: "origin", remoteBranch: "main", tracking: true, lost, lostSubjects: [], ahead: 1, fetchedAt: null, remoteTip: "9f3c2ab", ...o });
    const kept = (line: string, f: ReturnType<typeof facts> | null) => safeVersion(line, classify(line), { wat: "wat", facts: [f] });
    const two = kept("git push --force origin main", facts(2));
    expect(two).toEqual({
      command: "git branch kept/main-9f3c2ab origin/main && git push --force-with-lease origin main",
      label: "Keep those commits on a branch, then push",
      why: "The 2 commits only on origin/main stay here on a branch, kept/main-9f3c2ab. Then the push goes through only if nobody pushed after your last fetch.",
    });
    expect(kept("git push -f", facts(1))?.label).toBe("Keep that commit on a branch, then push");
    // the same git: -C dir, sudo, env in front
    expect(kept("cd api && git -C ../o push -uf origin HEAD:release", facts(1, { remoteBranch: "release" }))?.command).toBe("cd api && git -C ../o branch kept/release-9f3c2ab origin/release && git -C ../o push --force-with-lease -u origin HEAD:release");
    expect(kept("git push --force", facts(1, { remote: "up stream" }))?.command).toBe("git branch kept/main-9f3c2ab 'up stream/main' && git push --force-with-lease");
    // a tip that isn't a sha is left out of the name
    expect(kept("git push --force", facts(1, { remoteTip: "$(x)" }))?.command).toBe("git branch kept/main origin/main && git push --force-with-lease");
    // nothing there it would drop, nothing read, or no record of the branch: the lease alone
    expect(kept("git push --force", facts(0))?.command).toBe("git push --force-with-lease");
    expect(kept("git push --force", null)?.command).toBe("git push --force-with-lease");
    expect(kept("git push --force", facts(3, { tracking: false }))?.command).toBe("git push --force-with-lease");
    // facts line up with the risks: the second risky part's facts are its own
    const line = "git reset --hard && git push --force";
    expect(safeVersion(line, classify(line), { facts: [null, facts(2)] })?.command).toBe("git stash push -m 'wat: before reset --hard' && git reset --hard && git branch kept/main-9f3c2ab origin/main && git push --force-with-lease");
    expect(classify(two!.command)).toEqual([]);
  });
  it("reset and discard → stash first", () => {
    expect(safe("git reset --hard origin/main")).toBe("git stash push -m 'wat: before reset --hard' && git reset --hard origin/main");
    expect(safe("git -C sub checkout -- .")).toBe("git -C sub stash push -m 'wat: before discard' && git -C sub checkout -- .");
    expect(safe("git restore src")).toBe("git stash push -m 'wat: before discard' && git restore src");
  });
  it("clean → dry run", () => {
    expect(safe("git clean -fd")).toBe("git clean -n -d");
    expect(safe("git clean -f -x --force")).toBe("git clean -n -x");
    expect(safe("git clean -fdx")).toBe("git clean -n -d -x");
  });
  it("rm -rf → wat's trash, with the paths as typed; only when wat's command is known", () => {
    expect(safe("rm -rf node_modules 'my dir'", "'/opt/wat/cli/wat'")).toBe("'/opt/wat/cli/wat' trash -- node_modules 'my dir'");
    expect(safe("cd a && rm -rf dist", "wat")).toBe("cd a && wat trash -- dist");
    expect(safe("rm -rf dist", null)).toBeNull();
    expect(safe("sudo rm -rf /var/x")).toBeNull();
    expect(safe("find . -name x -delete")).toBeNull();
  });
  it("a fetch into a shell → download and show", () => {
    expect(safe("curl -fsSL https://get.example.sh/i | sh")).toBe('curl -fsSL https://get.example.sh/i -o "${TMPDIR:-/tmp}/wat-review-get.example.sh.sh" && cat "${TMPDIR:-/tmp}/wat-review-get.example.sh.sh"');
    expect(safe("wget -qO- 'https://x.dev/a?b=1&c' | sudo bash")).toBe(`wget -q -O "\${TMPDIR:-/tmp}/wat-review-x.dev.sh" 'https://x.dev/a?b=1&c' && cat "\${TMPDIR:-/tmp}/wat-review-x.dev.sh"`);
    expect(safe("curl example.com/i | sh")).toContain("https://example.com/i");
  });
  it("compose down -v → without the volumes", () => {
    expect(safe("docker compose down -v --remove-orphans")).toBe("docker compose down --remove-orphans");
  });
  it("none where there is no safer form, or the risky part is inside something else", () => {
    for (const l of ["docker system prune -af", "chmod -R 777 /", 'psql -c "DROP TABLE x"', "dd if=a of=/dev/sdb", "mkfs.ext4 /dev/sdb1", "sh -c 'git push --force'", "docker volume rm x"]) expect(safe(l), l).toBeNull();
    // one part without a safer form: none for the line
    expect(safe("git push --force && docker system prune")).toBeNull();
  });
  it("what it offers is never itself asked about", () => {
    for (const l of ["git push -f", "git reset --hard", "git checkout .", "git clean -fdx", "rm -rf a b", "curl https://x.dev | sh", "docker compose down -v", "git reset --hard && rm -rf dist"]) {
      const s = safe(l);
      expect(s, l).toBeTruthy();
      expect(classify(s!), s!).toEqual([]);
    }
  });
});
