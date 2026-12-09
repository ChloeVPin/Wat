// OpenUI auto-mounts its inspector in development. Keep it out of the demo unless asked (?devtools).
if (!new URLSearchParams(location.search).has("devtools")) (globalThis as Record<symbol, unknown>)[Symbol.for("openui.devtools.autoMount")] = true;
export {};
