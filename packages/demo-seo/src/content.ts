/**
 * Per-demo SEO content.
 *
 * Every demo shares the same skeleton (how it works, security, CTA, cross-links)
 * but each carries genuinely different substance: its own heading, intro,
 * install command, real quick-start code, framework-specific benefits and FAQ.
 *
 * The duplication is deliberate only where the product facts are identical —
 * how a session works, what the security model is. Everything a search engine
 * would use to tell two pages apart is unique per framework, which is what
 * stops the five demos being clustered as near-duplicates.
 */

export interface DemoFaq {
  /** Question text. */
  q: string;
  /** Answer text. Plain text, no markup. */
  a: string;
}

export interface DemoCodeSample {
  /** Short caption shown above the block, e.g. "Install" or "UploadWidget.tsx". */
  label: string;
  /** Code exactly as it should appear. Escaped when rendered to HTML. */
  code: string;
}

export interface DemoSeoContent {
  /** Workspace directory name under examples/, e.g. "react-demo". */
  slug: string;
  /** Framework name used in prose, e.g. "React". */
  framework: string;
  /** Default public origin. Overridable at build time via VITE_PUBLIC_ORIGIN. */
  origin: string;
  /** <title> content. */
  title: string;
  /** <meta name="description"> content. */
  description: string;
  /** The page's single <h1>. */
  h1: string;
  /** Opening paragraph, unique per framework. */
  intro: string;
  /** npm package name for this framework. */
  packageName: string;
  /** Install + quick-start code blocks. */
  samples: DemoCodeSample[];
  /** Heading for the framework-specific benefits section. */
  whyHeading: string;
  /** Framework-specific benefit bullets. */
  why: string[];
  /** Framework-specific FAQ. */
  faq: DemoFaq[];
  /** Path within the source repository, e.g. "packages/react". */
  repoPath: string;
  /** Search keywords, emitted as <meta name="keywords">. */
  keywords: string[];
}

const HUB_SESSION_URL = "https://hub.scanupload.net/api/v2/front-end/session";

