# @scanupload/qr-code-generator

A multi-framework QR code generator for the
[ScanUpload](https://scanupload.net) backend. A mobile device scans the QR
code, uploads files to a ScanUpload session, and the desktop component receives
real-time status updates over SignalR — rendering a live preview of every
uploaded file.

This is a **monorepo** with a framework-agnostic core and dedicated adapter
packages for React, Vue, Angular, Svelte, and Vanilla JS/TS.

## Packages

| Package                                                     | What it provides                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [`@scanupload/qr-code-generator-core`](packages/core)       | Framework-agnostic runtime — SignalR, session management, types                                  |
| [`@scanupload/qr-code-generator-react`](packages/react)     | React `<QrCodeGenerator>` component                                                              |
| [`@scanupload/qr-code-generator-vue`](packages/vue)         | Vue 3 `<QrCodeGenerator>` component                                                              |
| [`@scanupload/qr-code-generator-angular`](packages/angular) | Angular `<sqg-qr-code-generator>` standalone component                                           |
| [`@scanupload/qr-code-generator-svelte`](packages/svelte)   | Svelte 5 `<QrCodeGenerator>` component                                                           |
| [`@scanupload/qr-code-generator-vanilla`](packages/vanilla) | `QrCodeGeneratorElement` — framework-free DOM renderer                                           |
| [`@scanupload/qr-code-generator-uppy`](packages/uppy)       | Headless [Uppy](https://uppy.io/) plugin that pipes phone uploads straight into an Uppy instance |

See each package's README for full details and a quick-start snippet.

### Private workspace packages

Not published to npm — build tooling for this repository only.

| Package                                     | What it provides                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------ |
| [`@scanupload/demo-seo`](packages/demo-seo) | Build-time SEO content, head tags, `robots.txt` and `sitemap.xml` for the five demos |

## Quick start (React)

```bash
npm install @scanupload/qr-code-generator-react
```

```tsx
import { QrCodeGenerator } from "@scanupload/qr-code-generator-react";
import "@scanupload/qr-code-generator-react/dist/index.css";

export function UploadWidget() {
  return (
    <QrCodeGenerator
      sessionUrl="https://hub.scanupload.net/api/v2/front-end/session"
      clientId="your-client-id"
      header="Upload files from your phone"
      showHeader
      showDownloadButton
    />
  );
}
```

The browser `POST`s to `sessionUrl` directly. The ScanUpload hub authenticates
the request from the browser's `Origin` header — no API token, no client-side
proxy.

## Get a client ID

The `clientId` prop identifies your tenant. Create it in the ScanUpload
Dashboard:

1. Log in or sign up to the
   [ScanUpload Dashboard](https://scanupload.net/dashboard).
2. Enter your company name and website URL, then click **Save**.
3. Navigate to the **Client Credentials** section to generate your client ID.

The client secret is only used by server-side integrations — leave it out of any
client-side env file. The browser only needs the client ID.

## Common props

| Prop                  | Type                                         | Default      | Description                                                                                                                                                                                                  |
| --------------------- | -------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sessionUrl`          | `string`                                     | — (required) | Endpoint that creates a ScanUpload session. The browser POSTs here; the hub authenticates from `Origin`.                                                                                                     |
| `clientId`            | `string`                                     | `undefined`  | Optional tenant / Keycloak `client_id` sent in the request body as `{ "clientId": "..." }`.                                                                                                                  |
| `header`              | `string`                                     | `""`         | Header text shown when `showHeader` is `true`.                                                                                                                                                               |
| `showHeader`          | `boolean`                                    | `false`      | Render the header above the QR code.                                                                                                                                                                         |
| `showLogo`            | `boolean`                                    | `true`       | Overlay the ScanUpload logo in the centre of the QR code. Its ring is green while the widget is connected to ScanUpload, red otherwise.                                                                      |
| `clickQrCodeToReload` | `boolean`                                    | `false`      | When `true`, clicking the QR code reloads the session. When `false`, a Reload button is shown.                                                                                                               |
| `filePreviewMode`     | `"grid" \| "list"`                           | `"grid"`     | Display uploaded files as tiles or a compact list.                                                                                                                                                           |
| `size`                | `"small" \| "medium" \| "large" \| "xlarge"` | `"large"`    | Overall size of the QR code container.                                                                                                                                                                       |
| `autoResession`       | `boolean`                                    | `false`      | Create a fresh session automatically when the current one expires. By default, the disconnected state and Reload action remain visible.                                                                      |
| `showDownloadButton`  | `boolean`                                    | `false`      | Show a "Download all files" button beneath the previews. When clicked, the component fetches every `UploadedFile.url` the SignalR hub has surfaced and triggers a browser save for each.                     |
| `showFilePreviews`    | `boolean`                                    | `true`       | Render the files received from the phone inside the widget. Set to `false` when something else already renders them — typically an Uppy Dashboard — so they are not shown twice.                             |
| `core`                | `QrCodeGeneratorCore \| null`                | `undefined`  | Bind to an existing core instead of creating one, so the widget shares a single session with another owner (typically the Uppy plugin). While set, `sessionUrl`, `clientId` and `autoResession` are ignored. |
| `onFileAvailable`     | `(file, origin) => void`                     | `undefined`  | Called for every file the hub is holding, including files that were already there when this client connected. `origin` is `'live'` or `'restored'`.                                                          |
| `onFileRemoved`       | `(file) => void`                             | `undefined`  | Called when the hub drops a single file. Not called for a full clear.                                                                                                                                        |
| `onFilesCleared`      | `(files) => void`                            | `undefined`  | Called when every file is cleared at once — a session reset, or the session ending.                                                                                                                          |
| `onComplete`          | `(completion) => void`                       | `undefined`  | Called once when the session is finished: Done on the phone, your server through the API, or time running out with files. Receives `{ sessionId, files, completedBy }`.                                      |

All framework adapters share the same prop names. (Vue uses kebab-case in
templates; Angular binds booleans with `[propName]`.) See each package's README
for adapter-specific syntax.

### Routing files somewhere else

The file callbacks above let a widget hand its files to something that is not
this widget. Pair them with `showFilePreviews={false}` so the files are rendered
once, in the place you chose:

```tsx
const [received, setReceived] = useState<UploadedFile[]>([]);

<QrCodeGenerator
  sessionUrl={sessionUrl}
  showFilePreviews={false}
  onFileAvailable={(file) => setReceived((prev) => [...prev, file])}
  onFileRemoved={(file) =>
    setReceived((prev) => prev.filter((f) => f.id !== file.id))
  }
  onFilesCleared={() => setReceived([])}
/>;
```

When the user taps **Done** on the phone, `onComplete` fires with the final file
list, so the page can move on by itself:

```tsx
<QrCodeGenerator
  sessionUrl={sessionUrl}
  onComplete={({ files }) => goToNextStep(files)}
/>
```

For an uploader you do not have a bespoke adapter for, the core exposes the same
machinery vendor-neutrally — `connectScanUploadFiles` handles the download, the
transient-404 retry, de-duplication, concurrency and removal mirroring, so your
integration is only a "given a file, put it here" sink:

```ts
import { connectScanUploadFiles } from "@scanupload/qr-code-generator-core";

const connection = connectScanUploadFiles({
  core: plugin.getCore(),
  sink: { add: (file) => myUploader.attach(file) },
});
```

See [`packages/core/README.md`](packages/core#feeding-another-uploader) for the
sink contract and for the caveat about **closed widgets** (react-uploader, the
Bytescale Upload Widget), which expose no way to insert files you already hold
and therefore need an application-owned list instead.

## Uppy integration

`@scanupload/qr-code-generator-uppy` is an optional, headless Uppy plugin. It is
the only package that depends on Uppy — every other package here works with or
without it.

```ts
import Uppy from "@uppy/core";
import XHRUpload from "@uppy/xhr-upload";
import ScanUpload from "@scanupload/qr-code-generator-uppy";

const uppy = new Uppy({ autoProceed: true })
  .use(ScanUpload, { sessionUrl, clientId })
  .use(XHRUpload, { endpoint: "/api/uploads" });
```

Each photo uploaded from the phone is downloaded by the browser and added to
Uppy as a normal file, so any Uppy uploader (XHR, Tus, S3) can send it on. To
render the QR code, bind a ScanUpload widget to the plugin's core so both share
one session:

```tsx
const plugin = uppy.getPlugin<ScanUploadPlugin>("ScanUpload");

<QrCodeGenerator sessionUrl={sessionUrl} core={plugin?.getCore()} />;
```

See [`packages/uppy/README.md`](packages/uppy) for the full option list and
per-framework snippets.

## CSS custom properties

All packages share the same `--sqg-*` token names. Override them on `:root` to
theme every widget at once.

```css
:root {
  --sqg-primary: #6366f1;
  --sqg-radius: 1rem;
}
```

| Token                   | Default                    | Affects                                                          |
| ----------------------- | -------------------------- | ---------------------------------------------------------------- |
| `--sqg-primary`         | `#1e3a5f`                  | Spinner ring, download button background                         |
| `--sqg-primary-hover`   | `#1e40af`                  | Hover state for primary buttons                                  |
| `--sqg-bg`              | `#ffffff`                  | Widget background                                                |
| `--sqg-text`            | `#111827`                  | Main text colour                                                 |
| `--sqg-text-muted`      | `#6b7280`                  | Hint text, file sizes                                            |
| `--sqg-border`          | `#d1d5db`                  | QR wrapper border, file card border                              |
| `--sqg-logo-bg`         | `#2563eb`                  | Logo tile background                                             |
| `--sqg-success`         | `#22c55e`                  | Ring around the logo while connected                             |
| `--sqg-error`           | `#dc2626`                  | Ring around the logo while disconnected, download error text     |
| `--sqg-overlay-bg`      | `rgba(255,255,255,0.9)`    | Loading / error overlay background                               |
| `--sqg-retry-bg`        | `#93c5fd`                  | Retry button background                                          |
| `--sqg-retry-bg-hover`  | `#3b82f6`                  | Retry button hover                                               |
| `--sqg-reload-bg`       | `#6b7280`                  | Reload button background                                         |
| `--sqg-reload-bg-hover` | `var(--sqg-primary-hover)` | Reload button hover                                              |
| `--sqg-spinner-color`   | `var(--sqg-primary)`       | Spinner ring colour                                              |
| `--sqg-radius`          | `0.5rem`                   | Border radius for buttons and cards                              |

## Demos

Runnable examples live in `examples/`. Each demo calls the hub directly using
`VITE_SESSION_URL` (or `NEXT_PUBLIC_SESSION_URL`):

| Demo                                       | Run                   |
| ------------------------------------------ | --------------------- |
| [React + Vite](examples/react-demo)        | `npm run dev:react`   |
| [Vue 3 + Vite](examples/vue-demo)          | `npm run dev:vue`     |
| [Angular + Vite](examples/angular-demo)    | `npm run dev:angular` |
| [Svelte 5 + Vite](examples/svelte-demo)    | `npm run dev:svelte`  |
| [Vanilla JS + Vite](examples/vanilla-js)   | `npm run dev:vanilla` |
| [Next.js App Router](examples/nextjs-demo) | `npm run dev:nextjs`  |

All six demos run the same layout and the same Uppy integration, so any of them
can be used as the reference. One card holds two panels — **From your phone**
(the ScanUpload widget) and **From this device** (an Uppy Dashboard) — both
feeding a single `Uppy` instance, so a file that arrives from the phone and one
dropped locally are uploaded the same way, through `@uppy/xhr-upload`.

Files go to `/demo-upload`, a mock endpoint each demo's server answers — the
`mockUploadEndpoint()` plugin in the Vite demos' `vite.config.js`, and
`app/demo-upload/route.ts` (a route handler) in the Next.js demo. Set
`VITE_UPLOAD_ENDPOINT` — or `NEXT_PUBLIC_UPLOAD_ENDPOINT` — to upload somewhere
real instead.

## Deploying

The browser creates the ScanUpload session with an HTTPS request, then uses
SignalR over a secure WebSocket. Most connection failures in production come
from browser security policy or an origin mismatch, not from the integration.

### Allowed origins

Register the exact public application origin in the
[ScanUpload Dashboard](https://scanupload.net/dashboard): scheme, hostname
and port must all match. `https://app.example.com` and
`https://app.example.com:443` are not interchangeable in every CORS
configuration. Add each environment separately.

For local development, enable **Test Mode** on the client configuration to
bypass origin validation, so the local HTTPS dev server can create a session.
Without it the request fails with:

```text
The origin 'https://localhost:5173' is not in the AllowedOrigins list for tenant '...'.
```

Disable Test Mode before deploying.

### CSP

If your site sends a Content Security Policy, allow the hub in `connect-src` for
**both** protocols:

```text
connect-src 'self' https://hub.scanupload.net wss://hub.scanupload.net;
```

`https://` permits the session API request; `wss://` permits the SignalR
negotiate and WebSocket traffic. CSP does not infer `wss://` permission from an
`https://` entry. The included Nginx configuration receives these sources
through `CONNECT_SRC`; use the equivalent `connect-src` directive in Apache,
IIS, a CDN, or your application server.

Inspect the **document** response in browser DevTools, not just a JavaScript
asset. Multiple CSP headers are all enforced, and
`Content-Security-Policy-Report-Only` logs a warning without blocking — so check
whether an extension, CDN, or reverse proxy adds a second policy.

If the host injects **Cloudflare Web Analytics**, it needs two allowances — the
beacon script comes from one host and POSTs its measurements to another:

```text
script-src 'self' https://static.cloudflareinsights.com;
connect-src 'self' https://cloudflareinsights.com;
```

Keep the policy itself comment-free. A `#` inside the quoted value is parsed as
a _directive name_, and everything up to the next `;` is discarded along with it
— so a comment placed above `script-src` deletes that directive silently and
leaves the site on `default-src 'self'`. The browser then reports only that
"'script-src-elem' was not explicitly set", which is how a browser JIT compiler
and the Cloudflare beacon both end up blocked by a policy that appears to allow
them.

Finally, compilation strategy decides whether `'unsafe-eval'` is needed. The
[Angular demo](examples/angular-demo#build-configuration) ships the browser JIT
compiler, so its `script-src` is
`'self' 'unsafe-eval' https://static.cloudflareinsights.com` — see
`examples/angular-demo/nginx.conf`. React, Vue, Svelte and Vanilla do not
compile templates in the browser and keep `script-src 'self'`.

### CORS, SignalR, and proxies

- Serve the application over HTTPS. An HTTPS page can use `wss://`; an HTTP page
  is blocked from connecting to the secure hub by mixed-content rules.
- These examples connect directly to the hub, so a reverse proxy is not
  required. If you introduce one, forward the browser `Origin` header and enable
  WebSocket upgrade forwarding for the SignalR route (`Upgrade` and `Connection`
  headers).
- A session API success followed by a failed SignalR negotiation usually means
  `wss://hub.scanupload.net` is missing from CSP, the allowed origin list, or
  proxy WebSocket support.

### Configuration and diagnostics

Vite replaces `VITE_*` values when it builds the JavaScript bundle, so changing
container runtime environment variables after the image is built does not change
the deployed app — rebuild the image with the new values. Never expose a client
secret through a `VITE_*` or `NEXT_PUBLIC_*` variable.

In DevTools, check the Console for CSP and mixed-content errors, then check
Network for the session request and the SignalR `negotiate` request. The
response headers and the request's `Origin` value identify the policy or CORS
layer that must be updated.

### Building the demo images

The demo images are built with the **repository root** as the Docker build
context, not the individual demo folder. Build the packages first, because the
images use their `dist` folders:

```bash
npm ci
npm run build
docker build -f examples/react-demo/Dockerfile_Prod -t scanupload-react-demo .
```

The context is the root because each demo imports
[`@scanupload/demo-seo`](packages/demo-seo) — a private workspace package that
is deliberately not published to npm. A per-demo context could not see it.

Three build arguments are passed in CI:

| Build arg            | Purpose                                                                    |
| -------------------- | -------------------------------------------------------------------------- |
| `VITE_CLIENT_ID`     | Tenant id, inlined into the bundle                                         |
| `VITE_SESSION_URL`   | Hub endpoint, inlined into the bundle                                      |
| `VITE_PUBLIC_ORIGIN` | Public origin, used for the canonical link, `sitemap.xml` and `robots.txt` |

`VITE_PUBLIC_ORIGIN` must match the deployed host exactly. It has no runtime
effect — it is read at build time by the SEO plugin.

The demo's own `package-lock.json` and the root one are both deliberately absent
from the image build: the root lockfile records every `@scanupload/*` package as
a link into the local workspace, and the image contains only the packages its
demo needs, so the other links would dangle. npm links the widget packages and
`demo-seo` from the copied workspace folders, not from the registry, so a demo
image can be built before npm lists a newly published version.

### Search visibility

The demos are indexed deliberately. Each one bakes a real `<h1>`, prose, code
samples and JSON-LD into `index.html` at build time, and emits its own
`robots.txt` and `sitemap.xml`. See [`packages/demo-seo`](packages/demo-seo) for
the design and the reasoning.

Two things to know if you change the nginx config:

- `try_files` must stay `$uri $uri/ =404`. A `/index.html` fallback would make
  every unknown path — `/robots.txt` and `/sitemap.xml` included — answer
  `200 text/html` with the app shell, which is what caused the demos to be
  reported as crawled-but-not-indexed.
- The demos have no client-side routes, so a catch-all is never needed.

## Development

```bash
npm install              # install all workspace dependencies
npm run build            # build all packages in dependency order
npm run dev:react        # run the React demo (rebuild packages first)
```

> The demos resolve packages from their local `dist/` folder. Always rebuild
> after changing any package source.

### Releases

Every workspace shares one version — the seven packages and the six private
demos — and they are bumped together. The `version` fields and the internal
`"@scanupload/*": "^0.2.x"` dependency ranges move in the same pass (the demos
and the packages both pin their siblings explicitly), and `npm install` then
refreshes `package-lock.json`.

## License

MIT © Donald Asante
