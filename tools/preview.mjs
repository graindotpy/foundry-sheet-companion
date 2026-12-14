/**
 * Dev preview: serves web/ and a canned character so the sheet can be opened in a browser without Foundry.
 *   npm run preview   then open http://127.0.0.1:8123/local.html?preview=1
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractSheet } from "../web/bridge/extract.mjs";
import { fakeActor, fakeEnv } from "../tests/fixtures/fake-actor.mjs";

const WEB = resolve(fileURLToPath(new URL("../web", import.meta.url)));
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const port = Number(process.env.PORT ?? 8123);

createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if ( path === "/fixture.json" ) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(extractSheet(fakeActor(), fakeEnv())));
  }
  const file = normalize(join(WEB, path === "/" ? "local.html" : path));
  if ( !file.startsWith(WEB) ) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(port, "127.0.0.1", () => console.log(`preview on http://127.0.0.1:${port}/local.html?preview=1`));
