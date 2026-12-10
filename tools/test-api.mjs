// Run: node tools/test-api.mjs   (checks the admin back end with an in-memory store)
import assert from "node:assert/strict";
import { createHandler, sanitize, sniffImage } from "../netlify/functions/api.mjs";

export function memoryStores() {
  const all = {};
  return (name) => {
    const m = (all[name] ||= new Map());
    return {
      async get(k, o = {}) { const v = m.get(k); if (!v) return null; return o.type === "json" ? JSON.parse(v.data) : v.data; },
      async getWithMetadata(k) { const v = m.get(k); return v ? { data: v.data, metadata: v.metadata } : null; },
      async set(k, d, o = {}) { m.set(k, { data: d, metadata: o.metadata }); },
      async setJSON(k, v) { m.set(k, { data: JSON.stringify(v) }); },
      async delete(k) { m.delete(k); },
      async list() { return { blobs: [...m.keys()].map((key) => ({ key })) }; },
    };
  };
}
const ENV = { ADMIN_PASSWORD: "correct-horse-battery", SESSION_SECRET: "x".repeat(32) };
let clock = 1_000_000;
let lastGeo = ""; const fakeFetch = async (u) => { lastGeo = u; return new Response(JSON.stringify([{ display_name: "917, South Prince Street, Lancaster, Pennsylvania, 17603, United States", address: { house_number: "917", road: "South Prince Street", city: "Lancaster", state: "Pennsylvania", "ISO3166-2-lvl4": "US-PA", postcode: "17603" } }, { display_name: "Prince St", address: { road: "Prince Street", city: "Lancaster", "ISO3166-2-lvl4": "US-PA" } }]), { status: 200 }); };
const mk = (env = ENV) => createHandler({ getStore: memoryStores(), env: (k) => env[k], now: () => clock, sleep: async () => {}, fetchImpl: fakeFetch });
const call = (h, method, path, { body, token, raw, ip } = {}) =>
  h(new Request("https://x.test" + path, { method, headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(ip ? { "x-nf-client-connection-ip": ip } : {}), ...(body && !raw ? { "content-type": "application/json" } : {}) }, body: raw ? body : body ? JSON.stringify(body) : undefined }));
const login = async (h, pw = ENV.ADMIN_PASSWORD, ip = "1.1.1.1") => call(h, "POST", "/api/login", { body: { password: pw }, ip });
let n = 0; const ok = (name) => console.log("  ✓", name, ++n);

