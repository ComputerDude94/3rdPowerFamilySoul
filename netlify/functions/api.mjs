// Admin back end for 3rd Power Family Soul.
//   POST /api/login        {password}            -> {token}
//   GET  /api/content                              -> saved edits (public, small JSON)
//   PUT  /api/content      (auth)                  -> save edits
//   DELETE /api/content    (auth)                  -> revert to the original site content
//   POST /api/upload       (auth, raw image body)  -> {src}
//   GET  /api/img/<id>                             -> photo
//   DELETE /api/img/<id>   (auth)                  -> remove a photo
//   GET  /api/overrides.js                         -> small script the public site loads to apply edits
// Setup: one Netlify environment variable, ADMIN_PASSWORD (you choose, 10+ characters; "Functions" scope). SESSION_SECRET is optional extra hardening.
import { createHmac, createHash, timingSafeEqual, randomBytes } from "node:crypto";

export const config = { path: ["/api/login", "/api/content", "/api/upload", "/api/img/*", "/api/overrides.js"] };

const SEC = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin" };
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SEC, ...extra } });

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const validDate = (s) => { if (typeof s !== "string" || !DATE.test(s)) return false; const d = new Date(s + "T12:00:00Z"); return !isNaN(d) && d.toISOString().slice(0, 10) === s; };
const clip = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n) : "");

// ---- turn whatever the admin page sends into a clean, safe record ----
export function sanitize(input) {
  const out = {};
  if (Array.isArray(input.shows)) {
    out.shows = input.shows.slice(0, 300).map((s) => {
      if (!s || !validDate(s.date)) throw new Error("A show has an invalid date.");
      const venue = clip(s.venue, 80); if (!venue) throw new Error("Every show needs a venue name.");
      const start = TIME.test(s.start || "") ? s.start : "", end = TIME.test(s.end || "") ? s.end : "";
      return { date: s.date, start, end, time: clip(s.time, 60), venue, city: clip(s.city, 60), address: clip(s.address, 120), note: clip(s.note, 120) };
    });
  }
  if (Array.isArray(input.bookedDates)) {
    const set = new Set();
    for (const d of input.bookedDates.slice(0, 600)) { if (!validDate(d)) throw new Error("A blocked date is invalid."); set.add(d); }
    out.bookedDates = [...set].sort();
  }
  if (Array.isArray(input.photos)) {
    out.photos = input.photos.slice(0, 40).map((p) => {
      const src = typeof p?.src === "string" ? p.src : "";
      if (!/^(images\/[A-Za-z0-9._-]+|\/api\/img\/[A-Za-z0-9_-]{8,64})$/.test(src)) throw new Error("A photo has an invalid address.");
      const ph = { src, alt: clip(p.alt, 200) || "3rd Power Family Soul" };
      if (Number.isInteger(p.w) && Number.isInteger(p.h) && p.w > 0 && p.h > 0 && p.w < 10000 && p.h < 10000) { ph.w = p.w; ph.h = p.h; }
      return ph;
    });
  }
  if (Array.isArray(input.videos)) {
    out.videos = input.videos.slice(0, 3).map((v) => {
      if (!/^[A-Za-z0-9_-]{11}$/.test(v?.id || "")) throw new Error("A video link is not a valid YouTube video.");
      return { id: v.id, title: clip(v.title, 80) || "3rd Power Family Soul" };
    });
  }
  return out;
}

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const unb64 = (s) => Buffer.from(s, "base64url");
const sig = (secret, data) => createHmac("sha256", secret).update(data).digest();
const sameStr = (a, b) => { const x = createHash("sha256").update(String(a)).digest(), y = createHash("sha256").update(String(b)).digest(); return timingSafeEqual(x, y); };

// magic bytes -> content type (so only real JPEG/PNG/WebP files are ever stored or served)
export function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 12 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

