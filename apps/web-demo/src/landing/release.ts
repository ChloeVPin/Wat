/**
 * The site's switches for each release. RELEASE_0_1_2 is on: v0.1.2 is out.
 *
 * RELEASE_0_1_3, off until v0.1.3 is released: the landing page and the demo stay as they are for
 * 0.1.2, element for element. On: the version reads v0.1.3, the downloads point at the v0.1.3
 * release, the landing page shows "New in 0.1.3" and plays the 0.1.3 film, and the demo's first row
 * of chips is 0.1.3's.
 *
 * `?next` on either page previews the words, the film and the demo's chips before then (SHOW_0_1_3).
 * The version and the download links follow only RELEASE_0_1_3, so a preview never links to a
 * release that isn't out yet.
 */
export const RELEASE_0_1_2 = true;
export const RELEASE_0_1_3 = false;

const asked = typeof location !== "undefined" && new URLSearchParams(location.search).has("next");
/** Whether this page shows what 0.1.3 adds: released, or previewed with ?next. */
export const SHOW_0_1_3 = RELEASE_0_1_3 || asked;
