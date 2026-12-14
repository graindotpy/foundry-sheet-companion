// Syntax-check every script in web/ (CI runs this; there is no build step to catch a typo).
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
const files = [];
const walk = dir => { for ( const f of readdirSync(dir) ) { const p = join(dir, f); statSync(p).isDirectory() ? walk(p) : /\.(mjs|js)$/.test(f) && files.push(p); } };
walk("web"); walk("tools"); walk("tests");
let bad = 0;
for ( const f of files ) { const r = spawnSync(process.execPath, ["--check", f], { stdio: "inherit" }); if ( r.status !== 0 ) bad++; }
console.log(`${files.length - bad}/${files.length} files parse`);
process.exit(bad ? 1 : 0);
