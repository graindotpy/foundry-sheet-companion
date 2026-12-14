/** Pure text helpers. */

/** A bonus with its sign: 3 -> "+3", -1 -> "-1", 0 -> "+0". */
export function signed(n) {
  const v = Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 0;
  return v < 0 ? String(v) : `+${v}`;
}

/** 1 -> "1st", 2 -> "2nd", 3 -> "3rd", 4 -> "4th", 11 -> "11th". */
export function ordinal(n) {
  const v = Math.trunc(Number(n)) || 0;
  const tens = v % 100;
  if ( (tens >= 11) && (tens <= 13) ) return `${v}th`;
  return `${v}${["th", "st", "nd", "rd"][v % 10] ?? "th"}`;
}

/** Text for an element: escapes &, <, >, " and '. */
export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Clamp to a whole number between lo and hi. */
export function clampInt(n, lo, hi) {
  const v = Math.round(Number(n));
  if ( !Number.isFinite(v) ) return lo;
  return Math.min(hi, Math.max(lo, v));
}