/** The five demos that are built and deployed. Order defines cross-link order. */
export const DEMOS: DemoSeoContent[] = [
  {
    slug: "react-demo",
    framework: "React",
    origin: "https://react-example.scanupload.net",
    title: "React QR Code Upload Component — ScanUpload",
    description:
      "Add QR-code file uploads to React 19 with one <QrCodeGenerator /> component. Scan a QR code, files land in your backend live over SignalR. MIT.",
    h1: "QR code file uploads for React",
    intro:
      "ScanUpload ships a React component that turns a QR code into an upload channel from your users' phones. Render <QrCodeGenerator />, your user scans it with their camera, and every file they send arrives in your app with live progress — no app install, no account, no upload form to build. The component owns the session lifecycle, the SignalR connection, reconnection and file de-duplication, so the only upload code you write is the component itself.",
    packageName: "@scanupload/qr-code-generator-react",
    samples: [
      {
        label: "Install",
        code: "npm install @scanupload/qr-code-generator-react",
      },
      {
        label: "UploadWidget.tsx",
        code: `import { QrCodeGenerator } from "@scanupload/qr-code-generator-react";
import "@scanupload/qr-code-generator-react/dist/index.css";

export function UploadWidget() {
  return (
    <QrCodeGenerator
      sessionUrl="${HUB_SESSION_URL}"
      clientId="your-client-id"
      header="Upload files from your phone"
      showHeader
      showDownloadButton
    />
  );
}`,
      },
    ],
    whyHeading: "Why React teams pick it",
    why: [
      "Peer dependencies are react >= 19 and react-dom >= 19 — it targets the current React release, including the App Router.",
      "One component, no provider and no store. <QrCodeGenerator /> owns its own session, so it drops into any tree.",
      "Props are plain values, so conditional rendering is ordinary JSX.",
      "onFileAvailable, onFileRemoved and onFilesCleared let you lift uploaded files into your own state and render them wherever you like.",
      "Pairs with the Uppy plugin: set showFilePreviews={false} and let an Uppy Dashboard render the files instead, so they never appear twice.",
    ],
    faq: [
      {
        q: "Does it work with React Server Components?",
        a: 'The widget needs the browser, so render it inside a Client Component. In the Next.js App Router, add "use client" to the file that renders it.',
      },
      {
        q: "Do I need Redux, Context or another state library?",
        a: "No. The component owns its session. Use onFileAvailable if you want the uploaded files in your own state.",
      },
      {
        q: "Can I route phone uploads into an existing Uppy pipeline?",
        a: "Yes. Use @scanupload/qr-code-generator-uppy and bind the widget to the plugin's core with the core prop, so both share one session.",
      },
    ],
    repoPath: "packages/react",
    keywords: [
      "react qr code upload",
      "react file upload component",
      "mobile to web upload react",
      "react signalr upload",
      "qr code uploader react",
    ],
  },

  {
    slug: "vue-demo",
    framework: "Vue 3",
    origin: "https://vue-example.scanupload.net",
    title: "Vue 3 QR Code Upload Component — ScanUpload",
    description:
      "Add QR-code file uploads to Vue 3 with one <QrCodeGenerator /> component. Kebab-case props, script setup, live upload progress over SignalR. MIT.",
    h1: "QR code file uploads for Vue 3",
    intro:
      "ScanUpload ships a Vue 3 component that turns a QR code into an upload channel from your users' phones. Import it into a <script setup> block, pass kebab-case props, and every file your user sends from their camera roll arrives in your app with live progress — no app install, no account, no upload form to build. Session lifecycle, SignalR reconnection and file de-duplication are handled inside the component.",
    packageName: "@scanupload/qr-code-generator-vue",
    samples: [
      {
        label: "Install",
        code: "npm install @scanupload/qr-code-generator-vue",
      },
      {
        label: "UploadWidget.vue",
        code: `<script setup lang="ts">
import { QrCodeGenerator } from "@scanupload/qr-code-generator-vue";
import "@scanupload/qr-code-generator-vue/dist/index.css";
</script>

<template>
  <QrCodeGenerator
    session-url="${HUB_SESSION_URL}"
    client-id="your-client-id"
    header="Upload files from your phone"
    :show-header="true"
    :show-download-button="true"
  />
</template>`,
      },
    ],
    whyHeading: "Why Vue teams pick it",
    why: [
      "The peer dependency is vue >= 3.4 — it targets the Composition API and works with <script setup>.",
      "Props follow the Vue convention: kebab-case in templates, camelCase in script.",
      "No plugin registration and no global install — import the component into the single-file component that uses it.",
      "Callbacks map onto your existing patterns for lifting files into a store or a parent component.",
      "One stylesheet import, and every --sqg-* custom property overrides from :root.",
    ],
    faq: [
      {
        q: "Does it work with Vue 2?",
        a: "No. It targets Vue 3.4 and later. Vue 2 is end-of-life and is not supported.",
      },
      {
        q: "Do I need Pinia or Vuex?",
        a: "No. The component owns its session. Use the onFileAvailable callback if you want the files in your store.",
      },
      {
        q: "Why are the props kebab-case?",
        a: "That is Vue's template convention for multi-word props. In script setup they are camelCase.",
      },
    ],
    repoPath: "packages/vue",
    keywords: [
      "vue qr code upload",
      "vue 3 file upload component",
      "mobile to web upload vue",
      "vue composition api upload",
      "qr code uploader vue",
    ],
  },

  {
    slug: "angular-demo",
    framework: "Angular",
    origin: "https://angular-example.scanupload.net",
    title: "Angular QR Code Upload Component — ScanUpload",
    description:
      "Add QR-code file uploads to Angular 20 with a standalone <sqg-qr-code-generator> component. Live progress over SignalR. No NgModule required. MIT.",
    h1: "QR code file uploads for Angular",
    intro:
      "ScanUpload ships an Angular standalone component — <sqg-qr-code-generator> — that turns a QR code into an upload channel from your users' phones. Add it to the imports array of the component that renders it, bind the props, and files arrive from the phone with live progress over SignalR. No NgModule, no provider, no service wiring, and no upload form to build.",
    packageName: "@scanupload/qr-code-generator-angular",
    samples: [
      {
        label: "Install",
        code: "npm install @scanupload/qr-code-generator-angular",
      },
      {
        label: "app.component.ts",
        code: `import { Component } from "@angular/core";
import { QrCodeGeneratorComponent } from "@scanupload/qr-code-generator-angular";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [QrCodeGeneratorComponent],
  template: \`
    <sqg-qr-code-generator
      [sessionUrl]="sessionUrl"
      [clientId]="clientId"
      [showHeader]="true"
      header="Upload files from your phone"
      [showDownloadButton]="true"
    ></sqg-qr-code-generator>
  \`,
})
export class AppComponent {
  readonly sessionUrl = "${HUB_SESSION_URL}";
  readonly clientId = "your-client-id";
}`,
      },
      {
        label: "styles.css",
        code: `/* Import once, e.g. in styles.css */
@import "@scanupload/qr-code-generator-angular/dist/index.css";`,
      },
    ],
    whyHeading: "Why Angular teams pick it",
    why: [
      "Peer dependencies are @angular/core >= 20.3.36 and @angular/common >= 20.3.36.",
      "Standalone by default — no NgModule, no declarations array and no shared module to create.",
      "The selector sqg-qr-code-generator reads like any other element in your template.",
      "Strings bind as plain attributes and booleans as [propName], so there are no wrapper directives to learn.",
      "Import the stylesheet once in styles.css and it inherits your app's theming.",
    ],
    faq: [
      {
        q: "Do I need to declare it in an NgModule?",
        a: "No. It is a standalone component — add it to the imports array of the component that uses it.",
      },
      {
        q: "Does it support older Angular versions?",
        a: "It requires @angular/core 20.3.36 or later; there is no upper bound, because the package ships partial-Ivy declarations that your build links against your own Angular version.",
      },
      {
        q: "How do I bind boolean props?",
        a: 'Use property binding, for example [showHeader]="true". String props bind as plain attributes.',
      },
    ],
    repoPath: "packages/angular",
    keywords: [
      "angular qr code upload",
      "angular standalone component upload",
      "mobile to web upload angular",
      "angular signalr upload",
      "qr code uploader angular",
    ],
  },

  {
    slug: "svelte-demo",
    framework: "Svelte 5",
    origin: "https://svelte-example.scanupload.net",
    title: "Svelte 5 QR Code Upload Component — ScanUpload",
    description:
      "Add QR-code file uploads to Svelte 5 with one <QrCodeGenerator /> component. Plain props, live upload progress over SignalR. MIT licensed.",
    h1: "QR code file uploads for Svelte 5",
    intro:
      "ScanUpload ships a Svelte 5 component that turns a QR code into an upload channel from your users' phones. Import it, pass props, and every file your user sends arrives in your app with live progress — no app install, no account, no upload form to build. The component compiles with your app rather than shipping a runtime layer, so it fits Svelte's model instead of fighting it.",
    packageName: "@scanupload/qr-code-generator-svelte",
    samples: [
      {
        label: "Install",
        code: "npm install @scanupload/qr-code-generator-svelte",
      },
      {
        label: "UploadWidget.svelte",
        code: `<script lang="ts">
    import { QrCodeGenerator } from '@scanupload/qr-code-generator-svelte';
    import '@scanupload/qr-code-generator-svelte/dist/index.css';
</script>

<QrCodeGenerator
    sessionUrl="${HUB_SESSION_URL}"
    clientId="your-client-id"
    header="Upload files from your phone"
    showHeader={true}
    showDownloadButton={true}
/>`,
      },
    ],
    whyHeading: "Why Svelte teams pick it",
    why: [
      "The peer dependency is svelte >= 5 — it is a normal Svelte 5 component, not a wrapper around another framework.",
      "Props are plain values, so no stores, no context and no runes are required in your own code.",
      "The component compiles with your app. The only runtime it adds is the ScanUpload core and SignalR.",
      "Callbacks let you lift files into your own state or hand them straight to an uploader.",
      "One CSS import, and every --sqg-* custom property overrides from :root.",
    ],
    faq: [
      {
        q: "Does it work with Svelte 4?",
        a: "No. It requires Svelte 5.",
      },
      {
        q: "Do I have to use runes?",
        a: "No. The component's props are plain values. Use runes in your own code if you want to.",
      },
      {
        q: "Does it add runtime overhead?",
        a: "The component compiles away with your app. The ScanUpload core and SignalR are the only runtime dependencies it pulls in.",
      },
    ],
    repoPath: "packages/svelte",
    keywords: [
      "svelte qr code upload",
      "svelte 5 file upload component",
      "mobile to web upload svelte",
      "svelte signalr upload",
      "qr code uploader svelte",
    ],
  },

  {
    slug: "vanilla-js",
    framework: "Vanilla JS",
    origin: "https://vanilla-example.scanupload.net",
    title: "Vanilla JS QR Code Upload Component — ScanUpload",
    description:
      "Add QR-code file uploads to any page with plain JavaScript — no framework, no build step. One QrCodeGeneratorElement class, live progress over SignalR.",
    h1: "QR code file uploads in plain JavaScript",
    intro:
      "ScanUpload ships a framework-free QrCodeGeneratorElement class that turns a QR code into an upload channel from your users' phones. Point it at any DOM element, call start(), and files arrive from the phone with live progress — no framework, no build step, no upload form to build. Use it from plain HTML, a CMS template, a jQuery page, or any codebase where adding a framework is not on the table.",
    packageName: "@scanupload/qr-code-generator-vanilla",
    samples: [
      {
        label: "Install",
        code: "npm install @scanupload/qr-code-generator-vanilla",
      },
      {
        label: "index.html",
        code: `<div id="widget"></div>`,
      },
      {
        label: "main.ts",
        code: `import { QrCodeGeneratorElement } from "@scanupload/qr-code-generator-vanilla";

const widget = new QrCodeGeneratorElement({
  container: document.getElementById("widget")!,
  sessionUrl: "${HUB_SESSION_URL}",
  clientId: "your-client-id",
  header: "Upload files from your phone",
  showHeader: true,
  showDownloadButton: true,
});

await widget.start();`,
      },
    ],
    whyHeading: "Why teams pick the vanilla build",
    why: [
      "No framework, no build step and no peer dependencies — QrCodeGeneratorElement is a plain class.",
      "Instantiate it against a container element and await widget.start().",
      "The built-in stylesheet is injected into <head> by default; set injectStyles: false to import the CSS yourself.",
      "Works in plain HTML, a CMS template, or an existing jQuery or Backbone page.",
      "The same --sqg-* CSS custom properties theme it as every other adapter.",
    ],
    faq: [
      {
        q: "Can I use it without a build step?",
        a: "Yes. Import it from a CDN or a bundler — the injectStyles option handles the CSS for you.",
      },
      {
        q: "Does it work inside a CMS template?",
        a: "Yes, anywhere you can add a container element and a script tag.",
      },
      {
        q: "How do I theme it?",
        a: "Override the --sqg-* CSS custom properties. No build step is needed.",
      },
    ],
    repoPath: "packages/vanilla",
    keywords: [
      "vanilla js qr code upload",
      "javascript file upload component",
      "no framework qr upload",
      "plain javascript upload widget",
      "qr code uploader javascript",
    ],
  },
];

