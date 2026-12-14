/** The game address as typed on a phone, tidied into the game's base URL. Pure. */

/**
 * "foundry.example.com/game" -> "https://foundry.example.com"; "192.168.1.5:30000" -> "http://192.168.1.5:30000".
 * A bare host gets https, unless it is an IP address, localhost or names a port, which are almost always plain http.
 * @returns {string} The base URL without a trailing slash, or "" when the input can't be an address.
 */
export function normaliseAddress(input) {
  let text = String(input ?? "").trim();
  if ( !text || /\s/.test(text) ) return "";
  if ( !/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ) {
    const host = text.split("/")[0];
    const plain = /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(host) || /^localhost(:\d+)?$/i.test(host) || /:\d+$/.test(host);
    text = `${plain ? "http" : "https"}://${text}`;
  }
  let url;
  try { url = new URL(text); } catch { return ""; }
  if ( !["http:", "https:"].includes(url.protocol) || !url.hostname.includes(".") && (url.hostname !== "localhost") ) return "";
  const path = url.pathname.replace(/\/(game|join|auth|setup|players)?\/?$/i, "");
  return `${url.protocol}//${url.host}${path}`;
}
