import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { shellWord, typedPaths } from "./drop";

const has = (sh: string) => spawnSync(sh, ["-c", "true"]).status === 0;
/** What the shell makes of `word`: printf it back as one argument. */
const readBack = (sh: string, word: string) => {
  const r = spawnSync(sh, ["-c", `printf '%s|' ${word}`], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: "/nowhere" } });
  return r.stdout;
};

const NAMES = [
  "/Users/sam/Desktop/shot.png",
  "/Users/sam/Desktop/Screenshot 2026-12-18 at 9.30.15 AM.png",
  "/tmp/it's here",
  '/tmp/a "quoted" name',
  "/tmp/$HOME and `date` and $(whoami)",
  "/tmp/glob*?[ab]{c,d}",
  "/tmp/semi;colon&and|pipe<in>out",
  "/tmp/#hash !bang ~tilde ^caret",
  "/tmp/back\\slash",
  "/tmp/(parens)",
  "/tmp/tab\there",
  "/tmp/new\nline",
  "/tmp/ünïcödé 名前.txt",
];

test("a plain path is typed as it is", () => {
  assert.equal(shellWord("/home/sam/code/site/notes.md"), "/home/sam/code/site/notes.md");
  assert.equal(shellWord("/a/b-c_d.e,f+g@h%i=j:k"), "/a/b-c_d.e,f+g@h%i=j:k");
});

test("spaces and the shell's own characters get a backslash, the way Terminal and Ghostty type them", () => {
  assert.equal(shellWord("/Users/sam/My File.png"), "/Users/sam/My\\ File.png");
  assert.equal(shellWord("/tmp/it's"), "/tmp/it\\'s");
  assert.equal(shellWord("/tmp/$x"), "/tmp/\\$x");
});

for (const sh of ["bash", "zsh", "fish"]) {
  test(`${sh} reads each path back exactly, as one word, and runs nothing in it`, { skip: !has(sh) && `${sh} is not installed` }, () => {
    for (const name of NAMES) {
      if (sh === "fish" && /[\x00-\x1f]/.test(name)) continue; // fish has no $'…'; such names are typed for bash and zsh
      assert.equal(readBack(sh, shellWord(name)), `${name}|`, `${sh}: ${JSON.stringify(name)} typed as ${shellWord(name)}`);
    }
  });
}

test("nothing typed holds a newline or another control character, so nothing runs until Enter", () => {
  for (const name of NAMES) assert.ok(!/[\x00-\x1f\x7f]/.test(shellWord(name)), JSON.stringify(shellWord(name)));
  assert.ok(!/[\x00-\x1f\x7f]/.test(typedPaths(NAMES)));
});

test("several files are typed in a row, a space after each; empty paths (not a real file) are left out", () => {
  assert.equal(typedPaths(["/a/one.png", "", "/b/two words.txt"]), "/a/one.png /b/two\\ words.txt ");
  assert.equal(typedPaths([]), "");
  assert.equal(typedPaths([""]), "");
});
