(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const pretty = (k) => { const [y, m, d] = k.split("-").map(Number); const dt = new Date(y, m - 1, d); return `${DAY[dt.getDay()]}, ${MON[m - 1]} ${d}, ${y}`; };
  const fmt12 = (t) => { const [h, m] = t.split(":").map(Number); return { t: `${h % 12 || 12}:${String(m).padStart(2, "0")}`, ap: h >= 12 ? "PM" : "AM" }; };
  const range = (a, b) => { if (!a) return ""; const x = fmt12(a); if (!b) return `${x.t} ${x.ap}`; const y = fmt12(b); return x.ap === y.ap ? `${x.t} – ${y.t} ${y.ap}` : `${x.t} ${x.ap} – ${y.t} ${y.ap}`; };
  const ytId = (v) => { v = (v || "").trim(); if (/^[\w-]{11}$/.test(v)) return v; const m = v.match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/)([\w-]{11})/); return m ? m[1] : ""; };
  let token = sessionStorage.getItem("tp_token") || "", data = null, dirty = false, editingIdx = -1; const removedUploads = [];

  // ---------- helpers ----------
  async function api(method, path, body, raw) {
    const res = await fetch(path, { method, headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(body && !raw ? { "content-type": "application/json" } : {}) }, body: raw ? body : body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await res.json(); } catch { /* not json */ }
    if (res.status === 401 && token) { signOut("Your session ended. Please sign in again."); throw new Error("expired"); }
    if (!res.ok) { const e = new Error(j.message || "Something went wrong (" + res.status + ")."); e.code = j.error; e.status = res.status; throw e; }
    return j;
  }
  function setDirty(v) { dirty = v; $("savebar").hidden = !v && !$("save-msg").dataset.keep; if (v) { $("save-msg").textContent = "You have unsaved changes."; $("save-msg").dataset.keep = ""; $("save").disabled = false; } }
  const loadScript = (src) => new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

  // ---------- sign in / out ----------
  function show(which) { $("login").hidden = which !== "login"; $("editor").hidden = which !== "editor"; if (which !== "editor") $("savebar").hidden = true; }
  function signOut(msg) { token = ""; sessionStorage.removeItem("tp_token"); data = null; requests = []; setDirty(false); show("login"); $("login-msg").className = "msg" + (msg ? " bad" : ""); $("login-msg").textContent = msg || ""; $("pw").value = ""; $("pw").focus(); }
  $("pw-toggle").addEventListener("click", () => { const t = $("pw").type === "password"; $("pw").type = t ? "text" : "password"; $("pw-toggle").textContent = t ? "Hide" : "Show"; });
  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const b = $("login-btn"); b.disabled = true; $("login-msg").className = "msg"; $("login-msg").textContent = "Signing in…";
    try { const r = await api("POST", "/api/login", { password: $("pw").value }); token = r.token; sessionStorage.setItem("tp_token", token); $("pw").value = ""; await start(); }
    catch (err) {
      $("login-msg").className = "msg bad"; $("login-msg").textContent = err.message;
      if (err.code === "not_configured") { $("setup-help").hidden = false; $("setup-help").innerHTML = "<strong>One-time setup needed:</strong> in Netlify, open this site → <em>Site configuration → Environment variables</em> and add <code>ADMIN_PASSWORD</code> (a password you choose, at least 10 characters) with the <em>Functions</em> scope ticked. Then trigger a new deploy and refresh this page."; }
    } finally { b.disabled = false; }
  });
  $("logout").addEventListener("click", () => { if (dirty && !confirm("You have unsaved changes. Sign out anyway?")) return; signOut(""); });

  // ---------- load ----------
  async function start() {
    show("editor");
    try { await loadScript("/data.js?x=" + Date.now()); } catch { /* fall back to empty */ }
    const base = window.BAND || {}; let saved = {}; try { saved = await api("GET", "/api/content"); } catch (e) { if (e.message === "expired") return; }
    const pick = (k, d) => (Array.isArray(saved[k]) ? saved[k] : d);
    data = JSON.parse(JSON.stringify({ shows: pick("shows", base.shows || []), bookedDates: pick("bookedDates", base.bookedDates || []), photos: pick("photos", base.photos || []), videos: pick("videos", base.videos || []) }));
    data.shows.forEach((s) => { s.start = s.start || ""; s.end = s.end || ""; s.city = s.city || ""; s.address = s.address || ""; s.note = s.note || ""; });
    renderAll(); setDirty(false); $("savebar").hidden = true; loadRequests();
  }

  // ---------- booking requests ----------
  let requests = [];
  async function loadRequests() { try { requests = (await api("GET", "/api/bookings")).bookings || []; $("rq-msg").textContent = ""; } catch (e) { if (e.message === "expired") return; $("rq-msg").className = "msg bad"; $("rq-msg").textContent = "Couldn't load requests: " + e.message; } renderRequests(); }
  const CLASH = (r) => (data ? data.shows.filter((s) => s.date === r.date).map((s) => s.venue) : []);
  function reqRow(r) {
    const clash = CLASH(r), taken = r.status !== "confirmed" && data && data.bookedDates.includes(r.date);
    const warn = r.status === "confirmed" ? "" : clash.length ? `<p class="warn">⚠ You already play ${esc(clash.join(", "))} on this date.</p>` : taken ? `<p class="warn">⚠ This date is already marked booked.</p>` : "";
    const facts = [["Event", [r.type, r.venue].filter(Boolean).join(" · "), r.venue], ["Start & length", r.time], ["Phone", r.phone ? `<a href="tel:${esc(r.phone.replace(/[^\d+]/g, ""))}">${esc(r.phone)}</a>` : ""]].filter((f) => f[1]).map((f) => `<span><b>${f[0]}:</b> ${f[0] === "Phone" ? f[1] : esc(f[1])}${f[2] ? ` <a href="${esc(mapsUrl(f[2]))}" target="_blank" rel="noopener">Map ↗</a>` : ""}</span>`).join("");
    const btns = r.status === "confirmed" ? `<button type="button" class="ghost" data-rq="new" data-id="${esc(r.id)}">Reopen date</button>` : `<button type="button" class="btn" data-rq="confirmed" data-id="${esc(r.id)}">Confirm &amp; block date</button>${r.status === "declined" ? "" : `<button type="button" class="ghost" data-rq="declined" data-id="${esc(r.id)}">Decline</button>`}`;
    const subj = encodeURIComponent("Your booking request: " + pretty(r.date));
    return `<li class="req st-${esc(r.status)}"><div class="req-top"><div><strong>${esc(r.name)}</strong> <span class="pill ${esc(r.status)}">${r.status === "new" ? "New" : r.status === "confirmed" ? "Confirmed" : "Declined"}</span><div class="req-date">${esc(pretty(r.date))}</div></div><small>Received ${esc(new Date(r.created).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }))}</small></div><div class="req-facts">${facts}</div>${r.message ? `<p class="req-msg">${esc(r.message)}</p>` : ""}${warn}<div class="row-actions">${btns}<a class="ghost linkbtn" href="mailto:${esc(r.email)}?subject=${subj}">Reply by email</a><button type="button" class="ghost danger" data-rq-del="${esc(r.id)}" aria-label="Delete request from ${esc(r.name)}">Delete</button></div></li>`;
  }
  function renderRequests() {
    const order = { new: 0, confirmed: 1, declined: 2 }; const L = requests.slice().sort((a, b) => order[a.status] - order[b.status] || b.created - a.created);
    $("rq-list").innerHTML = L.map(reqRow).join(""); $("rq-empty").hidden = L.length > 0;
    const n = requests.filter((r) => r.status === "new").length; $("rq-badge").hidden = !n; $("rq-badge").textContent = n; $("rq-count").textContent = L.length ? `(${L.length})` : "";
  }
  $("p-requests").addEventListener("click", async (e) => {
    const st = e.target.closest("[data-rq]"), del = e.target.closest("[data-rq-del]"); const msg = $("rq-msg"); msg.className = "msg";
    try {
      if (st) {
        const r = requests.find((x) => x.id === st.dataset.id); st.disabled = true;
        const out = await api("PATCH", "/api/bookings/" + encodeURIComponent(st.dataset.id), { status: st.dataset.rq });
        r.status = out.booking.status; if (data && out.bookedDates) { data.bookedDates = out.bookedDates.slice(); renderDates(); }
        msg.className = "msg ok"; msg.textContent = r.status === "confirmed" ? `${pretty(r.date)} is now blocked on the website calendar ✓` : r.status === "declined" ? "Declined. The date is open again." : "Reopened. The date is open again.";
      } else if (del) {
        const r = requests.find((x) => x.id === del.dataset.rqDel); if (!confirm(`Delete the request from ${r.name}? ${r.status === "confirmed" ? "Its date will be opened again." : ""}`)) return;
        const out = await api("DELETE", "/api/bookings/" + encodeURIComponent(r.id)); requests = requests.filter((x) => x.id !== r.id);
        if (data && out.bookedDates) { data.bookedDates = out.bookedDates.slice(); renderDates(); } msg.className = "msg ok"; msg.textContent = "Deleted.";
      } else return;
    } catch (err) { if (err.message === "expired") return; msg.className = "msg bad"; msg.textContent = err.message; }
    renderRequests();
  });

  // ---------- tabs ----------
  const tabs = ["requests", "shows", "dates", "photos", "videos"];
  tabs.forEach((t) => $("t-" + t).addEventListener("click", () => { tabs.forEach((x) => { $("t-" + x).setAttribute("aria-selected", x === t); $("p-" + x).hidden = x !== t; }); }));
  $("t-requests").parentElement.addEventListener("keydown", (e) => { if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return; const cur = tabs.findIndex((t) => $("t-" + t).getAttribute("aria-selected") === "true"); const nx = (cur + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length; $("t-" + tabs[nx]).click(); $("t-" + tabs[nx]).focus(); });

  // ---------- render ----------
  function renderAll() { renderRequests(); renderShows(); renderDates(); renderPhotos(); renderVideos(); }
  const sortShows = () => data.shows.sort((a, b) => (a.date + (a.start || "")).localeCompare(b.date + (b.start || "")));
  function showRow(s, i, past) {
    const sub = [s.time || range(s.start, s.end), s.address || s.city, s.note].filter(Boolean).join(" · ");
    return `<li><div class="when">${esc(pretty(s.date))}</div><div class="what"><strong>${esc(s.venue)}</strong><small>${esc(sub)}</small></div><div class="row-actions"><button type="button" class="ghost" data-edit="${i}">Edit</button><button type="button" class="ghost danger" data-del="${i}" aria-label="Delete ${esc(s.venue)} on ${esc(pretty(s.date))}">Delete</button></div></li>`;
  }
  function renderShows() {
    sortShows(); const t = today(); const up = [], past = [];
    data.shows.forEach((s, i) => (s.date >= t ? up : past).push(showRow(s, i)));
    $("up-list").innerHTML = up.join(""); $("up-count").textContent = up.length ? `(${up.length})` : ""; $("up-empty").hidden = up.length > 0;
    $("past-list").innerHTML = past.join(""); $("past-count").textContent = past.length; $("past-wrap").hidden = !past.length;
    const venues = [...new Set(data.shows.map((s) => s.venue))]; $("venues").innerHTML = venues.map((v) => `<option value="${esc(v)}">`).join("");
  }
  function resetShowForm() { editingIdx = -1; $("show-form").reset(); $("s-addr-result").innerHTML = ""; $("s-gmap").hidden = true; $("show-form-title").textContent = "Add a show"; $("s-submit").textContent = "Add show"; $("s-cancel").hidden = true; }
  $("show-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const s = { date: $("s-date").value, start: $("s-start").value, end: $("s-end").value, venue: $("s-venue").value.trim(), city: $("s-city").value.trim(), address: $("s-address").value.trim(), note: $("s-note").value.trim() };
    if (!s.date || !s.venue) return; s.time = range(s.start, s.end);
    if (editingIdx >= 0) data.shows[editingIdx] = s; else data.shows.push(s);
    const venueMemory = data.shows.find((x) => x.venue === s.venue && x !== s && (x.city || x.address)); resetShowForm(); renderShows(); setDirty(true); $("s-date").focus();
  });
  $("s-venue").addEventListener("change", () => { const m = data && data.shows.find((x) => x.venue.toLowerCase() === $("s-venue").value.trim().toLowerCase()); if (m && !$("s-city").value) $("s-city").value = m.city || ""; if (m && !$("s-address").value) $("s-address").value = m.address || ""; });
  $("s-cancel").addEventListener("click", resetShowForm);

  // ---------- address check ----------
  const mapsUrl = (q) => "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
  const addrQuery = () => [$("s-address").value.trim() || $("s-venue").value.trim(), $("s-address").value.trim() ? "" : $("s-city").value.trim()].filter(Boolean).join(", ");
  function addrChanged() { const q = addrQuery(), g = $("s-gmap"); g.hidden = q.length < 5; if (q.length >= 5) g.href = mapsUrl(q); $("s-addr-result").innerHTML = ""; }
  ["s-address", "s-venue", "s-city"].forEach((id) => $(id).addEventListener("input", addrChanged));
  $("s-check").addEventListener("click", async () => {
    const out = $("s-addr-result"), typed = $("s-address").value.trim();
    if (typed.length < 5) { out.className = "addr-result bad"; out.textContent = "Type the street address above first, for example 917 S Prince St, Lancaster, PA."; $("s-address").focus(); return; }
    const q = /,|\bPA\b/i.test(typed) ? typed : typed + ", " + ($("s-city").value.trim() || "Lancaster, PA");
    out.className = "addr-result"; out.textContent = "Checking…"; $("s-check").disabled = true; $("s-gmap").hidden = false; $("s-gmap").href = mapsUrl(q);
    try {
      const { results } = await api("GET", "/api/verify-address?q=" + encodeURIComponent(q)); const best = results.find((r) => r.exact) || results[0];
      if (!best) { out.className = "addr-result bad"; out.textContent = "⚠ We couldn't find that address. Check the spelling, or use the Google Maps link to look it up."; }
      else if (!best.exact) { out.className = "addr-result warn"; out.innerHTML = `⚠ Found the street but not that exact number: <strong>${esc(best.address)}</strong>. Double-check the house number with Google Maps.`; }
      else if (best.address.toLowerCase().replace(/[.,]/g, "") === typed.toLowerCase().replace(/[.,]/g, "")) { out.className = "addr-result ok"; out.textContent = "✓ Address found: " + best.address; }
      else { out.className = "addr-result ok"; out.innerHTML = `✓ Found: <strong>${esc(best.address)}</strong> <button type="button" class="ghost small" id="use-addr">Use this</button>`; $("use-addr").addEventListener("click", () => { $("s-address").value = best.address; addrChanged(); out.className = "addr-result ok"; out.textContent = "✓ Using: " + best.address; }); }
    } catch (err) { if (err.message === "expired") return; out.className = "addr-result bad"; out.textContent = err.message; }
    $("s-check").disabled = false;
  });
  $("p-shows").addEventListener("click", (e) => {
    const ed = e.target.closest("[data-edit]"), del = e.target.closest("[data-del]");
    if (ed) { const s = data.shows[+ed.dataset.edit]; editingIdx = +ed.dataset.edit; $("s-date").value = s.date; $("s-start").value = s.start; $("s-end").value = s.end; $("s-venue").value = s.venue; $("s-city").value = s.city; $("s-address").value = s.address; $("s-note").value = s.note; $("s-addr-result").innerHTML = ""; addrChanged(); $("show-form-title").textContent = "Edit show"; $("s-submit").textContent = "Update show"; $("s-cancel").hidden = false; $("show-form").scrollIntoView({ behavior: "smooth", block: "center" }); $("s-venue").focus(); }
    if (del) { const s = data.shows[+del.dataset.del]; if (confirm(`Delete ${s.venue} on ${pretty(s.date)}?`)) { data.shows.splice(+del.dataset.del, 1); resetShowForm(); renderShows(); setDirty(true); } }
  });
  $("past-clear").addEventListener("click", () => { const t = today(); if (confirm("Remove all past shows from your list? (They are already hidden on the website.)")) { data.shows = data.shows.filter((s) => s.date >= t); renderShows(); setDirty(true); } });

  function renderDates() {
    const d = data.bookedDates.slice().sort(); $("bk-list").innerHTML = d.map((x) => `<li><div class="when">${esc(pretty(x))}</div><div class="what"></div><div class="row-actions"><button type="button" class="ghost danger" data-unbook="${esc(x)}">Remove</button></div></li>`).join(""); $("bk-count").textContent = d.length ? `(${d.length})` : ""; $("bk-empty").hidden = d.length > 0;
  }
  $("date-form").addEventListener("submit", (e) => { e.preventDefault(); const v = $("d-date").value; if (v && !data.bookedDates.includes(v)) { data.bookedDates.push(v); renderDates(); setDirty(true); } $("date-form").reset(); });
  $("bk-list").addEventListener("click", (e) => { const b = e.target.closest("[data-unbook]"); if (b) { data.bookedDates = data.bookedDates.filter((x) => x !== b.dataset.unbook); renderDates(); setDirty(true); } });

  // ---------- photos ----------
  const imgSrc = (s) => (s.startsWith("/") ? s : "/" + s);
  function renderPhotos() {
    $("ph-list").innerHTML = data.photos.map((p, i) => `<li><img src="${esc(imgSrc(p.src))}" alt=""><div class="meta"><label>Description (for screen readers)<input data-alt="${i}" value="${esc(p.alt || "")}" maxlength="200"></label><div class="row-actions"><button type="button" class="ghost" data-up="${i}" ${i === 0 ? "disabled" : ""} aria-label="Move photo ${i + 1} earlier">←</button><button type="button" class="ghost" data-down="${i}" ${i === data.photos.length - 1 ? "disabled" : ""} aria-label="Move photo ${i + 1} later">→</button><button type="button" class="ghost danger" data-rm="${i}">Remove</button></div></div></li>`).join("");
    $("ph-count").textContent = data.photos.length ? `(${data.photos.length})` : ""; $("ph-empty").hidden = data.photos.length > 0;
  }
  $("ph-list").addEventListener("input", (e) => { const a = e.target.closest("[data-alt]"); if (a) { data.photos[+a.dataset.alt].alt = a.value; setDirty(true); } });
  $("ph-list").addEventListener("click", (e) => {
    const up = e.target.closest("[data-up]"), dn = e.target.closest("[data-down]"), rm = e.target.closest("[data-rm]"); const P = data.photos;
    if (up) { const i = +up.dataset.up; [P[i - 1], P[i]] = [P[i], P[i - 1]]; }
    else if (dn) { const i = +dn.dataset.down; [P[i + 1], P[i]] = [P[i], P[i + 1]]; }
    else if (rm) { if (!confirm("Remove this photo from the website?")) return; const [g] = P.splice(+rm.dataset.rm, 1); if (g.src.startsWith("/api/img/")) removedUploads.push(g.src); }
    else return; renderPhotos(); setDirty(true);
  });
  // reads the file directly (no blob: addresses, which the site's security policy blocks) and keeps phone-photo rotation
  async function decode(file) {
    if (window.createImageBitmap) { try { const bm = await createImageBitmap(file, { imageOrientation: "from-image" }); return { src: bm, w: bm.width, h: bm.height }; } catch { /* fall through */ } }
    const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
    return new Promise((ok, no) => { const im = new Image(); im.onload = () => ok({ src: im, w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => no(new Error("That file doesn't look like a photo.")); im.src = url; });
  }
  async function shrink(file) {
    const d = await decode(file); const max = 1800, sc = Math.min(1, max / Math.max(d.w, d.h)); const w = Math.round(d.w * sc), h = Math.round(d.h * sc);
    const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.imageSmoothingQuality = "high"; x.drawImage(d.src, 0, 0, w, h);
    for (let q = 0.86; q >= 0.4; q -= 0.12) { const b = await new Promise((r) => c.toBlob(r, "image/jpeg", q)); if (!b) break; if (b.size <= 3.6 * 1024 * 1024) return { blob: b, w, h }; }
    throw new Error("That photo is too large even after shrinking. Try a smaller one.");
  }
  $("p-file").addEventListener("change", async (e) => {
    const files = [...e.target.files]; const msg = $("p-msg"); msg.className = "msg"; let done = 0;
    for (const f of files) {
      msg.textContent = `Uploading ${done + 1} of ${files.length}…`;
      try { const { blob, w, h } = await shrink(f); const r = await api("POST", "/api/upload", blob, true); data.photos.push({ src: r.src, alt: "", w, h }); done++; renderPhotos(); setDirty(true); }
      catch (err) { if (err.message === "expired") return; msg.className = "msg bad"; msg.textContent = `${f.name}: ${err.message}`; }
    }
    if (done) { msg.className = "msg ok"; msg.textContent = `${done} photo${done > 1 ? "s" : ""} added. Add a short description, then press Save changes.`; } e.target.value = "";
  });

  // ---------- videos ----------
  function renderVideos() {
    $("v-list").innerHTML = data.videos.map((v, i) => `<li><img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" alt=""><div class="f"><label>YouTube link<input data-vlink="${i}" value="https://youtu.be/${esc(v.id)}"></label><label>Title<input data-vtitle="${i}" value="${esc(v.title)}" maxlength="80"></label><div class="row-actions"><button type="button" class="ghost danger" data-vrm="${i}">Remove</button></div></div></li>`).join("");
    $("v-add").hidden = data.videos.length >= 3;
  }
  $("v-add").addEventListener("click", () => { data.videos.push({ id: "", title: "" }); renderVideos(); const l = document.querySelector(`[data-vlink="${data.videos.length - 1}"]`); l && l.focus(); });
  $("v-list").addEventListener("change", (e) => {
    const l = e.target.closest("[data-vlink]"), t = e.target.closest("[data-vtitle]");
    if (l) { const id = ytId(l.value); if (!id) { alert("That doesn't look like a YouTube link. Paste the address from the YouTube share button."); l.value = data.videos[+l.dataset.vlink].id ? "https://youtu.be/" + data.videos[+l.dataset.vlink].id : ""; return; } data.videos[+l.dataset.vlink].id = id; renderVideos(); setDirty(true); }
    if (t) { data.videos[+t.dataset.vtitle].title = t.value; setDirty(true); }
  });
  $("v-list").addEventListener("click", (e) => { const r = e.target.closest("[data-vrm]"); if (r && confirm("Remove this video?")) { data.videos.splice(+r.dataset.vrm, 1); renderVideos(); setDirty(true); } });

  // ---------- save ----------
  $("save").addEventListener("click", async () => {
    const msg = $("save-msg"), b = $("save"); b.disabled = true; msg.textContent = "Saving…";
    const incomplete = data.videos.findIndex((v) => !v.id); if (incomplete >= 0) { msg.textContent = "A video has no link yet. Add the link or remove it."; b.disabled = false; return; }
    try {
      await api("PUT", "/api/content", { shows: data.shows, bookedDates: data.bookedDates, photos: data.photos, videos: data.videos });
      for (const src of removedUploads.splice(0)) { try { await api("DELETE", src); } catch { /* ignore */ } }
      dirty = false; msg.dataset.keep = "1"; msg.textContent = "Saved ✓  Your changes appear on the live site within about 30 seconds."; b.disabled = true; setTimeout(() => { if (!dirty) { msg.dataset.keep = ""; $("savebar").hidden = true; } }, 7000);
    } catch (err) { if (err.message === "expired") return; msg.textContent = err.message; b.disabled = false; }
  });
  $("revert").addEventListener("click", async () => {
    if (!confirm("This removes ALL your edits (shows, booked dates, photos and videos) and puts the website back to its original content. Continue?")) return;
    try { await api("DELETE", "/api/content"); await start(); const m = $("save-msg"); m.dataset.keep = "1"; m.textContent = "Back to the original content ✓"; $("savebar").hidden = false; $("save").disabled = true; setTimeout(() => { m.dataset.keep = ""; $("savebar").hidden = true; }, 5000); } catch (err) { alert(err.message); }
  });

  // ---------- go ----------
  (async function init() { if (token) { try { await start(); return; } catch { /* fall through */ } } show("login"); $("pw").focus(); })();
})();
