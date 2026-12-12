import assert from "node:assert/strict";
import { test } from "node:test";
import { errorSpan, findLinks, pathCandidates } from "./links";

const kinds = (line: string, exists?: (p: string) => boolean) => findLinks(line, exists).map((l) => `${l.kind}:${l.text}`);
const ports = (line: string) => findLinks(line).flatMap((l) => (l.kind === "port" ? [l.port] : []));
const pids = (line: string) => findLinks(line).flatMap((l) => (l.kind === "pid" ? [l.pid] : []));
const paths = (line: string, exists?: (p: string) => boolean) => findLinks(line, exists).flatMap((l) => (l.kind === "path" ? [[l.path, l.line, l.col]] : []));

test("ports on this machine: with a host, on their own, and by the word", () => {
  assert.deepEqual(kinds("ready on localhost:5173"), ["port:localhost:5173"]);
  assert.deepEqual(kinds("listening on 127.0.0.1:8080"), ["port:127.0.0.1:8080"]);
  assert.deepEqual(kinds("bound to 0.0.0.0:3000 and [::1]:3001"), ["port:0.0.0.0:3000", "port:[::1]:3001"]);
  assert.deepEqual(kinds("tcp  LISTEN  *:9229"), ["port:*:9229"]);
  assert.deepEqual(kinds("server started :3000"), ["port::3000"]);
  assert.deepEqual(kinds("Error: listen EADDRINUSE: address already in use :::3000"), ["port::::3000"]);
  assert.deepEqual(kinds("Port 5173 is in use, trying another one..."), ["port:5173"]);
  assert.deepEqual(kinds("  port: 38943,"), ["port:38943"]);
  assert.deepEqual(kinds("PORT=4000 npm start"), ["port:4000"]);
  assert.deepEqual(kinds("vite --port 5174"), ["port:5174"]);
  assert.deepEqual(ports("address already in use 127.0.0.1:38943"), [38943]);
  assert.deepEqual(ports("(:8080)"), [8080]);
  assert.deepEqual(ports("0.0.0.0:8080->80/tcp"), [8080]);
});

test("a link says where it is in the line", () => {
  const [l] = findLinks("ready on localhost:5173 now");
  assert.deepEqual([l!.start, l!.end, l!.text], [9, 23, "localhost:5173"]);
  const [p] = findLinks("Port 3000 is taken");
  assert.deepEqual([p!.start, p!.end], [5, 9]);
});

test("not ports: clock times, versions, ratios, IPv6, hashes, other hosts, line numbers", () => {
  for (const line of [
    "12:30:45 build started",
    "[12:30:45] compiling",
    "at 10:30 tomorrow",
    "2026-12-12T21:14:07.123Z info",
    "node v22.3.0 npm 10.8.1",
    "version 1.2.3",
    "upgraded 1.2.3 -> 1.2.4",
    "scale 1:1000",
    "aspect 16:9",
    "fe80::1ff:fe23:4567:890a",
    "2001:db8::8a2e:370:7334",
    "inet6 ::1/128 scope host",
    "commit 3f2a1b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a",
    "sha256:1234567890abcdef",
    "db:5432 is the service name",
    "example.com:8443",
    "192.168.1.20:3000",
    "ratio :1",
    "exit code :0",
    ":99999",
    ":70000 is no port",
    ":0080",
    "took 3000ms",
    "3000 files",
    "error TS2322: Type 'x'",
    "emoji :100: here",
    ":3000:1",
    "support 99% on port 100 %",
    "transport 3000",
    "report: 3000 lines",
  ])
    assert.deepEqual(ports(line), [], line);
});

test("a port inside a web address is left to the address", () => {
  assert.deepEqual(kinds("  ➜  Local:   http://localhost:5173/"), []);
  assert.deepEqual(kinds("open https://127.0.0.1:8443/admin?x=1 or localhost:9000"), ["port:localhost:9000"]);
  assert.deepEqual(kinds("ws://0.0.0.0:3000"), []);
});

test("process ids, where the words say that is what they are", () => {
  assert.deepEqual(pids("server running, pid 12345"), [12345]);
  assert.deepEqual(pids("PID 4242 holds the lock"), [4242]);
  assert.deepEqual(pids("Pid: 777"), [777]);
  assert.deepEqual(pids("started (pid=31337)"), [31337]);
  assert.deepEqual(pids("kill 12345"), [12345]);
  assert.deepEqual(pids("try: kill -9 12345"), [12345]);
  assert.deepEqual(pids("kill -TERM 999 "), [999]);
  assert.deepEqual(pids("[1] 48213"), [48213]);
  assert.deepEqual(pids("[2]+ 48213"), [48213]);
  const [l] = findLinks("pid 12345 exited");
  assert.deepEqual([l!.start, l!.end, l!.text], [4, 9, "12345"]);
});

test("not process ids: bare numbers, small ones, words that only contain pid or kill", () => {
  for (const line of ["12345", "exit 1", "rapid 12345", "stupid 4242", "skill 12345", "killed 12345 rows", "pid 1", "pid 7", "kill -9", "kill %1", "pid 12.5", "pid 0123", "pid 123456789", "[1] done 12345", "pkill 12345", "line 12345", "kill-switch 12345"])
    assert.deepEqual(pids(line), [], line);
});

