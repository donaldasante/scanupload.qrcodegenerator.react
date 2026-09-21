/**
 * Crawler-facing files, produced at build time.
 *
 * These are written into each demo's `public/` folder so Vite copies them into
 * `dist/` verbatim. That matters: the nginx config sends every unmatched path
 * to `index.html`, so without real files on disk a request for `/robots.txt`
 * would return the app shell as `text/html` and Google would read it as
 * "no crawl rules" rather than a missing file.
 */

import { type DemoSeoContent } from "./content.js";

/**
 * `robots.txt` for a demo.
 *
 * Crawling is allowed — these pages are intended to be found. The sitemap line
 * is absolute because robots.txt has no notion of a relative sitemap path.
 */
export function robotsTxt(demo: DemoSeoContent, origin?: string): string {
  const base = (origin ?? demo.origin).replace(/\/$/, "");

  return [
    `# ${base}/`,
    `# ScanUpload QR Code Generator — ${demo.framework} demo`,
    ``,
    `User-agent: *`,
    `Allow: /`,
    ``,
    `# The upload endpoint is a mock that answers every POST with a canned`,
    `# JSON body. There is nothing there to index.`,
    `Disallow: /demo-upload`,
    ``,
    `Sitemap: ${base}/sitemap.xml`,
    ``,
  ].join("\n");
}

/**
 * `sitemap.xml` for a demo.
 *
 * Lists only this demo's own URL. Sitemaps should describe a single host, and
 * the five demos cross-link each other in the page body, which is what lets
 * Google discover the siblings.
 *
 * `lastmod` is omitted deliberately: it would either be a build timestamp
 * (which changes on every deploy and trains Google to distrust it) or a
 * hardcoded date that goes stale.
 */
export function sitemapXml(demo: DemoSeoContent, origin?: string): string {
  const base = (origin ?? demo.origin).replace(/\/$/, "");

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    `  <url>`,
    `    <loc>${base}/</loc>`,
    `    <changefreq>monthly</changefreq>`,
    `    <priority>1.0</priority>`,
    `  </url>`,
    `</urlset>`,
    ``,
  ].join("\n");
}
