/** A read-only bridge over a saved RawSheet: the last-known sheet shown while the game loads, and the dev preview. */
export class SnapshotBridge {
  constructor(sheet, { status = "snapshot" } = {}) {
    this.sheet = sheet ?? null;
    this.status = status;
    this.rolls = [];
    this.encounter = null;
    this._subs = new Set();
  }

  subscribe(fn) {
    this._subs.add(fn);
    return () => this._subs.delete(fn);
  }

  setStatus(status) {
    this.status = status;
    for ( const fn of [...this._subs] ) fn({ type: "status", status });
  }

  async act() {
    const error = "Still connecting to the game.";
    for ( const fn of [...this._subs] ) fn({ type: "toast", message: error, level: "warn" });
    return { ok: false, error };
  }
}
