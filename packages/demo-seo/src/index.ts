/**
 * @scanupload/demo-seo
 *
 * Build-time SEO content, head tags, `robots.txt` and `sitemap.xml` generation
 * shared by the ScanUpload framework demos.
 *
 * Two ways in:
 *
 * - `@scanupload/demo-seo` — the content and render helpers. Framework-neutral
 *   and dependency-free, so they can be called from a Node script or a Next.js
 *   server component as well as from Vite.
 * - `@scanupload/demo-seo/vite` — the Vite plugin that wires the above into a
 *   demo's build.
 */

export {
  DEMOS,
  HOW_IT_WORKS,
  SECURITY,
  CTA_BODY,
  CTA_HEADING,
  DASHBOARD_URL,
  SITE_ORIGIN,
  REPO_ROOT,
  getDemo,
  type DemoCodeSample,
  type DemoFaq,
  type DemoSeoContent,
} from "./content.js";

export {
  BOOT_ROOT_ID,
  BODY_MARKER,
  HEAD_MARKER,
  SEO_ROOT_ID,
  canonicalUrl,
  escapeHtml,
  inline,
  renderBody,
  renderBootLoader,
  renderHead,
  renderJsonLd,
  renderNoScript,
} from "./html.js";

export { robotsTxt, sitemapXml } from "./crawler-files.js";

export { SEO_STYLES } from "./styles.js";

export { clearStaticShell, removeSeoContent } from "./client.js";
