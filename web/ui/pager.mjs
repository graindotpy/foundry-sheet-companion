/** Swipe-between-pages maths, kept pure so it can be tested. The pager itself is CSS scroll snapping. */

/** Which page is showing for a horizontal scroll position. */
export function pageIndexAt(scrollLeft, width, count) {
  if ( !(width > 0) || !(count > 0) ) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(scrollLeft / width)));
}

/** The page to open: the remembered one if it still exists, else the first. */
export function startIndex(pageIds, rememberedId) {
  const i = pageIds.indexOf(rememberedId);
  return i < 0 ? 0 : i;
}
