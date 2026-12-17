/**
 * wat's notes ("how?"): every note is about a real tool, its undo line says what undo.ts really
 * does, and a button's command is taken apart only where it is exactly what the tool runs.
 */
import { describe, expect, it } from "vitest";
import { explain, matchNote, NOTES, noteForCall, notesFor, pairSegments, programOf, segmentsOf, undoText } from "../src/notes.ts";
import { isMutation, TOOL_NAMES } from "../src/specs.ts";
import { addCommand } from "../src/node/fixes.ts";

/**
 * Which notes' changes wat itself takes back with Ctrl+Z: the tool attaches an inverse that
 * undo.ts runs (trash, git-ref, git-branches, git-index, gitignore-line, package-remove, file-mode, file-text,
 * or another tool). The others attach "guidance" or "process", which undo only explains (a push, a
 * branch deleted on origin, a stopped process, a removed image) or passes over (Docker started, a
 * converted file beside the clip). Each is proven in undo.test.ts.
 */
const WAT_UNDOES = new Set([
  "git.pull-rebase", "git.reset-soft", "git.reset-mixed", "git.amend", "git.revert", "git.rm-cached", "git.ignore",
  "git.branch-d", "node.add", "files.chmod", "files.trash", "files.key-out", "files.autorun-off", "files.put-back",
]);
/** And of those undo only explains, the ones nothing can take back from here. */
const FOR_GOOD = new Set(["ports.kill", "git.push", "git.push-delete", "docker.image-rm"]);

