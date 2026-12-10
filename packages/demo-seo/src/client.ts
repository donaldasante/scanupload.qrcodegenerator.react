/**
 * Client-side helper for the pre-hydration static shell.
 *
 * The SEO block and the boot overlay are rendered into `index.html` at build
 * time. The block gives crawlers real content without executing JavaScript, and
 * the overlay stops a visitor seeing that content while the bundle loads. Once
 * the SPA has mounted both are duplicates of what is on screen, so the client
 * removes them.
 *
 * Clearing is safe to call more than once and safe to call when either node is
 * absent (for example in a dev server that did not inject them).
 */

import { BOOT_ROOT_ID, SEO_ROOT_ID } from "./html.js";

export { BOOT_ROOT_ID, SEO_ROOT_ID };

/**
 * Remove the static SEO block and the boot overlay from the DOM.
 *
 * Call this once the app has rendered. It is a no-op for whichever node is not
 * present, so it needs no guard at the call site.
 *
 * @returns `true` if at least one node was found and removed.
 */
export function clearStaticShell(): boolean {
  if (typeof document === "undefined") return false;

  let removed = false;
  for (const id of [SEO_ROOT_ID, BOOT_ROOT_ID]) {
    const node = document.getElementById(id);
    if (node) {
      node.remove();
      removed = true;
    }
  }
  return removed;
}

/**
 * @deprecated Use {@link clearStaticShell}, which also clears the boot overlay.
 */
export const removeSeoContent = clearStaticShell;
