import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { clearStaticShell } from "@scanupload/demo-seo";

// The Uppy Dashboard ships its own stylesheet. Without it the Dashboard renders
// as unstyled HTML — a native "browse files" button, a stray "Powered by Uppy"
// link, and content stacked at the top of a mostly empty box.
// Imported before the demo CSS so our overrides win.
import "@uppy/dashboard/css/style.min.css";
// When overriding styles, import the base CSS then your overrides.
import "@scanupload/qr-code-generator-react/dist/index.css";
import "./index.css";
import "./override.css";

if (import.meta.env.PROD) {
  console.log = () => {};
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The static SEO block was baked into index.html for crawlers. React has now
// rendered over it, so drop it rather than leaving a duplicate page underneath.
clearStaticShell();
