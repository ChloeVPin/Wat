/**
 * The update check's one request (update.ts says where and when): a GET with nothing of yours in
 * it. Node's fetch keeps no cookies; no key, no machine name, no id. The only header that says
 * anything is `User-Agent: wat/<version>`, and GitHub's `Accept`. No redirects followed, so it stays
 * one request to one host. Eight seconds at most, and any failure is null, said nowhere.
 */
const TIMEOUT_MS = 8_000;
/** A release's answer is a few kilobytes; anything near this is not one. */
const MAX_BYTES = 1_000_000;

export async function fetchLatest(url: string, version: string, timeoutMs = TIMEOUT_MS): Promise<unknown> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": `wat/${version}`, Accept: "application/vnd.github+json" },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) {
      await res.body?.cancel();
      return null;
    }
    const text = await res.text();
    return res.ok && text.length <= MAX_BYTES ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}
