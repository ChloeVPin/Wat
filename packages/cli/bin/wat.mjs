#!/usr/bin/env node
import module from "node:module";

// Cache compiled bytecode between runs so `wat` starts fast.
try {
  module.enableCompileCache?.();
} catch {
  // best effort
}

const { main } = await import("../dist/wat.mjs");
process.exitCode = await main(process.argv.slice(2));