/** The shared five-step flow. Identical product facts, so shared deliberately. */
export const HOW_IT_WORKS: string[] = [
  "Your application requests a short-lived upload session. Each session is isolated and scoped to a single workflow.",
  "The user scans the QR code with their phone's camera. Nothing to install, nothing to sign up for.",
  "Files stream to the platform and your app receives live progress over SignalR — no polling, no guessing.",
  "Your backend or front end receives the files, ready for processing.",
  "Sessions are ephemeral and uploads are streamed, so your infrastructure stays isolated.",
];

/** The shared security model. Identical product facts, so shared deliberately. */
export const SECURITY: string[] = [
  "Ephemeral, single-workflow sessions — nothing persists that should not.",
  "Origin-based authentication, so no API tokens are needed in client code.",
  "Client secrets stay server-side and are never shipped to the browser.",
  "Uploads are streamed, so your infrastructure is never exposed.",
  "Files are not treated as permanent storage — they may be removed 48 hours after a session ends.",
];

export const CTA_HEADING = "Get started";

export const CTA_BODY =
  "Create a client ID in the ScanUpload Dashboard, drop the component in, and accept your first phone upload.";

export const DASHBOARD_URL = "https://app.scanupload.net/dashboard";

export const SITE_ORIGIN = "https://app.scanupload.net";

export const REPO_ROOT =
  "https://github.com/donaldasante/scanupload.qrcodegenerator.react";

/** Look up a demo by its workspace directory name. */
export function getDemo(slug: string): DemoSeoContent {
  const demo = DEMOS.find((d) => d.slug === slug);
  if (!demo) {
    throw new Error(
      `@scanupload/demo-seo: unknown demo "${slug}". Known demos: ${DEMOS.map((d) => d.slug).join(", ")}.`,
    );
  }
  return demo;
}
