// Local preview of the site + admin: node tools/dev-admin.mjs   (http://localhost:8788, test password: test-password-123)
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { createHandler } from "../netlify/functions/api.mjs"; import { memoryStores } from "./test-api.mjs";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const env = { ADMIN_PASSWORD: process.env.ADMIN_PASSWORD ?? "test-password-123", SESSION_SECRET: "dev-secret-0123456789abcdef" };
const handle = createHandler({ getStore: memoryStores(), env: (k) => env[k], sleep: async () => {}, fetchImpl: process.env.FAKE_GEO ? async (u) => new Response(JSON.stringify(/prince/i.test(decodeURIComponent(u)) ? [{ display_name: "x", address: { house_number: "917", road: "South Prince Street", city: "Lancaster", "ISO3166-2-lvl4": "US-PA", postcode: "17603" } }] : []), { status: 200 }) : undefined });
const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain", ".xml": "application/xml" };
http.createServer(async (q, s) => {
  const u = new URL(q.url, "http://localhost:8788");
  if (u.pathname.startsWith("/api/")) {
    const chunks = []; for await (const c of q) chunks.push(c); const body = Buffer.concat(chunks);
    const r = await handle(new Request(u, { method: q.method, headers: q.headers, body: ["GET", "HEAD"].includes(q.method) ? undefined : body }));
    s.writeHead(r.status, Object.fromEntries(r.headers)); return s.end(Buffer.from(await r.arrayBuffer()));
  }
  let p = u.pathname.endsWith("/") ? u.pathname + "index.html" : u.pathname; const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end("not found"); }
  s.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream", "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://i.ytimg.com; frame-src https://www.youtube-nocookie.com; connect-src 'self' https:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" }); fs.createReadStream(f).pipe(s);
}).listen(8788, () => console.log("dev admin on http://localhost:8788"));
