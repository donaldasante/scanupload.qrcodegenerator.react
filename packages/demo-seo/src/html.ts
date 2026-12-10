/**
 * Build-time HTML generation.
 *
 * Pure string production — no DOM, no framework. The output is written into
 * `index.html` at build time so that crawlers that do not execute JavaScript
 * still see real headings, prose and code. The SPA then mounts on top and
 * removes the static block, so a human never sees it twice.
 */

import {
  CTA_BODY,
  CTA_HEADING,
  DASHBOARD_URL,
  DEMOS,
  HOW_IT_WORKS,
  REPO_ROOT,
  SECURITY,
  SITE_ORIGIN,
  type DemoSeoContent,
} from "./content.js";

/** Marker the Vite plugin looks for in index.html. */
export const HEAD_MARKER = "<!--seo-head-->";
export const BODY_MARKER = "<!--seo-body-->";

/** Id of the static block, used by the client to remove it after mount. */
export const SEO_ROOT_ID = "seo-content";

/** Id of the opaque overlay that hides the static block until the app mounts. */
export const BOOT_ROOT_ID = "sqg-boot";

/** Escape text for use in HTML text nodes and attribute values. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render prose with a small inline-code convention: anything wrapped in
 * backticks becomes `<code>`. Escaping happens first, so markup in the source
 * text is always displayed literally rather than being interpreted.
 */
export function inline(value: string): string {
  return escapeHtml(value).replace(/`([^`]+)`/g, "<code>$1</code>");
}

/** The canonical URL for a demo, always with a trailing slash. */
export function canonicalUrl(demo: DemoSeoContent, origin?: string): string {
  return `${origin ?? demo.origin}/`;
}

/**
 * Structured data. Deliberately only `SoftwareApplication` — FAQ rich results
 * are restricted to authoritative government and health sites, so `FAQPage`
 * markup would add weight without earning a rich result. The FAQ content is
 * still rendered as ordinary headings and paragraphs, which indexes fine.
 */
export function renderJsonLd(demo: DemoSeoContent, origin?: string): string {
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `ScanUpload QR Code Generator for ${demo.framework}`,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Any",
    description: demo.description,
    url: canonicalUrl(demo, origin),
    license: "https://opensource.org/licenses/MIT",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
    codeRepository: `${REPO_ROOT}/tree/main/${demo.repoPath}`,
    isPartOf: {
      "@type": "SoftwareApplication",
      name: "ScanUpload",
      url: SITE_ORIGIN,
    },
  };

  return JSON.stringify(data, null, 2);
}

/**
 * Everything that belongs inside `<head>`: title, description, canonical,
 * Open Graph, Twitter card, keywords and JSON-LD.
 *
 * No `og:image` is emitted because no social preview asset exists yet —
 * pointing at a missing file is worse than omitting the tag.
 */
export function renderHead(demo: DemoSeoContent, origin?: string): string {
  const canonical = canonicalUrl(demo, origin);
  const fullTitle = demo.title;

  return [
    `<title>${escapeHtml(fullTitle)}</title>`,
    `<meta name="description" content="${escapeHtml(demo.description)}" />`,
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<meta name="keywords" content="${escapeHtml(demo.keywords.join(", "))}" />`,
    `<meta name="robots" content="index, follow" />`,
    `<meta name="theme-color" content="#1e3a5f" />`,
    "",
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="ScanUpload" />`,
    `<meta property="og:title" content="${escapeHtml(fullTitle)}" />`,
    `<meta property="og:description" content="${escapeHtml(demo.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:locale" content="en" />`,
    "",
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${escapeHtml(fullTitle)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(demo.description)}" />`,
    "",
    `<script type="application/ld+json">`,
    renderJsonLd(demo, origin),
    `</script>`,
  ].join("\n    ");
}

/** A code block with a caption. */
function renderSample(label: string, code: string): string {
  return [
    `      <figure class="seo-sample">`,
    `        <figcaption>${escapeHtml(label)}</figcaption>`,
    `        <pre><code>${escapeHtml(code)}</code></pre>`,
    `      </figure>`,
  ].join("\n");
}

/** Cross-links to the sibling demos, plus the source repository. */
function renderCrossLinks(demo: DemoSeoContent): string {
  const others = DEMOS.filter((d) => d.slug !== demo.slug);
  const links = others
    .map(
      (d) =>
        `      <li><a href="${escapeHtml(d.origin)}/">${escapeHtml(d.framework)}</a></li>`,
    )
    .join("\n");

  return [
    `    <h2>ScanUpload for other frameworks</h2>`,
    `    <p>`,
    `      The same widget ships for every major framework, backed by one`,
    `      framework-agnostic core.`,
    `    </p>`,
    `    <ul class="seo-links">`,
    links,
    `      <li><a href="${escapeHtml(SITE_ORIGIN)}/">ScanUpload</a></li>`,
    `    </ul>`,
  ].join("\n");
}

