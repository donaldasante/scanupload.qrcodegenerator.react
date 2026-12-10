import { createLogger, defineConfig } from "vite";
import angular from "@analogjs/vite-plugin-angular";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "fs";
import { dirname, join, resolve } from "path";

const logger = createLogger();
const angularUnusedImportWarning =
  /(?:is|are) imported from external module "@angular\/(core|platform-browser)" but never used/;

/**
 * The Angular plugin writes declarations to `<outDir>/<sourceDir>/…` and only
 * strips the `src/` segment when the path happens to use POSIX separators, so
 * Windows builds land in `dist/src` while Linux builds land in `dist`. Hoist
 * them to one flat layout so the published artifact is identical per platform
 * and matches the `types` field.
 */
function flattenAngularDeclarations() {
  const from = resolve(__dirname, "dist/src");
  const to = resolve(__dirname, "dist");

  const move = (dir, target) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const source = join(dir, entry.name);
      const destination = join(target, entry.name);
      if (entry.isDirectory()) {
        mkdirSync(destination, { recursive: true });
        move(source, destination);
      } else {
        mkdirSync(dirname(destination), { recursive: true });
        renameSync(source, destination);
      }
    }
  };

  return {
    name: "scanupload-flatten-angular-declarations",
    apply: "build",
    // Runs after the Angular plugin's own `closeBundle` has written the files.
    closeBundle() {
      if (!existsSync(from)) return;
      move(from, to);
      rmSync(from, { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  customLogger: {
    ...logger,
    warn(message, options) {
      if (!angularUnusedImportWarning.test(message)) {
        logger.warn(message, options);
      }
    },
  },
  plugins: [
    // The Angular plugin owns declaration emit for this package: only it adds
    // the `ɵfac`/`ɵcmp` statics to the `.d.ts`. Plain `tsc` declarations
    // (vite-plugin-dts) omit them, and a consumer's AOT compiler then can't
    // tell these components are standalone and silently falls back to JIT.
    angular({
      tsconfig: resolve(__dirname, "tsconfig.json"),
    }),
    flattenAngularDeclarations(),
  ],
  build: {
    lib: {
      entry: resolve(__dirname, "src/index.ts"),
      name: "QrCodeGeneratorAngular",
      formats: ["es"],
      // Angular libraries ship in a `fesm20*` folder so build tooling
      // recognises them as partial-Ivy packages and runs the linker (both
      // `@angular/build` and `@analogjs/vite-plugin-angular` key off that path
      // shape). The linked output is what actually executes.
      fileName: () => "fesm2022/qr-code-generator-angular.mjs",
    },
    rollupOptions: {
      external: [
        /^@angular\//,
        "rxjs",
        "rxjs/operators",
        "@scanupload/qr-code-generator-core",
        // `qrcode` is deliberately NOT external: it is CommonJS, and Angular
        // CLI consumers get a CommonJS optimization-bailout warning for every
        // CJS dependency an ESM package pulls in. Bundling it here keeps the
        // published package pure ESM, so consumers get no warning and no extra
        // install. Only the SVG renderer is used, so no Node builtins leak in.
        "lucide",
        "tslib",
        "zone.js",
      ],
      output: {
        assetFileNames: (assetInfo) => {
          if (assetInfo.name?.endsWith(".css")) return "index.css";
          return assetInfo.name;
        },
      },
    },
    sourcemap: true,
    emptyOutDir: true,
  },
});
