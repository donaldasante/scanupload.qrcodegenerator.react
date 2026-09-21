/**
 * Styles for the static SEO block.
 *
 * Inlined into `<head>` at build time rather than imported from JavaScript, so
 * the block is styled the moment the HTML arrives. If it waited for the bundle
 * it would flash unstyled first, and a crawler that does not run JavaScript
 * would see no layout at all.
 *
 * Everything is scoped under `.seo-content` so it cannot leak into the demo,
 * and the block is removed from the DOM once the app mounts anyway.
 */
export const SEO_STYLES = `
.seo-content {
  box-sizing: border-box;
  width: 100%;
  max-width: 48rem;
  margin: 0 auto 3rem;
  padding: 2rem 0 0;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 0.9375rem;
  line-height: 1.6;
  color: #374151;
  border-top: 1px solid #e5e7eb;
}
.seo-content *,
.seo-content *::before,
.seo-content *::after { box-sizing: border-box; }
.seo-content h1 {
  font-size: 1.75rem;
  line-height: 1.25;
  font-weight: 700;
  color: #111827;
  margin: 0 0 0.75rem;
}
.seo-content h2 {
  font-size: 1.125rem;
  font-weight: 700;
  color: #111827;
  margin: 2rem 0 0.5rem;
}
.seo-content h3 {
  font-size: 0.9375rem;
  font-weight: 600;
  color: #111827;
  margin: 1.25rem 0 0.25rem;
}
.seo-content p { margin: 0 0 0.75rem; }
.seo-content .seo-intro {
  font-size: 1rem;
  color: #4b5563;
  margin-bottom: 0;
}
.seo-content ul,
.seo-content ol { margin: 0 0 0.75rem; padding-left: 1.25rem; }
.seo-content li { margin-bottom: 0.375rem; }
.seo-content code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.8125rem;
  background: #f3f4f6;
  border: 1px solid #e5e7eb;
  border-radius: 0.25rem;
  padding: 0.0625rem 0.25rem;
  color: #111827;
}
.seo-content a { color: #1e40af; }
.seo-content .seo-sample {
  margin: 0 0 1rem;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 0.5rem;
  overflow: hidden;
}
.seo-content .seo-sample figcaption {
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #6b7280;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid #e5e7eb;
  background: #f9fafb;
}
.seo-content .seo-sample pre {
  margin: 0;
  padding: 0.75rem;
  overflow-x: auto;
}
.seo-content .seo-sample pre code {
  background: none;
  border: 0;
  padding: 0;
  font-size: 0.8125rem;
  line-height: 1.55;
  white-space: pre;
}
.seo-content .seo-links {
  list-style: none;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.seo-content .seo-links li { margin: 0; }
.seo-content .seo-links a {
  display: inline-block;
  padding: 0.25rem 0.625rem;
  background: #ffffff;
  border: 1px solid #d1d5db;
  border-radius: 999px;
  font-size: 0.8125rem;
  text-decoration: none;
}
.seo-content .seo-links a:hover {
  border-color: #1e3a5f;
  color: #1e3a5f;
}
`.trim();
