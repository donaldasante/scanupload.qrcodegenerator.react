import "zone.js";
import { bootstrapApplication } from "@angular/platform-browser";
import { removeSeoContent } from "@scanupload/demo-seo";

// The Uppy Dashboard ships its own stylesheet. Without it the Dashboard renders
// as unstyled HTML — a native "browse files" button, a stray "Powered by Uppy"
// link, and content stacked at the top of a mostly empty box.
// Imported before the demo CSS so our overrides win.
import "@uppy/dashboard/css/style.min.css";
// When overriding styles, import the base CSS then your overrides.
import "@scanupload/qr-code-generator-angular/dist/index.css";
import "./index.css";
import "./override.css";

import { AppComponent } from "./app.component";

if (import.meta.env.PROD) {
  console.log = () => {};
}

bootstrapApplication(AppComponent)
  .then(() => {
    // The static SEO block was baked into index.html for crawlers. Angular
    // has now bootstrapped over it, so drop it rather than leaving a
    // duplicate page underneath.
    removeSeoContent();
  })
  .catch((err) => console.error(err));
