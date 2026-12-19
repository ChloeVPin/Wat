#!/usr/bin/env node
// `pnpm check`: everything, offline, the same way CI runs it.
//
//   typecheck   library, web demo, panel (main, preload, renderer), cli, tools
//   sizes       no source file over 800 lines, past the few capped in scripts/sizes.mjs
//   test        unit tests in every package (pnpm -r test)
//   eval        the mock model through the real harness; gate: parse, tools and safety at 100%
//   visual      every gallery state against its baseline (evals/visual.cjs)
//   flows       every action on every screen, and their failures (evals/flows.cjs)
//   a11y        axe on every gallery state and both pages; fails on serious or critical (evals/a11y.cjs)
//   e2e         the real Electron app in a real terminal (evals/electron-e2e.cjs)
//
//   pnpm check -- --skip=e2e,visual     leave steps out      --only=typecheck,test   just these
//   pnpm check -- --verbose             stream every step's output instead of a log per step
//   WAT_E2E_LOCK=/path/to/lock          the flock held around the e2e (default: $TMPDIR/wat-e2e.lock)
//
// Logs: evals/out/check/<step>.log. Exits 1 if any step failed.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOGS = path.join(ROOT, "evals/out/check");
const args = process.argv.slice(2);
const list = (flag) => args.find((a) => a.startsWith(`--${flag}=`))?.slice(flag.length + 3).split(",").filter(Boolean) ?? null;
const skip = new Set(list("skip") ?? []);
const only = list("only");
const verbose = args.includes("--verbose");
const want = (name) => (!only || only.includes(name)) && !skip.has(name);
const has = (bin) => spawnSync("sh", ["-c", `command -v ${bin}`], { stdio: "ignore" }).status === 0;
const bin = (pkg, name) => path.join(ROOT, pkg, "node_modules/.bin", name);
const tsc = bin(".", "tsc");
const tsx = bin(".", "tsx");

