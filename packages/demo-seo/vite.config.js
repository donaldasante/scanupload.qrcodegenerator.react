import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import { resolve } from "path";

/**
 * Two entries: the framework-neutral content/render helpers (safe to import
 * from a Node script or a Next.js server component) and the Vite plugin.
 *
 * `vite` is external, and the plugin's import of it is type-only, so nothing
 * here needs Vite at runtime — the plugin is usable from a plain `vite.config.js`.
 */
export default defineConfig({
  plugins: [
    dts({
      include: ["src"],
      insertTypesEntry: false,
    }),
  ],
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, "src/index.ts"),
        vite: resolve(__dirname, "src/vite.ts"),
      },
      formats: ["es", "cjs"],
      fileName: (format, entryName) => `${entryName}.${format}.js`,
    },
    rollupOptions: {
      external: ["vite"],
    },
    sourcemap: true,
    emptyOutDir: true,
  },
});