/**
 * The static content block.
 *
 * Rendered *after* the application root, not before it, because each demo's
 * `#root` / `#app` carries `min-height: 100vh`. Putting this first would push
 * the live widget below the fold.
 */
export function renderBody(demo: DemoSeoContent): string {
  const samples = demo.samples
    .map((s) => renderSample(s.label, s.code))
    .join("\n");

  const why = demo.why
    .map((item) => `      <li>${inline(item)}</li>`)
    .join("\n");

  const steps = HOW_IT_WORKS.map(
    (item) => `      <li>${inline(item)}</li>`,
  ).join("\n");

  const security = SECURITY.map(
    (item) => `      <li>${inline(item)}</li>`,
  ).join("\n");

  const faq = demo.faq
    .map((item) =>
      [
        `      <h3>${inline(item.q)}</h3>`,
        `      <p>${inline(item.a)}</p>`,
      ].join("\n"),
    )
    .join("\n");

  return [
    `<div id="${SEO_ROOT_ID}" class="seo-content" data-seo-framework="${escapeHtml(demo.framework)}">`,
    `  <header class="seo-header">`,
    `    <h1>${inline(demo.h1)}</h1>`,
    `    <p class="seo-intro">${inline(demo.intro)}</p>`,
    `  </header>`,
    ``,
    `  <section>`,
    `    <h2>Install and quick start</h2>`,
    `    <p>`,
    `      Install <code>${escapeHtml(demo.packageName)}</code> and render one`,
    `      component. The browser creates the session by POSTing to the hub, so`,
    `      there is no proxy to configure and no secret in your client code.`,
    `    </p>`,
    samples,
    `  </section>`,
    ``,
    `  <section>`,
    `    <h2>${inline(demo.whyHeading)}</h2>`,
    `    <ul>`,
    why,
    `    </ul>`,
    `  </section>`,
    ``,
    `  <section>`,
    `    <h2>How it works</h2>`,
    `    <ol>`,
    steps,
    `    </ol>`,
    `  </section>`,
    ``,
    `  <section>`,
    `    <h2>Security by architecture</h2>`,
    `    <ul>`,
    security,
    `    </ul>`,
    `  </section>`,
    ``,
    `  <section>`,
    `    <h2>Frequently asked questions</h2>`,
    faq,
    `  </section>`,
    ``,
    `  <section>`,
    `    <h2>${escapeHtml(CTA_HEADING)}</h2>`,
    `    <p>`,
    `      ${inline(CTA_BODY)}`,
    `      <a href="${escapeHtml(DASHBOARD_URL)}">Open the ScanUpload Dashboard</a>.`,
    `    </p>`,
    `  </section>`,
    ``,
    `  <section>`,
    renderCrossLinks(demo),
    `  </section>`,
    `</div>`,
    ``,
    `<!--`,
    `  The block above is static markup for crawlers. It is placed after the app`,
    `  root so it never pushes the live widget below the fold, and the boot`,
    `  overlay paints over it until the client removes both after mount: a`,
    `  non-JS crawler reads the markup, a visitor never sees it.`,
    `-->`,
  ].join("\n");
}

/**
 * The opaque boot overlay.
 *
 * Rendered after the static block and painted over it. The demos are
 * client-rendered, so without this the visitor reads the crawler prose for as
 * long as the bundle takes to download and execute, then watches it disappear.
 * It is CSS-only because the deployment CSP forbids inline scripts, and the
 * client removes it (with the static block) once the app has mounted.
 */
export function renderBootLoader(): string {
  return [
    `<div id="${BOOT_ROOT_ID}" class="sqg-boot" role="status" aria-label="Loading demo">`,
    `  <span class="sqg-boot__spinner" aria-hidden="true"></span>`,
    `</div>`,
  ].join("\n");
}

/**
 * `<noscript>` fallback, injected into `<body>` at build time.
 *
 * The demos are client-rendered, so without JavaScript a visitor sees an empty
 * shell. This gives them the essentials and a link to the dashboard, and hides
 * the boot overlay — with no JavaScript nothing would ever remove it.
 */
export function renderNoScript(demo: DemoSeoContent): string {
  return [
    `<noscript>`,
    `  <style>`,
    `    #${BOOT_ROOT_ID} { display: none; }`,
    `    /* Nothing will remove the overlay, so release the scroll lock it holds. */`,
    `    html { overflow: auto !important; }`,
    `    /* Every demo's app root is empty without JavaScript; drop it so the`,
    `       fallback text below is what the visitor sees first. */`,
    `    #root:empty, #app:empty, app-root:empty { display: none; }`,
    `  </style>`,
    `  <p>`,
    `    This demo needs JavaScript to render the live upload widget.`,
    `    ScanUpload for ${escapeHtml(demo.framework)} is published as`,
    `    <code>${escapeHtml(demo.packageName)}</code> — see the`,
    `    <a href="${escapeHtml(DASHBOARD_URL)}">ScanUpload Dashboard</a> to get a`,
    `    client ID and read the integration guide.`,
    `  </p>`,
    `</noscript>`,
  ].join("\n");
}
