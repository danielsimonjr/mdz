/** Order matters: try `$$display$$` before single-`$` so we don't
 *  greedy-match `$$` as two adjacent inline spans. */
export const DISPLAY_MATH = /\$\$([\s\S]+?)\$\$/g;
export const INLINE_MATH = /(?<!\$)\$([^\n$]+?)\$(?!\$)/g;

// Non-global so repeated tests are independent of RegExp.lastIndex.
export const HAS_MATH = new RegExp(DISPLAY_MATH.source + "|" + INLINE_MATH.source);