const h = mk();
// --- login ---
assert.equal((await login(h, "wrong")).status, 401); ok("wrong password rejected");
const good = await login(h); assert.equal(good.status, 200); const { token } = await good.json(); assert.ok(token); ok("correct password gives a token");
assert.equal((await login(mk({}), "anything")).status, 503); ok("login disabled until a password is set");
assert.equal((await login(mk({ ADMIN_PASSWORD: "short" }), "short")).status, 503); ok("too-short password refused");
const only = mk({ ADMIN_PASSWORD: "just-the-password-1" }); const t1 = await (await login(only, "just-the-password-1")).json(); assert.ok(t1.token); assert.equal((await call(only, "PUT", "/api/content", { body: { shows: [] }, token: t1.token })).status, 200); ok("works with only ADMIN_PASSWORD set (no second secret)");
// --- lockout after repeated failures ---
const hl = mk(); for (let i = 0; i < 8; i++) await login(hl, "nope", "9.9.9.9");
assert.equal((await login(hl, ENV.ADMIN_PASSWORD, "9.9.9.9")).status, 429); ok("locks out after 8 wrong tries");
assert.equal((await login(hl, ENV.ADMIN_PASSWORD, "8.8.8.8")).status, 200); ok("lockout is per visitor");
clock += 16 * 60 * 1000; assert.equal((await login(hl, ENV.ADMIN_PASSWORD, "9.9.9.9")).status, 200); ok("lockout expires");
clock = 1_000_000;
// --- auth required to change anything ---
const show = { date: "2027-02-12", start: "20:30", end: "23:00", venue: "Stoner Grille", city: "Lancaster, PA" };
assert.equal((await call(h, "PUT", "/api/content", { body: { shows: [show] } })).status, 401); ok("saving without login refused");
assert.equal((await call(h, "PUT", "/api/content", { body: { shows: [show] }, token: "abc.def" })).status, 401); ok("forged token refused");
const tampered = token.split(".")[0] + "." + "A".repeat(43); assert.equal((await call(h, "PUT", "/api/content", { body: {}, token: tampered })).status, 401); ok("tampered token refused");
clock += 13 * 3600 * 1000; assert.equal((await call(h, "PUT", "/api/content", { body: { shows: [show] }, token })).status, 401); ok("expired token refused (12 h)"); clock = 1_000_000;
const other = mk({ ADMIN_PASSWORD: "a-different-password", SESSION_SECRET: "x".repeat(32) }); assert.equal((await call(other, "PUT", "/api/content", { body: {}, token })).status, 401); ok("changing the password signs everyone out");
// --- save & read ---
assert.equal((await call(h, "PUT", "/api/content", { body: { shows: [show], bookedDates: ["2027-03-01", "2027-03-01"], videos: [{ id: "QvDGFPohmMw", title: "Clean Up Woman" }] }, token })).status, 200); ok("saves shows/booked/videos");
const pub = await (await call(h, "GET", "/api/content")).json(); assert.equal(pub.shows[0].venue, "Stoner Grille"); assert.deepEqual(pub.bookedDates, ["2027-03-01"]); ok("public can read saved edits; duplicates removed");
const js = await (await call(h, "GET", "/api/overrides.js")).text(); assert.match(js, /^Object\.assign\(window\.BAND,/); ok("overrides.js applies edits");
assert.equal(await (await call(mk(), "GET", "/api/overrides.js")).text(), ""); ok("overrides.js is empty when nothing saved");
// --- validation / injection ---
for (const bad of [{ shows: [{ date: "2027-13-45", venue: "x" }] }, { shows: [{ date: "2027-02-12", venue: "" }] }, { bookedDates: ["tomorrow"] }, { photos: [{ src: "javascript:alert(1)" }] }, { photos: [{ src: "//evil.com/x.jpg" }] }, { videos: [{ id: "short" }] }])
  assert.equal((await call(h, "PUT", "/api/content", { body: bad, token })).status, 400);
ok("bad dates, empty venue, evil photo links and bad video ids rejected");
await call(h, "PUT", "/api/content", { body: { shows: [{ date: "2027-02-12", venue: '</script><img src=x onerror=alert(1)>' }] }, token });
assert.ok(!(await (await call(h, "GET", "/api/overrides.js")).text()).includes("</script>")); ok("</script> can't break out of overrides.js");
// --- photos ---
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]);
assert.equal((await call(h, "POST", "/api/upload", { body: jpeg, raw: true })).status, 401); ok("upload without login refused");
assert.equal((await call(h, "POST", "/api/upload", { body: Buffer.from("<svg onload=alert(1)>"), raw: true, token })).status, 415); ok("SVG/HTML 'photos' refused");
assert.equal((await call(h, "POST", "/api/upload", { body: Buffer.alloc(5 * 1024 * 1024, 0xff), raw: true, token })).status, 413); ok("oversized photo refused");
const up = await call(h, "POST", "/api/upload", { body: jpeg, raw: true, token }); assert.equal(up.status, 200); const { src } = await up.json(); ok("real JPEG accepted");
const got = await call(h, "GET", src); assert.equal(got.status, 200); assert.equal(got.headers.get("content-type"), "image/jpeg"); assert.match(got.headers.get("content-security-policy"), /sandbox/); ok("photo is served with safe headers");
assert.equal((await call(h, "GET", "/api/img/not-there123")).status, 404); ok("missing photo gives 404");
assert.equal((await call(h, "PUT", "/api/content", { body: { photos: [{ src, alt: "Live", w: 1200, h: 800 }, { src: "images/band-wall.jpg" }] }, token })).status, 200); ok("uploaded + built-in photos can be saved");
assert.equal((await call(h, "DELETE", src, { token })).status, 200); assert.equal((await call(h, "GET", src)).status, 404); ok("photo can be deleted");
assert.equal((await call(h, "DELETE", "/api/content", { token })).status, 200); assert.deepEqual(await (await call(h, "GET", "/api/content")).json(), {}); ok("revert to original works");
assert.equal(sniffImage(Buffer.from("GIF89a-------------")), null); ok("only JPG/PNG/WebP recognised");

