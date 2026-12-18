/**
 * The site's switches for each release. v0.1.5 is out; RELEASE_0_1_6 waits for v0.1.6.
 *
 * RELEASE_0_1_3 off: the landing page and the demo are as they were for 0.1.2, element for element.
 * On: the version reads v0.1.3, the downloads point at the v0.1.3 release, the landing page shows
 * "New in 0.1.3" and plays the 0.1.3 film, and the demo has 0.1.3's scenarios.
 *
 * `?next` on either page previews the words, the film and the demo's chips before then (SHOW_0_1_3).
 * The version and the download links follow only RELEASE_0_1_3, so a preview never links to a
 * release that isn't out yet.
 *
 * RELEASE_0_1_4 works the same way: on, the version reads v0.1.4, the downloads point at the v0.1.4
 * release, the landing page shows "New in 0.1.4" above 0.1.3's, and the demo has 0.1.4's scenarios. `?next` previewed it before then (SHOW_0_1_4).
 *
 * RELEASE_0_1_5 too: the version reads v0.1.5, the downloads point at the v0.1.5 release, the landing
 * page shows "New in 0.1.5" first and plays the 0.1.5 film, and the demo has 0.1.5's scenario, with
 * git clone on the demo machine.
 *
 * In the demo (chips.tsx) the newest release's scenarios are tagged "new", and its first one is
 * among the five under the window.
 */
export const RELEASE_0_1_2 = true;
export const RELEASE_0_1_3 = true;
export const RELEASE_0_1_4 = true;
/** What runs here, the stranger's clone that shows it, and the redesign. */
export const RELEASE_0_1_5 = true;
/** What it changed, agents that tap you, the command list and the update note. Off until v0.1.6 is out. */
export const RELEASE_0_1_6 = false;

const asked = typeof location !== "undefined" && new URLSearchParams(location.search).has("next");
/** Whether this page shows what 0.1.3 adds: released, or previewed with ?next. */
export const SHOW_0_1_3 = RELEASE_0_1_3 || asked;
/** Whether this page shows what 0.1.4 adds: released, or previewed with ?next. */
export const SHOW_0_1_4 = RELEASE_0_1_4 || asked;
/** Whether this page shows what 0.1.5 adds: released, or previewed with ?next. */
export const SHOW_0_1_5 = RELEASE_0_1_5 || asked;
/** Whether this page shows what 0.1.6 adds: released, or previewed with ?next. */
export const SHOW_0_1_6 = RELEASE_0_1_6 || asked;