test("files with a line: relative, absolute, with a column, in a stack trace, the compiler's and Python's ways", () => {
  assert.deepEqual(paths("src/app.ts:12:5 - error TS2322"), [["src/app.ts", 12, 5]]);
  assert.deepEqual(paths("./serve.js:3"), [["./serve.js", 3, null]]);
  assert.deepEqual(paths("    at main (/home/sam/code/site/serve.js:10:21)"), [["/home/sam/code/site/serve.js", 10, 21]]);
  assert.deepEqual(paths("src/app.ts(12,5): error TS2322: nope"), [["src/app.ts", 12, 5]]);
  assert.deepEqual(paths('  File "tools/run.py", line 7, in <module>'), [["tools/run.py", 7, null]]);
  assert.deepEqual(paths("~/notes/todo.md:4"), [["~/notes/todo.md", 4, null]]);
  assert.deepEqual(paths("Makefile:12: *** missing separator"), []);
  assert.deepEqual(paths("src/Makefile:12: *** missing separator"), [["src/Makefile", 12, null]]);
  assert.deepEqual(paths("warning: unused variable --> src/main.rs:4:9"), [["src/main.rs", 4, 9]]);
  assert.deepEqual(paths("main.c:12:5: error: expected ';'"), [["main.c", 12, 5]]);
  assert.deepEqual(paths("src/a.ts:12:  const x = 1"), [["src/a.ts", 12, null]]);
  assert.deepEqual(paths("a.ts:1 and b/c.tsx:22:3"), [["a.ts", 1, null], ["b/c.tsx", 22, 3]]);
  const [l] = findLinks("see src/app.ts:12:5 now");
  assert.deepEqual([l!.start, l!.end, l!.text], [4, 19, "src/app.ts:12:5"]);
});

test("a file is a link only if it is there", () => {
  const there = new Set(["src/app.ts", "serve.js"]);
  const exists = (p: string) => there.has(p);
  assert.deepEqual(paths("src/app.ts:12:5 and src/gone.ts:3", exists), [["src/app.ts", 12, 5]]);
  assert.deepEqual(kinds("serve.js:3000", exists), ["path:serve.js:3000"]);
  // (what looked like a file and isn't one may still be something else)
  assert.deepEqual(kinds("localhost:5173", exists), ["port:localhost:5173"]);
  assert.deepEqual(pathCandidates("src/app.ts:12:5 src/gone.ts:3 src/app.ts:14"), ["src/app.ts", "src/gone.ts"]);
});

test("not files: times, versions, addresses, node's own modules, hashes, plain words", () => {
  for (const line of [
    "12:30:45",
    "1.2.3:4",
    "v1.2.3:latest",
    "node:net:1941:16",
    "    at node:internal/main/run_main_module:36:49",
    "at listenInCluster (node:net:1998:12)",
    "localhost:5173",
    "127.0.0.1:8080",
    "user@host:22",
    "3f2a1b9:12",
    "error:12",
    "TS2322:12",
    "ratio 16:9",
    "nginx:1.25",
    "postgres:16 is the image",
    "::1:3000",
    "C:12",
    "foo/:12",
    "https://example.com/a.js:12:3",
  ])
    assert.deepEqual(paths(line, (p) => !/^(?:localhost|127\.0\.0\.1|nginx|postgres|error|TS2322|3f2a1b9|C)$/.test(p) && false), [], line);
  // before anyone asks the disk, these are not even candidates
  for (const line of ["12:30:45", "1.2.3:4", "node:net:1941:16", "ratio 16:9", "C:12", "https://example.com/a.js:12:3", "error:12", "::1:3000"]) assert.deepEqual(pathCandidates(line), [], line);
});

test("links never overlap, and come left to right", () => {
  const found = findLinks("pid 4242 on localhost:3000 see src/a.ts:9 or kill 4242");
  assert.deepEqual(found.map((l) => l.kind), ["pid", "port", "path", "pid"]);
  for (let i = 1; i < found.length; i++) assert.ok(found[i]!.start >= found[i - 1]!.end);
});

test("an empty line, or an absurdly long one, has no links", () => {
  assert.deepEqual(findLinks(""), []);
  assert.deepEqual(findLinks("localhost:3000 ".repeat(400)), []);
});

test("the error line of a failed command: found where it stands, whole or cut short", () => {
  assert.deepEqual(errorSpan("Error: listen EADDRINUSE: address already in use :::3000", "Error: listen EADDRINUSE: address already in use :::3000"), { start: 0, end: 56 });
  assert.deepEqual(errorSpan("    npm ERR! missing script: dev   ", "npm ERR! missing script: dev"), { start: 4, end: 32 });
  assert.deepEqual(errorSpan("fatal: " + "x".repeat(300), "fatal: " + "x".repeat(152) + "…"), { start: 0, end: 307 });
  assert.equal(errorSpan("something else entirely", "Error: nope"), null);
  assert.equal(errorSpan("anything", ""), null);
  assert.equal(errorSpan("} ok", "}"), null);
});
