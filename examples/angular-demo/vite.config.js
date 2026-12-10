import { defineConfig } from "vite";
import angular from "@analogjs/vite-plugin-angular";
import mkcert from "vite-plugin-mkcert";
import { resolve } from "path";
import { demoSeo } from "@scanupload/demo-seo/vite";

/** Path the demo's Uppy instance uploads to. Overridable via VITE_UPLOAD_ENDPOINT. */
const MOCK_UPLOAD_PATH = "/demo-upload";

/**
 * Local stand-in for the backend Uppy uploads to, so the demo runs without any
 * server of your own. It accepts the multipart POST that `@uppy/xhr-upload`
 * sends and answers with the JSON shape `getResponseData` in `app.component.ts`
 * expects.
 *
 * Set `VITE_UPLOAD_ENDPOINT` to bypass it entirely and upload somewhere real.
 */
function mockUploadEndpoint() {
  const handler = (req, res) => {
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.end();
      return;
    }

    let receivedBytes = 0;
    req.on("data", (chunk) => {
      receivedBytes += chunk.length;
    });
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          url: `mock://received/${Date.now()}`,
          receivedBytes,
          receivedAt: new Date().toISOString(),
        }),
      );
    });
  };

  return {
    name: "scanupload-demo-mock-upload",
    configureServer(server) {
      server.middlewares.use(MOCK_UPLOAD_PATH, handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(MOCK_UPLOAD_PATH, handler);
    },
  };
}

// The bundle calls https://hub.scanupload.net/... directly (VITE_SESSION_URL
// is inlined at build time). No dev-server proxy is needed: the browser
// connects straight to the hub and the hub's CORS allowlist controls access.
export default defineConfig(() => {
  return {
    plugins: [
      /**
       * Ahead-of-time compilation happens at build time, so the runtime
       * compiler is not shipped and `@angular/compiler` never reaches the
       * bundle. The Compilation API is Angular's supported emit path — the
       * plugin's legacy emit path emits decorators instead of `ɵcmp` for
       * application (non-lib) builds, which silently forces JIT.
       */
      angular({
        tsconfig: resolve(__dirname, "tsconfig.json"),
        experimental: { useAngularCompilationAPI: true },
      }),
      demoSeo({ slug: "angular-demo" }),
      mkcert(),
      mockUploadEndpoint(),
    ],
    build: {
      rollupOptions: {
        output: {
          // Keep the framework and the Uppy uploader in stable vendor chunks
          // so the app chunk stays small and caches survive app-only changes.
          manualChunks: {
            angular: [
              "@angular/core",
              "@angular/common",
              "@angular/platform-browser",
              "@angular/forms",
            ],
            uppy: ["@uppy/core", "@uppy/dashboard", "@uppy/xhr-upload"],
          },
        },
      },
    },
    server: {
      // One port per demo: 5173 is react-demo, 5174 vanilla-js,
      // 5176 svelte-demo, 5177 vue-demo.
      port: 5175,
      open: true,
      strictPort: true,
    },
  };
});
