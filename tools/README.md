# Building & publishing the site

`tools/release.sh --no-deploy` builds everything:
- `dist/`  — the finished website (Netlify publishes this folder; `netlify.toml` points at it)
- `tools/out/worker.js` — the same site as a Cloudflare Worker (old host)

Set `SITE_URL` to the public address first so the search/share tags are right, e.g.
`SITE_URL=https://3rd-power-family-soul.netlify.app/ tools/release.sh --no-deploy`

## Netlify (current host)
Site: https://3rd-power-family-soul.netlify.app  (Netlify project `3rd-power-family-soul`)
- Easiest ongoing option: in Netlify, connect this GitHub repo (publish directory `dist`, no build command),
  then every saved change to `dist/` publishes automatically.
- Or ask Claude to rebuild and redeploy; it uses the Netlify connector.

## Edit content
All text, dates, photos, videos and members live in `data.js`. Rebuild after editing.
