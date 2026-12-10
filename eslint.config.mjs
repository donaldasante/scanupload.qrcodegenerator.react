import js from "@eslint/js";
import tseslint from "typescript-eslint";

/**
 * Flat config for the monorepo's TypeScript sources.
 *
 * Only `packages/**\/*.ts` / `.tsx` are linted: the examples are demo apps and
 * the `.vue` / `.svelte` sources need their own framework plugins, which this
 * repository does not use.
 */
export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/.vite/**",
      "**/*.d.ts",
    ],
  },
  {
    files: ["packages/**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
    },
  },
);
