import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import mkcert from "vite-plugin-mkcert";
import { demoSeo } from "@scanupload/demo-seo/vite";

/** Path the demo's Uppy instance uploads to. Overridable via VITE_UPLOAD_ENDPOINT. */
const MOCK_UPLOAD_PATH = "/demo-upload";

/**
 * Local stand-in for the backend Uppy uploads to, so the demo runs without any
 * server of your own. It accepts the multipart POST that `@uppy/xhr-upload`
 * sends and answers with the JSON shape `getResponseData` in `App.vue` expects.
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

// The bundle calls the ScanUpload hub directly (VITE_SESSION_URL is inlined at
// build time), so no dev-server proxy is needed: the browser connects straight
// to the hub and the hub's CORS allowlist controls access.
export default defineConfig(() => {
  return {
    plugins: [
      vue(),
      demoSeo({ slug: "vue-demo" }),
      mkcert(),
      mockUploadEndpoint(),
    ],
    build: {
      rollupOptions: {
        output: {
          // Keep the framework and the Uppy uploader in stable vendor chunks
          // so the app chunk stays small and caches survive app-only changes.
          manualChunks: {
            vue: ["vue"],
            uppy: ["@uppy/core", "@uppy/dashboard", "@uppy/xhr-upload"],
          },
        },
      },
    },
    server: {
      // One port per demo: 5173 is react-demo, 5174 vanilla-js, 5175
      // angular-demo, 5176 svelte-demo. This one used to share 5173 with
      // react-demo, which meant both could not run at the same time.
      port: 5177,
      open: true,
      strictPort: true,
    },
  };
});