describe("the notes", () => {
  it("are about tools that exist and change the machine, with unique ids and at most four parts", () => {
    expect(new Set(NOTES.map((n) => n.id)).size).toBe(NOTES.length);
    for (const n of NOTES) {
      expect(TOOL_NAMES as string[], n.id).toContain(n.tool);
      expect(isMutation(n.tool), n.id).toBe(true);
      expect(n.parts.length, n.id).toBeLessThanOrEqual(4);
      for (const p of n.parts) expect(p.says, `${n.id} ${p.text}`).not.toBe("");
    }
  });

  it("say Ctrl+Z exactly where wat takes the change back, and \"can't\" exactly where nothing can", () => {
    for (const n of NOTES) {
      expect(n.undo.includes("Ctrl+Z"), `${n.id}: ${n.undo}`).toBe(WAT_UNDOES.has(n.id));
      expect(/can't/.test(n.undo), `${n.id}: ${n.undo}`).toBe(FOR_GOOD.has(n.id));
    }
    expect([...WAT_UNDOES, ...FOR_GOOD].every((id) => NOTES.some((n) => n.id === id))).toBe(true);
  });

  it("print the shortcut the machine has", () => {
    const pull = NOTES.find((n) => n.id === "git.pull-rebase")!;
    expect(undoText(pull, true)).toBe("⌘Z puts the branch back");
    expect(undoText(pull, false)).toBe("Ctrl+Z puts the branch back");
  });

  it("match the command each tool really runs, and nothing near it", () => {
    const fits = (tool: string, cmd: string) => matchNote(tool, cmd)?.note.id ?? null;
    expect(fits("process_kill", "kill 48211")).toBe("ports.kill");
    expect(fits("process_kill", "kill <pid>")).toBe("ports.kill");
    expect(fits("process_kill", "kill -9 48211")).toBe(null);
    expect(fits("process_kill", "kill 48211; rm -rf ~")).toBe(null);
    expect(fits("git_pull_rebase", "git pull --rebase")).toBe("git.pull-rebase");
    expect(fits("git_pull_rebase", "git pull")).toBe(null);
    expect(fits("git_push", "git push")).toBe("git.push");
    expect(fits("git_push", "git push --force")).toBe(null);
    expect(fits("chmod_exec", "chmod u+x scripts/deploy.sh")).toBe("files.chmod");
    expect(fits("chmod_exec", "chmod 777 scripts/deploy.sh")).toBe(null);
    expect(fits("chmod_exec", "chmod +x scripts/deploy.sh")).toBe(null);
    expect(fits("docker_start", "open -a Docker")).toBe("docker.start-mac");
    expect(fits("docker_start", "systemctl --user start docker-desktop")).toBe("docker.start-linux");
    expect(fits("docker_start", "sudo systemctl start docker")).toBe(null);
    expect(fits("git_undo_commit", "git reset --soft HEAD~1")).toBe("git.reset-soft");
    expect(fits("git_undo_commit", "git reset HEAD~1")).toBe("git.reset-mixed");
    expect(fits("git_undo_commit", "git reset --hard HEAD~1")).toBe(null);
    expect(fits("git_undo_commit", 'git commit --amend -m "Fix typo"')).toBe("git.amend");
    expect(fits("git_revert", "git revert --no-edit 9f2c1ab")).toBe("git.revert");
    expect(fits("git_untrack", "git rm --cached .env")).toBe("git.rm-cached");
    expect(fits("git_untrack", "git rm .env")).toBe(null);
    expect(fits("gitignore_add", "echo .env >> .gitignore")).toBe("git.ignore");
    expect(fits("gitignore_add", "echo .env > .gitignore")).toBe(null);
    expect(fits("git_delete_branches", "git branch -d old-a old-b")).toBe("git.branch-d");
    expect(fits("git_delete_branches", "git branch -D old-a")).toBe(null);
    expect(fits("git_delete_branches", "git push origin --delete old-a")).toBe("git.push-delete");
    expect(fits("docker_remove", "docker image rm 3f1c2a")).toBe("docker.image-rm");
    expect(fits("media_convert", "ffmpeg -n -i demo.mov -filter_complex [0:v]fps=12,scale='min(480,iw)':-1:flags=lanczos,split[a][b] -loop 0 demo.gif")).toBe("ffmpeg.gif");
    // A tool wat has no note on, and a note's command run by another tool, are never explained.
    expect(fits("reveal_path", "open .")).toBe(null);
    expect(fits("git_push", "git pull --rebase")).toBe(null);
  });

  it("match package_add's own command, as fixes.ts writes it, for every manager", () => {
    for (const pm of ["npm", "pnpm", "yarn", "bun"] as const)
      for (const dev of [false, true])
        for (const names of [["dotenv"], ["dotenv", "@types/node"]]) {
          const cmd = addCommand(pm, names, dev);
          expect(matchNote("package_add", cmd)?.note.id, cmd).toBe("node.add");
        }
    expect(matchNote("package_add", "pnpm add --global dotenv")).toBe(null);
    expect(matchNote("package_add", "pnpm dlx dotenv")).toBe(null);
  });

  it("say which note a call's arguments need", () => {
    expect(noteForCall("git_undo_commit", { mode: "soft" })).toBe("git.reset-soft");
    expect(noteForCall("git_undo_commit", { mode: "mixed" })).toBe("git.reset-mixed");
    expect(noteForCall("git_undo_commit", { mode: "amend-message" })).toBe("git.amend");
    expect(noteForCall("git_delete_branches", { remote: true })).toBe("git.push-delete");
    expect(noteForCall("git_delete_branches", {})).toBe("git.branch-d");
    expect(noteForCall("process_kill", { pid: 1 })).toBe(null);
  });
});

/** Every tool note: its command as the tool runs it, and the parts drawn with the slots filled. */
const TOOL_CASES: Record<string, [tool: string, cmd: string, parts: string[]]> = {
  "ports.kill": ["process_kill", "kill 48211", ["kill", "48211"]],
  "git.pull-rebase": ["git_pull_rebase", "git pull --rebase", ["git", "pull", "--rebase"]],
  "git.push": ["git_push", "git push", ["git", "push"]],
  "git.reset-soft": ["git_undo_commit", "git reset --soft HEAD~1", ["git reset", "--soft", "HEAD~1"]],
  "git.reset-mixed": ["git_undo_commit", "git reset HEAD~1", ["git reset", "HEAD~1"]],
  "git.amend": ["git_undo_commit", 'git commit --amend -m "Fix typo"', ["git commit", "--amend", '-m "Fix typo"']],
  "git.revert": ["git_revert", "git revert --no-edit 9f2c1ab", ["git revert", "--no-edit", "9f2c1ab"]],
  "git.rm-cached": ["git_untrack", "git rm --cached .env", ["git rm", "--cached", ".env"]],
  "git.ignore": ["gitignore_add", "echo .env >> .gitignore", ["echo .env", ">>", ".gitignore"]],
  "git.branch-d": ["git_delete_branches", "git branch -d old-a old-b", ["git branch", "-d", "old-a old-b"]],
  "git.push-delete": ["git_delete_branches", "git push origin --delete old-a", ["git push", "origin", "--delete old-a"]],
  "node.add": ["package_add", "yarn add --dev dotenv", ["yarn", "add --dev", "dotenv"]],
  "docker.start-mac": ["docker_start", "open -a Docker", ["open", "-a", "Docker"]],
  "docker.start-linux": ["docker_start", "systemctl --user start docker.service", ["systemctl", "--user", "start docker.service"]],
  "docker.image-rm": ["docker_remove", "docker image rm 3f1c2a", ["docker image", "rm", "3f1c2a"]],
  "files.chmod": ["chmod_exec", "chmod u+x scripts/deploy.sh", ["chmod", "u+x", "scripts/deploy.sh"]],
  "files.trash": ["trash_paths", "", []],
  "git.save-work": ["work_save", "", []],
  "files.key-out": ["agent_key_remove", "", []],
  "files.autorun-off": ["autorun_off", "", []],
  "files.put-back": ["file_put_back", "", []],
  "ffmpeg.gif": ["media_convert", "ffmpeg -n -i demo.mov -filter_complex [0:v]fps=12,scale='min(480,iw)':-1:flags=lanczos,split[a][b] -loop 0 demo.gif", ["ffmpeg", "-i demo.mov", "fps=12,scale='min(480", "demo.gif"]],
};

describe("every tool note, with its slots", () => {
  it("has a case", () => expect(Object.keys(TOOL_CASES).sort()).toEqual(NOTES.map((n) => n.id).sort()));
  it.each(Object.entries(TOOL_CASES))("%s", (id, [tool, cmd, parts]) => {
    const x = explain(cmd, [tool]);
    expect(x.note?.id).toBe(id);
    expect(x.segments.flatMap((s) => s.parts.map((p) => p.text))).toEqual(parts);
  });
});

describe("explain: a button's command, taken apart", () => {
  it("one tool, one segment: the note's parts, slots filled from the command", () => {
    const x = explain("kill 48211", ["process_kill"]);
    expect(x.source).toBe("notes");
    expect(x.note?.id).toBe("ports.kill");
    expect(x.segments[0]!.parts.map((p) => p.text)).toEqual(["kill", "48211"]);
    const add = explain("npm install --save-dev dotenv", ["package_add"]);
    expect(add.segments[0]!.parts.map((p) => p.text)).toEqual(["npm", "install --save-dev", "dotenv"]);
  });

  it("a chain: each && part is its own tool's, the rerun is the person's own and never taken apart", () => {
    const x = explain("kill 48211 && npm run dev", ["process_kill", "command_rerun"]);
    expect(x.segments).toHaveLength(2);
    expect(x.segments[1]).toMatchObject({ yours: true, parts: [{ text: "npm run dev", says: "your command, typed back as you ran it" }] });
    // The person's own command may hold && of its own.
    const cd = explain("chmod u+x deploy.sh && cd api && ./deploy.sh", ["chmod_exec", "command_rerun"]);
    expect(cd.segments[1]!.parts[0]!.text).toBe("cd api && ./deploy.sh");
  });

  it("a setting in front of a rerun is labelled; PORT says what happens without it", () => {
    const x = explain("PORT=3001 npm run dev", ["command_rerun"]);
    expect(x.source).toBe("notes");
    expect(x.note).toBe(null);
    expect(x.segments[0]!.parts).toEqual([
      { text: "PORT=3001", role: "value", says: "a setting, for this one run only", without: "the app picks its usual port" },
      { text: "npm run dev", role: "program", says: "your command, typed back as you ran it" },
    ]);
    expect(explain("NODE_ENV=test npm test", ["command_rerun"]).segments[0]!.parts[0]!.without).toBeUndefined();
  });

  it("copies and opened URLs are read with the shell notes (shell.test.ts), never a tool's", () => {
    const x = explain("nvm install 22 && nvm use 22 && npm install", ["clipboard_copy"]);
    expect(x.source).toBe("notes");
    expect(x.segments.map((s) => s.note?.id)).toEqual(["shell.nvm-install", "shell.nvm-use", "shell.npm-install-all"]);
    expect(programOf("nvm install 22 && nvm use 22")).toBe("nvm");
    expect(programOf("PORT=3001 npm run dev")).toBe("npm");
    expect(programOf("sudo apt install ffmpeg")).toBe("apt");
    expect(explain("open http://localhost:3000", ["open_url"]).note?.id).toBe("shell.open-url");
    // Outside the notes, still the command whole and no guess.
    expect(explain("aws sts get-caller-identity", ["clipboard_copy"])).toMatchObject({ source: "none", ask: "aws", segments: [{ parts: [{ text: "aws sts get-caller-identity", unknown: true }] }] });
    // No tools known at all: nothing is explained.
    expect(explain("npm install", []).source).toBe("none");
  });

  it("a command that isn't what its tool runs is not explained", () => {
    expect(explain("chmod +x deploy.sh", ["chmod_exec"]).source).toBe("none");
    // Counts that don't pair up: nothing is guessed.
    expect(explain("git pull --rebase && git push", ["git_pull_rebase"]).source).toBe("none");
  });

  it("trash_paths runs no shell command: its facts, no drawing", () => {
    const x = explain("", ["trash_paths"]);
    expect(x).toMatchObject({ source: "notes", segments: [], note: { id: "files.trash" } });
  });

  it("three noted steps in one button stay three segments (shown one at a time)", () => {
    const x = explain("git reset --soft HEAD~1 && git rm --cached .env && echo .env >> .gitignore", ["git_undo_commit", "git_untrack", "gitignore_add"]);
    expect(x.segments.map((s) => s.note?.id)).toEqual(["git.reset-soft", "git.rm-cached", "git.ignore"]);
    expect(x.note?.id).toBe("git.reset-soft");
  });

  it("pairs segments with tools only when it can", () => {
    expect(segmentsOf(" a &&b&&  c ")).toEqual(["a", "b", "c"]);
    expect(pairSegments(["a"], [])).toBe(null);
    expect(pairSegments(["a", "b"], ["x"])).toBe(null);
    expect(pairSegments(["a", "b", "c"], ["x", "command_rerun"])).toEqual([{ tool: "x", text: "a" }, { tool: "command_rerun", text: "b && c" }]);
    expect(notesFor("git_undo_commit").map((n) => n.id)).toEqual(["git.reset-soft", "git.reset-mixed", "git.amend"]);
  });
});
