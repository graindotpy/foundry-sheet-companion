/** Keeps page errors for the debug log (More, Show debug log), so a problem at the table can be reported. */
export function captureLog(host) {
  if ( globalThis.__sheetCompanionLog ) return;
  globalThis.__sheetCompanionLog = true;
  const stamp = () => new Date().toISOString().slice(11, 19);
  const text = value => {
    if ( value instanceof Error ) return value.stack || value.message;
    if ( typeof value === "string" ) return value;
    try { return JSON.stringify(value); } catch { return String(value); }
  };
  const write = (level, parts) => {
    try { host.log(`${stamp()} ${level} ${parts.map(text).join(" ").slice(0, 1500)}`); } catch { /* never throw from logging */ }
  };
  for ( const level of ["error", "warn"] ) {
    const original = console[level].bind(console);
    console[level] = (...args) => { write(level, args); original(...args); };
  }
  globalThis.addEventListener("error", event => write("error", [event.error ?? event.message]));
  globalThis.addEventListener("unhandledrejection", event => write("error", ["Unhandled promise rejection:", event.reason]));
  write("info", [`Sheet Companion started on ${location.pathname}`]);
}
