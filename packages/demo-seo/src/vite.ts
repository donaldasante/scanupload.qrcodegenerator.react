/**
 * Vite plugin that bakes the SEO content into `index.html` at build time.
 *
 * Why build time and not server-side rendering: the widget's content cannot be
 * rendered on a server at all. It needs a live upload session, a SignalR
 * connection and a QR canvas, and the session id it renders is different on
 * every request. Server-rendering it would mean rendering a throwaway token.
 *
 * Baking the *surrounding* content in gives crawlers real headings, prose and
 * code in the raw HTML, and the SPA mounts over it for users. The static block
 * is removed once the app mounts, so it is never seen twice.
 */

import type { Plugin } from "vite";
import { getDemo } from "./content.js";
import { robotsTxt, sitemapXml } from "./crawler-files.js";
import {
  BODY_MARKER,
  HEAD_MARKER,
  renderBody,
  renderBootLoader,
  renderHead,
  renderNoScript,
} from "./html.js";
import { SEO_STYLES } from "./styles.js";

export interface DemoSeoOptions {
  /**
   * Workspace directory name of the demo, e.g. `"react-demo"`. Selects the
   * content block for that framework.
   */
  slug: string;
  /**
   * Public origin used for the canonical URL, Open Graph URL, sitemap and
   * robots.txt. Falls back to `VITE_PUBLIC_ORIGIN`, then to the origin
   * declared in `content.ts`.
   *
   * Pass this from the CI build so the canonical URL matches the deployed
   * host exactly — a canonical pointing at a different host is worse than
   * having none.
   */
  origin?: string;
}

/** Resolve the origin, preferring the explicit option, then the env var. */
function resolveOrigin(fallback: string, override?: string): string {
  const candidate = override ?? process.env.VITE_PUBLIC_ORIGIN ?? fallback;
  return candidate.replace(/\/$/, "");
}

/**
 * Inject the static SEO block and emit the crawler files.
 *
 * @example
 * ```js
 * import { demoSeo } from "@scanupload/demo-seo/vite";
 *
 * export default defineConfig({
 *   plugins: [react(), demoSeo({ slug: "react-demo" })],
 * });
 * ```
 */
export function demoSeo(options: DemoSeoOptions): Plugin {
  const demo = getDemo(options.slug);
  const origin = resolveOrigin(demo.origin, options.origin);

  return {
    name: "scanupload-demo-seo",

    transformIndexHtml(html) {
      const head = [
        renderHead(demo, origin),
        `<style>${SEO_STYLES}</style>`,
      ].join("\n    ");

      if (!html.includes(HEAD_MARKER)) {
        this.warn(
          `index.html has no ${HEAD_MARKER} placeholder — no SEO tags were injected.`,
        );
      }
      if (!html.includes(BODY_MARKER)) {
        this.warn(
          `index.html has no ${BODY_MARKER} placeholder — no SEO content was injected.`,
        );
      }

      /**
       * Drop any title already in the document before injecting ours.
       *
       * `index.html` carries a plain `<title>` so that the demo still has one if
       * this plugin is ever removed. Left in place it would ship alongside the
       * generated title, and two titles make the browser and Google pick
       * whichever comes first — which is the placeholder, not the real one.
       */
      const withoutTitle = html.replace(/<title>[\s\S]*?<\/title>\s*/gi, "");

      return withoutTitle
        .replace(HEAD_MARKER, head)
        .replace(
          BODY_MARKER,
          `${renderBody(demo)}\n    ${renderBootLoader()}\n    ${renderNoScript(demo)}`,
        );
    },

    /**
     * Write robots.txt and sitemap.xml straight into `dist/`.
     *
     * Emitting them here rather than keeping them in `public/` means the
     * canonical host and sitemap URL cannot drift out of sync with the
     * deployed origin — there is one source of truth, this build.
     */
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: robotsTxt(demo, origin),
      });
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source: sitemapXml(demo, origin),
      });
    },

    /** Serve the same two files from the dev server, so they can be checked locally. */
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0];

        if (path === "/robots.txt") {
          res.setHeader("content-type", "text/plain; charset=utf-8");
          res.end(robotsTxt(demo, origin));
          return;
        }

        if (path === "/sitemap.xml") {
          res.setHeader("content-type", "application/xml; charset=utf-8");
          res.end(sitemapXml(demo, origin));
          return;
        }

        next();
      });
    },
  };
}
