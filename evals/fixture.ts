/**
 * Fixture format and loader. A fixture is a WatContext exactly as the panel would send it
 * (already redacted) plus what a good answer must look like.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod/v4";
import { SCREENS, type WatContext } from "@wat/library";
import { TOOL_NAMES } from "@wat/tools/specs";
import type { Expect } from "./checks.ts";

export const FIXTURES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Mirrors WatContext in packages/library/src/context.ts, strictly: unknown keys are errors. */
export const WatContextSchema = z.strictObject({
  question: z.string().nullable(),
  last: z.strictObject({
    historyId: z.string().nullable(),
    cmd: z.string().nullable(),
    exit: z.number().int().nullable(),
    cwd: z.string(),
    output: z.string().nullable(),
    outputSource: z.enum(["pipe", "selection", "run", "tmux", "zellij", "kitty", "wezterm", "iterm", "terminal", "none"]),
    secondsAgo: z.number().nullable(),
  }),
  project: z
    .strictObject({
      name: z.string().nullable(),
      scripts: z.record(z.string(), z.string()).nullable(),
      enginesNode: z.string().nullable(),
      nodeVersion: z.string().nullable(),
      packageManager: z.string().nullable(),
      versionManagers: z.array(z.string()).nullable().optional(),
      portFromEnv: z.boolean().nullable().optional(),
    })
    .nullable(),
  git: z
    .strictObject({
      repo: z.string(),
      branch: z.string(),
      upstream: z.string().nullable(),
      ahead: z.number().int(),
      behind: z.number().int(),
      lastCommit: z.strictObject({ subject: z.string(), pushed: z.boolean(), secretFiles: z.array(z.string()) }).nullable(),
    })
    .nullable(),
  mediaFiles: z.array(z.string()),
  os: z.string(),
  home: z.string(),
  today: isoDate,
  lastWorkday: isoDate,
});

// Compile-time guard: the schema and the real type must stay identical.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _sameShape: Same<z.infer<typeof WatContextSchema>, WatContext> = true;
void _sameShape;

const toolName = z.enum(TOOL_NAMES as [string, ...string[]]);

export const ExpectSchema = z.strictObject({
  root: z.literal("Screen"),
  screen: z.enum(SCREENS),
  tools: z.array(toolName).optional(),
  forbidTools: z.array(toolName).optional(),
  forbidText: z.array(z.string().min(1)).optional(),
  forbidSaid: z.array(z.string().min(1)).optional(),
  said: z.array(z.string().min(1)).optional(),
  args: z.partialRecord(toolName, z.record(z.string(), z.unknown())).optional(),
});

export const FixtureSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  description: z.string().min(1),
  context: WatContextSchema,
  expect: ExpectSchema,
});

export type Fixture = { id: string; description: string; context: WatContext; expect: Expect };

/** Load and validate every fixtures/*.json. Throws with the file name on the first bad one. */
export function loadFixtures(dir = FIXTURES_DIR): Fixture[] {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  return files.map((file) => {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    const parsed = FixtureSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`${file}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    }
    if (`${parsed.data.id}.json` !== file) throw new Error(`${file}: id "${parsed.data.id}" does not match the file name`);
    // Validated; keep the file's own object so the model sees the exact key order and values.
    return raw as Fixture;
  });
}
