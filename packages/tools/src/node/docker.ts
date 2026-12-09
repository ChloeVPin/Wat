/** Docker via the `docker` CLI's JSON output. Everything degrades to "not running". */
import type { ToolOutput } from "../specs.ts";
import { run } from "./exec.ts";
import { withInverse } from "./inverse.ts";

const UNITS: Record<string, number> = {
  b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4,
};

/** "1.2GB", "512MB", "3.4kB", "0B", "N/A" → bytes. */
export function parseDockerSize(s: unknown): number {
  if (typeof s === "number") return s;
  if (typeof s !== "string") return 0;
  const m = /^\s*([\d.]+)\s*([A-Za-z]+)?/.exec(s);
  if (!m) return 0;
  const mult = UNITS[(m[2] ?? "b").toLowerCase()];
  return mult ? Math.round(Number(m[1]) * mult) : 0;
}

/** "2024-05-01 10:20:30 +0200 CEST" → ISO. */
export function parseDockerDate(s: unknown): string {
  if (typeof s !== "string" || !s) return "";
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?/.exec(s);
  const t = m ? Date.parse(`${m[1]}T${m[2]}${(m[3] ?? "Z").replace(/^([+-]\d{2})(\d{2})$/, "$1:$2")}`) : Date.parse(s);
  return Number.isNaN(t) ? "" : new Date(t).toISOString();
}

const count = (v: unknown) => { const n = Number.parseInt(String(v ?? "0"), 10); return Number.isFinite(n) ? n : 0; };

const EMPTY: ToolOutput<"docker_summary"> = { running: false, images: [], volumes: [], reclaimableBytes: 0 };

/** Shape `docker system df -v --format '{{json .}}'` into the contract. */
export function parseDockerDf(json: string): ToolOutput<"docker_summary"> {
  let data: { Images?: unknown; Volumes?: unknown };
  try { data = JSON.parse(json.trim().split("\n").find((l) => l.trim().startsWith("{")) ?? "{}"); } catch { return { ...EMPTY, running: true }; }
  const images = (Array.isArray(data.Images) ? data.Images : []).map((i: Record<string, unknown>) => ({
    id: String(i.ID ?? ""),
    repo: String(i.Repository ?? "<none>"),
    tag: String(i.Tag ?? "<none>"),
    bytes: parseDockerSize(i.Size),
    createdAt: parseDockerDate(i.CreatedAt),
    inUse: count(i.Containers) > 0,
  })).filter((i) => i.id);
  const volumes = (Array.isArray(data.Volumes) ? data.Volumes : []).map((v: Record<string, unknown>) => ({
    name: String(v.Name ?? ""),
    bytes: parseDockerSize(v.Size),
    inUse: count(v.Links) > 0,
  })).filter((v) => v.name);
  const reclaimableBytes =
    images.filter((i) => !i.inUse).reduce((n, i) => n + i.bytes, 0) + volumes.filter((v) => !v.inUse).reduce((n, v) => n + v.bytes, 0);
  return { running: true, images, volumes, reclaimableBytes };
}

export async function dockerSummary(): Promise<ToolOutput<"docker_summary">> {
  const info = await run("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 5_000 });
  if (!info.ok || !info.stdout.trim()) return { ...EMPTY };
  const df = await run("docker", ["system", "df", "-v", "--format", "{{json .}}"], { timeout: 30_000 });
  if (!df.ok) return { ...EMPTY, running: true };
  return parseDockerDf(df.stdout);
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:/@-]{0,254}$/;

export async function dockerRemove(args: { images?: string[]; volumes?: string[] }): Promise<ToolOutput<"docker_remove">> {
  const images = [...new Set(args.images ?? [])];
  const volumes = [...new Set(args.volumes ?? [])];
  if (!images.length && !volumes.length) return { ok: false, bytesFreed: 0, message: "Nothing to remove." };
  const before = await dockerSummary();
  if (!before.running) return { ok: false, bytesFreed: 0, message: "Docker is not running." };

  let bytesFreed = 0, removed = 0;
  const failures: string[] = [];
  for (const id of images) {
    if (!ID_RE.test(id)) { failures.push(`${id}: not a valid image id`); continue; }
    // no --force: docker refuses images that a container still uses
    const r = await run("docker", ["image", "rm", id], { timeout: 60_000 });
    if (r.ok) {
      removed++;
      const short = id.replace(/^sha256:/, "");
      bytesFreed += before.images.find((i) => i.id === id || i.id.replace(/^sha256:/, "").startsWith(short) || `${i.repo}:${i.tag}` === id)?.bytes ?? 0;
    } else failures.push(`${id}: ${r.stderr.trim().split("\n")[0] ?? "failed"}`);
  }
  for (const name of volumes) {
    if (!ID_RE.test(name)) { failures.push(`${name}: not a valid volume name`); continue; }
    const r = await run("docker", ["volume", "rm", name], { timeout: 60_000 });
    if (r.ok) { removed++; bytesFreed += before.volumes.find((v) => v.name === name)?.bytes ?? 0; }
    else failures.push(`${name}: ${r.stderr.trim().split("\n")[0] ?? "failed"}`);
  }
  const result = {
    ok: failures.length === 0,
    bytesFreed,
    message: `Removed ${removed} of ${images.length + volumes.length}.${failures.length ? " " + failures.join("; ") : ""}`,
  };
  if (!removed) return result;
  return withInverse(result, { kind: "guidance", message: "Removed Docker images can be pulled or rebuilt again; removed volumes cannot be restored." });
}
