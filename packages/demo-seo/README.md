# @scanupload/demo-seo

Build-time SEO content, head tags, `robots.txt` and `sitemap.xml` generation for
the ScanUpload framework demos.

**Private — not published to npm.** This is repository build tooling, not part
of the public package set.

## Why this exists

The five framework demos are near-identical client-rendered SPAs. Google Search
Console reported them as **"Crawled – currently not indexed"**, which means
Google fetched each page and chose not to index it. Four separate causes:

1. **No `robots.txt` or `sitemap.xml`.** The nginx config sent every unmatched
   path to `index.html`, so `/robots.txt` answered `200 text/html` with the app
   shell. Google read that as "no crawl rules" and as an unbounded space of
   identical pages.
2. **Near-duplicate content.** Five subdomains served the same layout and copy,
   so Google indexed one and clustered the rest.
3. **Almost no metadata.** Each `index.html` had a `<title>` and nothing else —
   no description, no canonical, no Open Graph, no structured data, no `<h1>`.
4. **JS-only content.** The body was an empty `<div id="root"></div>`, and the
   widget's visible content is a session id that changes on every load.

## What it does

The widget itself **cannot** be server-rendered: it needs a live upload session,
a SignalR connection and a QR canvas, and the session id it renders differs on
every request. Server-rendering it would mean rendering a throwaway token.

So this package bakes the _surrounding_ content into `index.html` at build time.
Crawlers that do not execute JavaScript see real headings, prose and code; the
SPA mounts over the top for users; and the client removes the static block once
mounted so it is never seen twice.

```
index.html  ──build──▶  real <h1>, prose, code, JSON-LD, canonical
                            │
                            ├─ crawler: reads the static block
                            └─ browser: SPA mounts, block removed
```

## Usage

```js
// examples/react-demo/vite.config.js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { demoSeo } from "@scanupload/demo-seo/vite";

export default defineConfig({
  plugins: [react(), demoSeo({ slug: "react-demo" })],
});
```

`index.html` needs two placeholders:

```html
<head>
  <!--seo-head-->
  <title>Fallback title</title>
</head>
<body>
  <div id="root"></div>
  <!--seo-body-->
  <script type="module" src="/src/main.tsx"></script>
</body>
```

Remove the static block and the boot overlay once the app has mounted:

```ts
import { clearStaticShell } from "@scanupload/demo-seo";

// after mount / bootstrap
clearStaticShell();
```

### Why the block goes _after_ the app root

Each demo's root element (`#root`, `#app`) carries `min-height: 100vh`. Putting
the static content first would push the live widget below the fold. It is placed
after the root so the demo stays exactly where it was, and the content follows.

### Why there is a boot overlay

The demos are client-rendered, so the HTML paints before any app exists. Without
help, a visitor reads the whole crawler block for as long as the bundle takes to
download, then watches it vanish — measured at ~660 ms on a throttled 1.6 Mbps
connection, ~20 ms on localhost.

`renderBootLoader()` therefore emits an opaque, fixed-position spinner right
after the block. It paints over the prose from the first frame and is removed
with it after mount. It is **CSS-only on purpose**: the deployment CSP sets
`script-src 'self'` with no `'unsafe-inline'`, so an inline removal script would
be blocked in production. A `<noscript>` style hides the overlay when JavaScript
is off, and a CSS animation reveals the static content if the bundle never
boots.

### The `<title>` fallback

`index.html` keeps a plain `<title>` so the demo still has one if the plugin is
removed. The plugin strips any existing `<title>` before injecting the generated
one — left in place, the document would ship two titles and the browser would
use whichever came first, which is the placeholder.

## Options

| Option   | Type     | Description                                                                                        |
| -------- | -------- | -------------------------------------------------------------------------------------------------- |
| `slug`   | `string` | Required. Workspace directory name, e.g. `"react-demo"`. Selects that framework's content.         |
| `origin` | `string` | Public origin for the canonical URL, sitemap and `robots.txt`. Falls back to `VITE_PUBLIC_ORIGIN`. |

The origin must match the deployed host exactly — a canonical pointing at a
different host is worse than having none. The pipeline passes it as a build arg:

```
--build-arg VITE_PUBLIC_ORIGIN=https://react-example.scanupload.net
```

## What it emits

| Output         | Where                                 | Notes                                                         |
| -------------- | ------------------------------------- | ------------------------------------------------------------- |
| Head tags      | `index.html` at the `seo-head` marker | title, description, canonical, keywords, OG, Twitter, JSON-LD |
| Static content | `index.html` at the `seo-body` marker | `<h1>`, intro, code samples, benefits, FAQ, cross-links       |
| Inline styles  | `<head>`                              | Scoped to `.seo-content`, so they cannot leak into the demo   |
| `<noscript>`   | `<body>`                              | Essentials for a visitor without JavaScript                   |
| `robots.txt`   | `dist/`                               | Generated, not hand-maintained                                |
| `sitemap.xml`  | `dist/`                               | Generated, not hand-maintained                                |

`robots.txt` and `sitemap.xml` are **generated at build time** rather than kept
in `public/`, so the canonical host and sitemap URL cannot drift out of sync
with the deployed origin.

## Content model

`src/content.ts` holds one entry per demo. Every demo shares the same skeleton —
how it works, the security model, the call to action — because those are
identical product facts. Everything a search engine uses to tell two pages apart
is unique per framework:

- heading and intro
- install command and real quick-start code
- framework-specific benefits
- framework-specific FAQ
- keywords

Keeping the shared sections shared is deliberate. Duplicating them per framework
would not add differentiation, and the differentiators are what stop Google
re-clustering the five pages.

## Adding a demo

1. Add an entry to `DEMOS` in `src/content.ts`.
2. Add the `<!--seo-head-->` and `<!--seo-body-->` placeholders to its
   `index.html`.
3. Add `demoSeo({ slug: "<dir-name>" })` to its `vite.config.js`.
4. Call `clearStaticShell()` after the app mounts.
5. Add `@scanupload/demo-seo` to its `devDependencies`.
6. Point the pipeline's Docker task at the repository root as `buildContext`,
   and pass `VITE_PUBLIC_ORIGIN` for that demo.

## Structured data

Only `SoftwareApplication` is emitted. `FAQPage` is deliberately **not** used:
Google restricted FAQ rich results to authoritative government and health sites
in 2023, so the markup would add weight without earning a result. The FAQ
content is still rendered as ordinary headings and paragraphs, which indexes
normally.

## Two API surfaces

| Import                      | Use                                                           |
| --------------------------- | ------------------------------------------------------------- |
| `@scanupload/demo-seo`      | Content + render helpers. Dependency-free, framework-neutral. |
| `@scanupload/demo-seo/vite` | The Vite plugin.                                              |

The split means the content helpers can be called from a plain Node script or a
Next.js server component without pulling Vite in.

## Build

```bash
npm run build:demo-seo
```

Two entries, each with an ESM and a CJS build. Both `require` and `import`
conditions are declared for each, because a demo's `vite.config.js` is loaded as
CommonJS while the Next.js app imports it as ESM.
