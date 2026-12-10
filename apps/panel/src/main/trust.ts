import tls from "node:tls";

/**
 * Trust the certificate authorities the OS trusts, on top of Node's own list, as the Chromium half
 * of the app already does. Node's list is a fixed Mozilla bundle, so behind a TLS-inspecting proxy
 * (common on company networks, whose CA is installed system-wide) every model request would fail
 * with "self signed certificate in certificate chain".
 *
 * In development NODE_OPTIONS=--use-system-ca (or NODE_EXTRA_CA_CERTS) covers that. The packaged app
 * turns the NodeOptions fuse off, and Electron then drops both variables, so the app does it itself.
 * Once per run; about 40 ms on Linux, so it runs off the critical path and again (a no-op) before
 * the first request.
 */
let done = false;

/** The certificate's own bytes (base64 DER), whatever the PEM's line breaks. */
export function certKey(pem: string): string {
  return pem.replace(/-----(BEGIN|END) CERTIFICATE-----|\s/g, "");
}

export function trustSystemCAs(): void {
  if (done) return;
  done = true;
  try {
    if (typeof tls.setDefaultCACertificates !== "function") return;
    // The same CA comes back from the two lists in different PEM layouts (line breaks, a trailing
    // newline), and the system list repeats CAs (one file per name and per hash), so dedupe by the
    // certificate itself, not by its text.
    const all = new Map<string, string>();
    for (const pem of [...tls.getCACertificates("default"), ...tls.getCACertificates("system")]) {
      const key = certKey(pem);
      if (!all.has(key)) all.set(key, pem);
    }
    tls.setDefaultCACertificates([...all.values()]);
  } catch {
    /* keep Node's own list */
  }
}