// ---- booking requests ----
const hb = mk(); const tk = (await (await login(hb)).json()).token;
const req1 = { name: "Pat Smith", email: "pat@example.com", phone: "717-555-0100", date: "2027-06-12", type: "Weddings & Receptions", venue: "Barn", time: "7pm", message: "<b>Hi</b> we love funk" };
assert.equal((await call(hb, "POST", "/api/booking", { body: req1, ip: "9.9.9.1" })).status, 200); ok("public booking request accepted");
assert.equal((await call(hb, "POST", "/api/booking", { body: { ...req1, email: "nope" }, ip: "9.9.9.2" })).status, 400); ok("bad email refused");
assert.equal((await call(hb, "POST", "/api/booking", { body: { ...req1, date: "2027-02-31" }, ip: "9.9.9.2" })).status, 400); ok("impossible date refused");
assert.equal((await call(hb, "POST", "/api/booking", { body: { ...req1, name: "" }, ip: "9.9.9.2" })).status, 400); ok("missing name refused");
assert.equal((await call(hb, "POST", "/api/booking", { body: { ...req1, _honey: "x" }, ip: "9.9.9.3" })).status, 200); ok("spam trap pretends to succeed");
assert.equal((await call(hb, "GET", "/api/bookings")).status, 401); ok("list needs login");
assert.equal((await call(hb, "PATCH", "/api/bookings/abcdefgh1", { body: { status: "confirmed" } })).status, 401); ok("confirming needs login");
let list = (await (await call(hb, "GET", "/api/bookings", { token: tk })).json()).bookings;
assert.equal(list.length, 1); assert.equal(list[0].status, "new"); assert.equal(list[0].message, "<b>Hi</b> we love funk"); ok("only the real request was stored (stored as plain text)");
const bid = list[0].id;
let r = await (await call(hb, "PATCH", "/api/bookings/" + bid, { body: { status: "confirmed" }, token: tk })).json();
assert.deepEqual(r.bookedDates, ["2027-06-12"]); assert.deepEqual((await (await call(hb, "GET", "/api/content")).json()).bookedDates, ["2027-06-12"]); ok("confirming blocks the date on the site");
assert.equal((await (await call(hb, "GET", "/api/overrides.js")).text()).includes("2027-06-12"), true); ok("public script carries the booked date");
r = await (await call(hb, "PATCH", "/api/bookings/" + bid, { body: { status: "declined" }, token: tk })).json();
assert.deepEqual(r.bookedDates, []); ok("declining reopens the date");
assert.equal((await call(hb, "PATCH", "/api/bookings/" + bid, { body: { status: "bogus" }, token: tk })).status, 400); ok("unknown status refused");
await call(hb, "PATCH", "/api/bookings/" + bid, { body: { status: "confirmed" }, token: tk });
assert.equal((await call(hb, "DELETE", "/api/bookings/" + bid, { token: tk })).status, 200);
assert.deepEqual((await (await call(hb, "GET", "/api/content")).json()).bookedDates, []); assert.equal((await (await call(hb, "GET", "/api/bookings", { token: tk })).json()).bookings.length, 0); ok("deleting a confirmed request frees its date");
assert.equal((await call(hb, "PATCH", "/api/bookings/nothere-123", { body: { status: "new" }, token: tk })).status, 404); ok("missing request gives 404");
for (let i = 0; i < 5; i++) await call(hb, "POST", "/api/booking", { body: req1, ip: "7.7.7.7" });
assert.equal((await call(hb, "POST", "/api/booking", { body: req1, ip: "7.7.7.7" })).status, 429); ok("one connection can't flood requests (limit 5/hour)");

// ---- address check ----
assert.equal((await call(hb, "GET", "/api/verify-address?q=917+S+Prince+St+Lancaster")).status, 401); ok("address check needs login");
assert.equal((await call(hb, "GET", "/api/verify-address?q=ab", { token: tk })).status, 400); ok("too-short address refused");
const va = await (await call(hb, "GET", "/api/verify-address?q=" + encodeURIComponent("917 S Prince St, Lancaster PA"), { token: tk })).json();
assert.equal(va.results[0].address, "917 South Prince Street, Lancaster, PA 17603"); assert.equal(va.results[0].exact, true); assert.equal(va.results[1].exact, false); assert.match(lastGeo, /^https:\/\/nominatim\.openstreetmap\.org\//); ok("address lookup returns a clean, labelled suggestion");
const hf = createHandler({ getStore: memoryStores(), env: (k) => ENV[k], now: () => clock, sleep: async () => {}, fetchImpl: async () => { throw new Error("down"); } }); const tf = (await (await login(hf)).json()).token;
assert.equal((await call(hf, "GET", "/api/verify-address?q=917+S+Prince+St", { token: tf })).status, 502); ok("lookup outage gives a friendly error, not a crash");
console.log(`\nAll ${n} checks passed.`);