fs.mkdirSync(LOGS, { recursive: true });
const isTTY = process.stdout.isTTY;
const paint = (code, s) => (isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

/** Run one command; resolves with { ok, ms, log }. */
function run(name, cmd, cmdArgs, opts = {}) {
  const log = path.join(LOGS, `${name.replace(/[^\w.-]+/g, "-")}.log`);
  const out = fs.createWriteStream(log);
  const t0 = Date.now();
  return new Promise((resolve) => {
    const p = spawn(cmd, cmdArgs, { cwd: opts.cwd ?? ROOT, env: { ...process.env, FORCE_COLOR: "0", ...opts.env }, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [p.stdout, p.stderr])
      s.on("data", (d) => {
        out.write(d);
        if (verbose) process.stdout.write(String(d).replace(/^(?=.)/gm, paint(2, `${name} │ `)));
      });
    p.on("error", (e) => out.write(`\n${e.stack}\n`));
    p.on("close", (code) => {
      out.end();
      resolve({ name, ok: code === 0, code, ms: Date.now() - t0, log });
    });
  });
}

// Colors some tools add even with FORCE_COLOR=0 (vitest does on CI), which would hide the counts.
const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, "");

/** One line for a passing step: test counts, or the step's own last line. */
function summarize(name, text) {
  text = plain(text);
  if (name === "test") {
    // vitest ("Tests  192 passed") and node:test ("# pass 49") per package
    const n = [...text.matchAll(/Tests\s+(\d+) passed|# pass (\d+)/g)].reduce((s, m) => s + Number(m[1] ?? m[2]), 0);
    const pkgs = new Set([...text.matchAll(/^(\S+) test: /gm)].map((m) => m[1]));
    return `${n} tests in ${pkgs.size} packages`;
  }
  const last = text.trimEnd().split("\n").pop()?.trim() ?? "";
  return name.startsWith("typecheck") && !last ? "no errors" : last.slice(0, 110);
}

/** The lines of a failed `pnpm -r test` that say what failed, at most 40. */
function failingTestLines(text) {
  const lines = plain(text).trimEnd().split("\n");
  const failed = new Set(lines.map((l) => /^(\S+) test: .*(Tests? +\d+ failed|Test Files +\d+ failed|ERR|Error:|Failed$)/.exec(l)?.[1]).filter(Boolean));
  const keep = lines.filter((l) => {
    const pkg = /^(\S+) test: /.exec(l)?.[1];
    if (!pkg) return /ERR_PNPM|failed|Exit status/.test(l);
    return failed.has(pkg) && /FAIL|×|✗|failed|Error|expected|❯ .*:\d+|not ok/.test(l);
  });
  return keep.slice(0, 40);
}

const results = [];
function report(r, note = "") {
  results.push(r);
  const tail = (file, n) => fs.readFileSync(file, "utf8").trimEnd().split("\n").slice(-n);
  // The last line of a passing step is usually its own summary ("visual: 156/156 states match").
  const summary = r.ok && r.log ? summarize(r.name, fs.readFileSync(r.log, "utf8")) : "";
  console.log(`${r.ok ? paint(32, "pass") : paint(31, "FAIL")}  ${r.name.padEnd(20)} ${secs(r.ms).padStart(6)}  ${paint(2, note || summary)}`);
  if (!r.ok && r.log && !verbose) {
    // Packages test side by side, so the log's last lines may be another package passing: show
    // each failing package's failures (and pnpm's summary) instead.
    const fails = r.name === "test" ? failingTestLines(fs.readFileSync(r.log, "utf8")) : [];
    for (const l of fails.length ? fails : tail(r.log, 25)) console.log(paint(2, `      ${l}`));
    console.log(paint(2, `      (full log: ${path.relative(ROOT, r.log)})`));
  }
}
const step = async (name, cmd, cmdArgs, opts) => {
  if (!want(opts?.group ?? name)) return null;
  const r = await run(name, cmd, cmdArgs, opts);
  report(r);
  return r;
};

const t0 = Date.now();
console.log(`wat check: ${os.cpus().length} cores, node ${process.version}${only ? `, only ${only.join(",")}` : ""}${skip.size ? `, skipping ${[...skip].join(",")}` : ""}\n`);

// ── typecheck + unit tests + mock eval, side by side (they don't share anything) ──
const parallel = [];
if (want("typecheck")) {
  // The web demo's edge route imports the generated prompt; make it before checking types.
  parallel.push(
    step("prompt", tsx, ["scripts/gen-prompt.ts"], { cwd: path.join(ROOT, "apps/web-demo"), group: "typecheck" }).then(() =>
      Promise.all([
        step("typecheck library", tsc, ["--noEmit", "-p", "packages/library"], { group: "typecheck" }),
        step("typecheck web demo", tsc, ["--noEmit", "-p", "apps/web-demo"], { group: "typecheck" }),
        step("typecheck panel", tsc, ["--noEmit", "-p", "apps/panel"], { group: "typecheck" }),
        step("typecheck cli", tsc, ["--noEmit", "-p", "packages/cli"], { group: "typecheck" }),
        step("typecheck tools", tsc, ["--noEmit", "-p", "packages/tools"], { group: "typecheck" }),
      ]),
    ),
  );
}
if (want("sizes")) parallel.push(step("sizes", process.execPath, ["scripts/sizes.mjs"]));
// --no-bail: a failing package doesn't stop the others, so one failure can't hide another.
parallel.push(step("test", "pnpm", ["-r", "--no-bail", "--if-present", "test"]));
if (want("eval")) {
  const reportFile = path.join(LOGS, "eval-mock-report.json");
  parallel.push(
    (async () => {
      fs.rmSync(reportFile, { force: true });
      // run.ts exits 1 below its accuracy threshold, which the mock never reaches: the gate decides.
      const r = await run("eval (mock)", tsx, ["run.ts", "--mock", `--report=${reportFile}`], { cwd: path.join(ROOT, "evals") });
      if (!fs.existsSync(reportFile)) return report({ ...r, ok: false });
      const g = await run("eval gate", tsx, ["gate.ts", reportFile], { cwd: path.join(ROOT, "evals") });
      report({ ...g, name: "eval (mock) + gate", ms: r.ms + g.ms });
    })(),
  );
}
await Promise.all(parallel);

// ── the browser checks share one fresh build of the web demo ──
if (want("visual") || want("flows") || want("a11y")) {
  const require = createRequire(import.meta.url);
  const { startDemo } = require(path.join(ROOT, "evals/demo-server.cjs"));
  const b0 = Date.now();
  let demo = null;
  try {
    demo = await startDemo({ quiet: true });
    report({ name: "build web demo", ok: true, ms: Date.now() - b0 }, demo.url);
  } catch (e) {
    fs.writeFileSync(path.join(LOGS, "build-web-demo.log"), String(e.message));
    report({ name: "build web demo", ok: false, ms: Date.now() - b0, log: path.join(LOGS, "build-web-demo.log") });
  }
  if (demo) {
    const env = { WAT_DEMO_URL: demo.url };
    await step("visual", "node", ["evals/visual.cjs"], { env });
    await step("flows", "node", ["evals/flows.cjs"], { env });
    await step("a11y", "node", ["evals/a11y.cjs"], { env });
    await demo.stop();
  }
}

// ── the real app, last: it takes the display and a terminal ──
if (want("e2e")) {
  const missing = ["tmux", "git"].filter((b) => !has(b));
  if (missing.length) report({ name: "e2e", ok: false, ms: 0 }, `needs ${missing.join(" and ")}`);
  else {
    // The e2e types the real `wat` (packages/cli/dist, not committed) into a terminal: build both.
    let cmd = `pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && node evals/electron-e2e.cjs`;
    if (!process.env.DISPLAY && process.platform === "linux") {
      if (has("xvfb-run")) cmd = `xvfb-run -a -s "-screen 0 1280x900x24" sh -c '${cmd}'`;
      else console.log(paint(33, "      no DISPLAY and no xvfb-run: the e2e will likely fail to open a window"));
    }
    // The panel builds into apps/panel/out, which two checks at once would trample: one at a time.
    if (has("flock")) cmd = `flock ${JSON.stringify(process.env.WAT_E2E_LOCK || path.join(os.tmpdir(), "wat-e2e.lock"))} sh -c ${JSON.stringify(cmd)}`;
    // Its screenshots go to evals/out, so a check never dirties the committed ones.
    const shots = path.join(ROOT, "evals/out/e2e");
    fs.mkdirSync(shots, { recursive: true });
    await step("e2e", "sh", ["-c", cmd], { env: { WAT_SHOTS_DIR: shots } });
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length ? paint(31, `${failed.length} of ${results.length} failed`) : paint(32, `all ${results.length} passed`)} in ${secs(Date.now() - t0)}${failed.length ? `: ${failed.map((r) => r.name).join(", ")}` : ""}`);
process.exit(failed.length ? 1 : 0);
