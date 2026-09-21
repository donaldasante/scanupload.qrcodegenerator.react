/**
 * Client-side helper for the static SEO block.
 *
 * The block is rendered into `index.html` at build time so crawlers see real
 * content without executing JavaScript. Once the SPA has mounted, the block
 * would be a duplicate page sitting under the live demo, so the client removes
 * it.
 *
 * Removal is safe to call more than once and safe to call when the block is
 * absent (for example in a dev server that did not inject it).
 */

import { SEO_ROOT_ID } from "./html.js";

export { SEO_ROOT_ID };

/**
 * Remove the static SEO block from the DOM.
 *
 * Call this once the app has rendered. It is a no-op if the block is not
 * present, so it needs no guard at the call site.
 *
 * @returns `true` if a block was found and removed.
 */
export function removeSeoContent(): boolean {
  if (typeof document === "undefined") return false;

  const node = document.getElementById(SEO_ROOT_ID);
  if (!node) return false;

  node.remove();
  return true;
}
