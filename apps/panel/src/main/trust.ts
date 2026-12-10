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
export function trustSystemCAs(): void {
  if (done) return;
  done = true;
  try {
    if (typeof tls.setDefaultCACertificates !== "function") return;
    const all = new Set([...tls.getCACertificates("default"), ...tls.getCACertificates("system")]);
    tls.setDefaultCACertificates([...all]);
  } catch {
    /* keep Node's own list */
  }
}
