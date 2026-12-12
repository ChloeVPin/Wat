import assert from "node:assert/strict";
import { test } from "node:test";
import { programOf, simpleCommands, worthCatching } from "./catch";

const ended = (command: string, exitCode: number | null, altScreen = false) => ({ command, exitCode, altScreen });

test("a command that failed is caught", () => {
  for (const [cmd, code] of [["npm run dev", 1], ["node serve.js", 1], ["git push", 1], ["cargo build", 101], ["make", 2], ["gti status", 127], ["./deploy.sh", 126], ["python app.py", 1], ["docker compose up", 125], ["ls /nope", 2], ["curl https://example.invalid", 6], ["tsc -p .", 2], ["java -jar app.jar", 137]] as const)
    assert.equal(worthCatching(ended(cmd, code)), true, cmd);
});

test("a command that worked, is still running, or never said how it ended is not", () => {
  assert.equal(worthCatching(ended("npm test", 0)), false);
  assert.equal(worthCatching(ended("npm test", null)), false);
  assert.equal(worthCatching(ended("", 1)), false);
  assert.equal(worthCatching(ended("   ", 1)), false);
  assert.equal(worthCatching(ended("npm test", 1.5)), false);
});

test("Ctrl+C, a closed pipe and other signals the person sent are theirs", () => {
  for (const code of [130, 141, 129, 131, 143, 148, 146]) assert.equal(worthCatching(ended("npm run dev", code)), false, String(code));
  assert.equal(worthCatching(ended("yes | head -1", 141)), false);
});

test("commands that only answer with their status get no duck", () => {
  for (const cmd of ["false", "test -f nope", "[ -d nope ]", "[[ -n $X ]]", "exit 3", "! true", "command false", "/bin/false", "/usr/bin/test -e x"]) assert.equal(worthCatching(ended(cmd, 1)), false, cmd);
  assert.equal(worthCatching(ended("false", 1)), false);
  assert.equal(worthCatching(ended("exit 3", 3)), false);
});

test("exit 1 from grep, diff and their kind is an answer; any other exit from them is a failure", () => {
  for (const cmd of ["grep TODO src/a.ts", "rg -n needle", "diff a.txt b.txt", "cmp a b", "pgrep node", "which nope", "git diff --quiet", "git diff --exit-code HEAD~1", "git grep needle", "kill -0 4242", "sudo grep root /etc/shadow", "LC_ALL=C grep x y", "/usr/bin/grep x y", "command -v nope", "type nope", "pkill -f vite"])
    assert.equal(worthCatching(ended(cmd, 1)), false, cmd);
  assert.equal(worthCatching(ended("grep TODO src/nope.ts", 2)), true);
  assert.equal(worthCatching(ended("diff a.txt nope.txt", 2)), true);
  assert.equal(worthCatching(ended("rg --bad-flag", 2)), true);
  assert.equal(worthCatching(ended("git diff", 1)), true);
  assert.equal(worthCatching(ended("git diff", 129)), false);
  assert.equal(worthCatching(ended("kill 4242", 1)), true);
});

test("a pipeline or a list is judged by its last command", () => {
  assert.equal(worthCatching(ended("ps aux | grep vite", 1)), false);
  assert.equal(worthCatching(ended("cat log.txt | grep -c error", 1)), false);
  assert.equal(worthCatching(ended("npm run build 2>&1 | tee build.log", 1)), true);
  assert.equal(worthCatching(ended("cd app && npm test", 1)), true);
  assert.equal(worthCatching(ended("make; false", 1)), false);
  assert.equal(worthCatching(ended("npm test || false", 1)), false);
  assert.equal(worthCatching(ended("echo 'a | grep b' && npm test", 1)), true);
});

test("full-screen programs and remote sessions are not caught, by their screen or by their name", () => {
  assert.equal(worthCatching(ended("my-tui --dashboard", 1, true)), false);
  for (const cmd of ["ssh prod", "vim notes.md", "less big.log", "man nope", "htop", "tmux attach", "watch -n1 date", "sudo vim /etc/hosts"]) assert.equal(worthCatching(ended(cmd, 1)), false, cmd);
  assert.equal(worthCatching(ended("ssh prod", 255)), false);
});

test("wat's own line is never caught", () => {
  assert.equal(worthCatching(ended("wat", 1)), false);
  assert.equal(worthCatching(ended("wat why is my disk full", 1)), false);
  assert.equal(worthCatching(ended("npm test 2>&1 | wat", 1)), false);
});

test("simple commands: split on pipes and lists, not inside quotes or redirections", () => {
  assert.deepEqual(simpleCommands("a | b && c; d || e & f"), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual(simpleCommands(`echo "a | b; c" && grep 'x && y' f`), [`echo "a | b; c"`, "grep 'x && y' f"]);
  assert.deepEqual(simpleCommands("npm test 2>&1 | tee log"), ["npm test 2>&1", "tee log"]);
  assert.deepEqual(simpleCommands("make &> out.log"), ["make &> out.log"]);
  assert.deepEqual(simpleCommands("a |& b"), ["a", "b"]);
  assert.deepEqual(simpleCommands("echo a\\;b"), ["echo a\\;b"]);
  assert.deepEqual(simpleCommands(""), []);
});

test("the program of a command: past assignments and prefixes, without its folder", () => {
  assert.equal(programOf("PORT=3000 NODE_ENV=dev node serve.js").name, "node");
  assert.equal(programOf("sudo -u www /usr/bin/grep x y").name, "grep");
  assert.equal(programOf("time make -j4").name, "make");
  assert.equal(programOf("env -i FOO=1 ./run.sh").name, "run.sh");
  assert.deepEqual(programOf("git diff --quiet").args, ["diff", "--quiet"]);
  assert.equal(programOf("").name, "");
});
