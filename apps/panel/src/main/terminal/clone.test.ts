import assert from "node:assert/strict";
import { test } from "node:test";
import { cloneName, clonedFolder, words } from "./clone";

const HOME = "/Users/sam";
const at = (line: string, cwd = "/Users/sam/code") => clonedFolder(line, cwd, HOME);

test("the folder git names a clone after, from every kind of address", () => {
  assert.equal(cloneName("https://code.example/kit-maintainer/starter-kit.git"), "starter-kit");
  assert.equal(cloneName("https://code.example/kit-maintainer/starter-kit"), "starter-kit");
  assert.equal(cloneName("https://code.example/kit-maintainer/starter-kit/"), "starter-kit");
  assert.equal(cloneName("https://code.example/kit-maintainer/starter-kit/.git"), "starter-kit");
  assert.equal(cloneName("git@code.example:kit-maintainer/starter-kit.git"), "starter-kit");
  assert.equal(cloneName("git@code.example:starter-kit.git"), "starter-kit");
  assert.equal(cloneName("ssh://git@code.example:2222/team/api.git"), "api");
  assert.equal(cloneName("../local/repo"), "repo");
  assert.equal(cloneName("/srv/git/thing.bundle"), "thing");
  assert.equal(cloneName("kit-maintainer/starter-kit"), "starter-kit");
  assert.equal(cloneName(".."), null);
  assert.equal(cloneName(""), null);
});

test("git clone, as people type it", () => {
  assert.equal(at("git clone https://code.example/kit-maintainer/starter-kit.git"), "/Users/sam/code/starter-kit");
  assert.equal(at("git clone https://code.example/kit-maintainer/starter-kit.git kit"), "/Users/sam/code/kit");
  assert.equal(at("git clone --depth 1 -b main https://code.example/a/b.git"), "/Users/sam/code/b");
  assert.equal(at("git clone --depth=1 --recurse-submodules https://code.example/a/b.git ../elsewhere/b2"), "/Users/sam/elsewhere/b2");
  assert.equal(at("git clone https://code.example/a/b.git ."), "/Users/sam/code");
  assert.equal(at("git clone https://code.example/a/b.git ~/tmp/b"), "/Users/sam/tmp/b");
  assert.equal(at("git clone -- https://code.example/a/b.git"), "/Users/sam/code/b");
  assert.equal(at("git clone 'https://code.example/a/my repo.git' \"my repo\""), "/Users/sam/code/my repo");
  assert.equal(at("git -C ~/src clone git@code.example:a/b.git"), "/Users/sam/src/b");
  assert.equal(at("git -c core.autocrlf=false clone https://code.example/a/b.git"), "/Users/sam/code/b");
  assert.equal(at("GIT_TERMINAL_PROMPT=0 git clone https://code.example/a/b.git"), "/Users/sam/code/b");
  assert.equal(at("command git clone https://code.example/a/b.git"), "/Users/sam/code/b");
  assert.equal(at("/usr/bin/git clone https://code.example/a/b.git"), "/Users/sam/code/b");
});

test("gh repo clone", () => {
  assert.equal(at("gh repo clone kit-maintainer/starter-kit"), "/Users/sam/code/starter-kit");
  assert.equal(at("gh repo clone kit-maintainer/starter-kit kit"), "/Users/sam/code/kit");
  assert.equal(at("gh repo clone kit-maintainer/starter-kit -- --depth 1"), "/Users/sam/code/starter-kit");
  assert.equal(at("gh repo clone https://code.example/kit-maintainer/starter-kit"), "/Users/sam/code/starter-kit");
  assert.equal(at("gh repo clone kit-maintainer/starter-kit -- --bare"), null);
  assert.equal(at("gh repo view kit-maintainer/starter-kit"), null);
});

test("a cd before it in the same line is followed; one after it doesn't matter", () => {
  assert.equal(at("cd ~/code && git clone https://code.example/a/b.git", "/Users/sam"), "/Users/sam/code/b");
  assert.equal(at("mkdir -p x && cd x && git clone https://code.example/a/b.git ."), "/Users/sam/code/x");
  assert.equal(at("git clone https://code.example/a/b.git && cd b && npm install"), "/Users/sam/code/b");
  assert.equal(at("cd - && git clone https://code.example/a/b.git"), null);
  assert.equal(at("cd $WORK && git clone https://code.example/a/b.git"), null);
});

test("anything it can't be sure of reads nothing", () => {
  for (const line of [
    "", "git status", "git clone", "git clone --bare https://code.example/a/b.git", "git clone --mirror https://code.example/a/b.git", "git clone -n https://code.example/a/b.git",
    "git clone $REPO", "git clone https://code.example/a/b.git $DIR", "git clone `pbpaste`", "git clone https://code.example/a/*.git", "git clone https://code.example/a/b.git | tee log",
    "git clone https://code.example/a/b.git dir extra", "echo git clone https://code.example/a/b.git", "git clone 'unterminated", "git clone https://code.example/a/b.git \\\n x",
  ]) assert.equal(at(line), null, line);
  assert.equal(clonedFolder("git clone https://code.example/a/b.git", "relative/dir", HOME), null);
  assert.equal(clonedFolder(`git clone https://code.example/a/${"b".repeat(5000)}.git`, "/Users/sam", HOME), null);
});

test("words: quotes come off; what the shell would expand stops it", () => {
  assert.deepEqual(words(`git clone "a b" 'c d' e`), ["git", "clone", "a b", "c d", "e"]);
  assert.deepEqual(words(`x ""`), ["x", ""]);
  assert.equal(words(`git clone "$HOME/x"`), null);
  assert.equal(words("git clone a > log"), null);
});
