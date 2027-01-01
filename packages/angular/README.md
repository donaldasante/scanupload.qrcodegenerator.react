# @scanupload/qr-code-generator-angular

Angular standalone component wrapper for the ScanUpload QR Code Generator.
Renders a QR code, manages the live upload session over SignalR, and shows
uploaded-file previews.

## Install

```bash
npm install @scanupload/qr-code-generator-angular
```

Peer dependencies: `@angular/core >= 20.3.36`, `@angular/common >= 20.3.36`.

> **Version floor is deliberate.** 20.3.36 is the first release free of the
> `HttpTransferCache` cross-request reuse, XSRF token leak and i18n/host-binding
> XSS advisories that affect earlier 20.x releases.
>
> There is deliberately no upper bound: the package ships **partial-Ivy**
> declarations (`ɵɵngDeclareComponent`), so your build's linker compiles it
> against your own Angular version. That requires a linker-aware builder —
> Angular CLI / `@angular/build`, or `@analogjs/vite-plugin-angular` (dev and
> build both link `fesm20*` files). A plain bundler with no Angular linker will
> not work.

## Quick start

```ts
import { Component } from "@angular/core";
import { QrCodeGeneratorComponent } from "@scanupload/qr-code-generator-angular";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [QrCodeGeneratorComponent],
  template: `
    <sqg-qr-code-generator
      [sessionUrl]="sessionUrl"
      [clientId]="clientId"
      [showHeader]="true"
      header="Upload files from your phone"
      [showDownloadButton]="true"
    ></sqg-qr-code-generator>
  `,
})
export class AppComponent {
  readonly sessionUrl = "https://hub.scanupload.net/api/v2/front-end/session";
  readonly clientId = "your-client-id";
}
```

Import the stylesheet once (e.g. in `styles.css`):

```css
@import "@scanupload/qr-code-generator-angular/dist/index.css";
```

## Get a client ID

The `[clientId]` input identifies your tenant. Create it in the ScanUpload
Dashboard:

1. Log in or sign up to the
   [ScanUpload Dashboard](https://scanupload.net/dashboard).
2. Enter your company name and website URL, then click **Save**.
3. Navigate to the **Client Credentials** section to generate your client ID.

The client secret is only used by server-side integrations — leave it out of any
client-side env file. The browser only needs the client ID.

## Inputs

| Input                 | Type                                         | Default      | Description                                                                                                                             |
| --------------------- | -------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `sessionUrl`          | `string`                                     | — (required) | Endpoint that creates a ScanUpload session.                                                                                             |
| `clientId`            | `string`                                     | `undefined`  | Optional tenant / Keycloak `client_id` sent in the request body.                                                                        |
| `header`              | `string`                                     | `""`         | Header text shown when `showHeader` is `true`.                                                                                          |
| `showHeader`          | `boolean`                                    | `false`      | Render the header above the QR code.                                                                                                    |
| `showLogo`            | `boolean`                                    | `true`       | Overlay the ScanUpload logo in the centre of the QR code. Its ring is green while the widget is connected to ScanUpload, red otherwise. |
| `clickQrCodeToReload` | `boolean`                                    | `false`      | When `true`, clicking the QR code reloads the session.                                                                                  |
| `filePreviewMode`     | `"grid" \| "list"`                           | `"grid"`     | Display uploaded files as tiles or a compact list.                                                                                      |
| `size`                | `"small" \| "medium" \| "large" \| "xlarge"` | `"large"`    | Overall size of the QR code container.                                                                                                  |
| `autoResession`       | `boolean`                                    | `false`      | Create a fresh session automatically when the current one expires. By default, the disconnected state and Reload action remain visible. |
| `showDownloadButton`  | `boolean`                                    | `false`      | Show a "Download all files" button that fetches every `UploadedFile.url` and triggers a browser save.                                   |
| `showFilePreviews`    | `boolean`                                    | `true`       | Render files received from the phone in the widget. Set to `false` when something else renders them.                                    |

`sessionUrl` is reactive — changing it at runtime updates the live session via
the core `setOptions` API.

## Downloads

Set `showDownloadButton` to render a "Download all files" button beneath the
previews. It fetches every `UploadedFile.url` the hub has surfaced and saves
each file, showing an error toast if any fail.

`DownloadButtonComponent` is exported separately if you want it on its own:

```ts
import { DownloadButtonComponent } from "@scanupload/qr-code-generator-angular";

@Component({
  imports: [DownloadButtonComponent],
  template: `<sqg-download-button [core]="core"></sqg-download-button>`,
})
export class MyComponent {}
```

## Handling files elsewhere

Set `showFilePreviews` to `false` and use the lifecycle callbacks when something
else renders the files — an uploader, your own list, or analytics:

```html
<sqg-qr-code-generator
  [sessionUrl]="sessionUrl"
  [showFilePreviews]="false"
  [onFileAvailable]="add"
  [onFileRemoved]="drop"
  [onFilesCleared]="dropAll"
/>
```

| Input             | Type                     | Description                                                          |
| ----------------- | ------------------------ | -------------------------------------------------------------------- |
| `onFileAvailable` | `(file, origin) => void` | Every file the hub is holding. `origin` is `'live'` or `'restored'`. |
| `onFileRemoved`   | `(file) => void`         | The hub dropped a single file. Not called for a full clear.          |
| `onFilesCleared`  | `(files) => void`        | Every file was cleared at once.                                      |
| `onComplete`      | `(completion) => void`   | The session is finished and its file list is final.                  |

Events are not replayed, so a file that arrived before the widget mounted will
not fire `onFileAvailable`. For a guaranteed one-shot pass over the session — or
to feed an uploader with no bespoke adapter — use `connectScanUploadFiles` from
[`@scanupload/qr-code-generator-core`](../core#feeding-another-uploader).

### When the user is finished

`onComplete` is called once per session, when the user taps **Done** on the
phone, when your server finishes the session through the API
(`completedBy: 'api'`), or when the session runs out of time with files in it
(`completedBy: 'expiry'`). The file list is final, so you can move the user on:

```html
<sqg-qr-code-generator [sessionUrl]="sessionUrl" [onComplete]="goToNextStep" />
```

```ts
goToNextStep = ({ sessionId, files, completedBy }: ScanUploadCompletion) => {
  // ...
};
```

The widget then shows "Upload complete" with an **Upload more** button, which
starts a new session. Finished files are yours to keep: `onFilesCleared` is not
called for them. Their `url` stops working when the session expires, or a minute
after **Upload more**, so download what you need right away or collect the files
from your server.

## Styling

The package ships `dist/index.css`. Import your overrides **after** it so
same-specificity rules win via cascade.

```css
@import "@scanupload/qr-code-generator-angular/dist/index.css";
@import "./my-overrides.css";
```

See the [root README](../../README.md#css-custom-properties) for the full list
of `--sqg-*` tokens.

## Other exports

- `useQrCodeCore` — signal-based controller wrapping the core runtime
- `DownloadButtonComponent` — the button `showDownloadButton` renders
- `LogoComponent`, `ProgressBarComponent`, `FileListComponent`,
  `DocumentPreviewerComponent`

## License

MIT © Donald Asante