export function createHandler({ getStore, env, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const password = () => env("ADMIN_PASSWORD") || "";
  const secret = () => "tp-admin-v1|" + (env("SESSION_SECRET") || "") + "|" + password();
  const configured = () => password().length >= 10;
  const makeToken = () => { const p = b64(JSON.stringify({ exp: now() + 12 * 3600 * 1000, n: b64(randomBytes(6)) })); return p + "." + b64(sig(secret(), p)); };
  const authed = (req) => {
    if (!configured()) return false;
    const t = (req.headers.get("authorization") || "").replace(/^Bearer /, ""); const [p, s] = t.split(".");
    if (!p || !s) return false;
    try { if (!sameStr(b64(sig(secret(), p)), s)) return false; return JSON.parse(unb64(p).toString()).exp > now(); } catch { return false; }
  };

  return async function handle(req) {
    const url = new URL(req.url); const path = url.pathname; const m = req.method;
    const content = getStore("content"); const imgs = getStore("images"); const auth = getStore("auth");

    // ---- public: the small script that applies saved edits on the live site ----
    if (path === "/api/overrides.js" && m === "GET") {
      let c = null; try { c = await content.get("site", { type: "json" }); } catch { c = null; }
      const body = c && Object.keys(c).length ? `Object.assign(window.BAND,${JSON.stringify(c).replace(/</g, "\\u003c")});` : "";
      return new Response(body, { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=20, stale-while-revalidate=120", ...SEC } });
    }
    if (path === "/api/content" && m === "GET") {
      let c = null; try { c = await content.get("site", { type: "json" }); } catch { c = null; }
      return json(c || {}, 200, { "cache-control": "no-store" });
    }
    if (path.startsWith("/api/img/") && m === "GET") {
      const id = path.slice(9); if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return new Response("Not found", { status: 404, headers: SEC });
      const e = await imgs.getWithMetadata(id, { type: "arrayBuffer" }); if (!e) return new Response("Not found", { status: 404, headers: SEC });
      return new Response(e.data, { headers: { "content-type": e.metadata?.type || "image/jpeg", "cache-control": "public, max-age=31536000, immutable", "content-security-policy": "default-src 'none'; sandbox", ...SEC } });
    }

    // ---- login ----
    if (path === "/api/login" && m === "POST") {
      if (!configured()) return json({ error: "not_configured", message: "The admin password has not been set up yet." }, 503);
      const ip = req.headers.get("x-nf-client-connection-ip") || req.headers.get("x-forwarded-for") || "unknown";
      const key = "f-" + createHash("sha256").update(ip).digest("hex").slice(0, 24);
      let rec = null; try { rec = await auth.get(key, { type: "json", consistency: "strong" }); } catch { rec = null; }
      if (rec && rec.until > now()) return json({ error: "locked", message: "Too many tries. Please wait 15 minutes and try again." }, 429);
      let body = {}; try { body = await req.json(); } catch { /* ignore */ }
      await sleep(600);
      if (typeof body.password === "string" && sameStr(body.password, password())) { try { await auth.delete(key); } catch { /* ignore */ } return json({ token: makeToken(), expiresInHours: 12 }); }
      const fresh = !rec || (rec.until && rec.until <= now()) || now() - (rec.t || 0) > 15 * 60 * 1000;
      const n = fresh ? 1 : rec.n + 1;
      try { await auth.setJSON(key, n >= 8 ? { n, t: fresh ? now() : rec.t, until: now() + 15 * 60 * 1000 } : { n, t: fresh ? now() : rec.t, until: 0 }); } catch { /* ignore */ }
      return json({ error: "bad_password", message: "That password isn't right." }, 401);
    }

    // ---- everything below needs a valid login ----
    const needsAuth = (path === "/api/content" && (m === "PUT" || m === "DELETE")) || (path === "/api/upload" && m === "POST") || (path.startsWith("/api/img/") && m === "DELETE");
    if (needsAuth && !authed(req)) return json({ error: "unauthorized", message: "Please sign in again." }, 401);

    if (path === "/api/content" && m === "PUT") {
      let body; try { body = await req.json(); } catch { return json({ error: "bad_request", message: "Could not read that." }, 400); }
      let clean; try { clean = sanitize(body || {}); } catch (e) { return json({ error: "invalid", message: e.message }, 400); }
      await content.setJSON("site", clean); return json({ ok: true, saved: Object.keys(clean) });
    }
    if (path === "/api/content" && m === "DELETE") { await content.delete("site"); return json({ ok: true }); }
    if (path === "/api/upload" && m === "POST") {
      const buf = Buffer.from(await req.arrayBuffer());
      if (buf.length > 4 * 1024 * 1024) return json({ error: "too_big", message: "That photo is too large (4 MB max)." }, 413);
      const type = sniffImage(buf); if (!type) return json({ error: "bad_type", message: "Please upload a JPG, PNG or WebP photo." }, 415);
      const id = b64(randomBytes(12)); await imgs.set(id, buf, { metadata: { type } });
      return json({ src: "/api/img/" + id, type, bytes: buf.length });
    }
    if (path.startsWith("/api/img/") && m === "DELETE") {
      const id = path.slice(9); if (/^[A-Za-z0-9_-]{8,64}$/.test(id)) await imgs.delete(id); return json({ ok: true });
    }
    return json({ error: "not_found" }, 404);
  };
}

// ---- production entry: Netlify supplies the storage ----
export default async (req) => {
  const isScript = new URL(req.url).pathname === "/api/overrides.js";
  try {
    const { getStore } = await import("@netlify/blobs");
    const handler = createHandler({ getStore: (name) => getStore({ name, consistency: "strong" }), env: (k) => Netlify.env.get(k) });
    return await handler(req);
  } catch (err) {
    console.error("admin api error:", err && err.message);
    if (isScript) return new Response("", { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" } });
    return json({ error: "server", message: "Something went wrong on the server. Please try again." }, 500);
  }
};
