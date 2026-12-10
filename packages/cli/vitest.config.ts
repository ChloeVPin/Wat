import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      // Same behaviour as esbuild's `text` loader used by build.mjs.
      name: "wat-shell-text",
      transform(code, id) {
        if (/\.(zsh|bash|fish)$/.test(id)) return { code: `export default ${JSON.stringify(code)};`, map: null };
        return undefined;
      },
    },
  ],
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    setupFiles: ["test/tmux-dir.ts"],
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
