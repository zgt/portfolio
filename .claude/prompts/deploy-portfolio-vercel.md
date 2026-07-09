# Deploy the portfolio to Vercel at mattcalayo.com

## Goal

Deploy this repo (Matt Calayo's portfolio — TanStack Start SSR + React Three Fiber) to Vercel as a new project, then attach **mattcalayo.com** (apex) with **www.mattcalayo.com** redirecting to it.

- **Current state:** not deployed anywhere.
- **Target state:** production at `https://mattcalayo.com`, `www` → apex 308, all static assets and SSR routes serving correctly.

## Hard dependency — check before claiming the domain

This is **step 3 (final)** of a three-project domain reshuffle. `mattcalayo.com` is currently attached to the Calayo Clothing Vercel project and a domain can belong to only one project at a time:

1. Calayo Clothing must be live on `clothing.calayo.net` and have **released** mattcalayo.com.
2. Tokilist must be live on `toki.calayo.net` with `calayo.net` converted to a 308 redirect (that one doesn't block this deploy, but Matt runs all three as one operation).

**Do not attempt to add mattcalayo.com to this project until the human confirms Clothing has released it.** You can (and should) do everything else first — create the project, deploy, verify on the `*.vercel.app` URL — the domain claim is the last move. If the domain add fails with "already in use", stop and ask; do not try to force-transfer it.

## The single highest-risk item: the Nitro preset

This app builds with the **Nitro vite plugin** (`nitro-nightly`, pinned to a dated nightly — see `vite.config.ts` and `package.json`). Nitro **auto-detects** the Vercel deployment preset from CI environment variables at build time.

- **Do NOT hardcode `preset: 'vercel'`** in `vite.config.ts` / nitro options — it breaks local `pnpm build` / `pnpm preview`.
- After the first Vercel build, **read the build log and confirm it reports `preset: vercel`**, not `node-server`. Because the nitro dependency is pinned to a nightly, auto-detection is the thing most likely to silently misfire. A `node-server` build will "succeed" and then 404 or crash on Vercel.
- If it comes out as `node-server`: investigate env-based detection (Nitro keys off `VERCEL=1` in the build environment) before reaching for config changes, and ask the human before changing the pinned dependency.

## Vercel project setup

- [ ] Framework preset: **Other** (do not let Vercel guess Next.js — this isn't Next).
- [ ] Install command: `pnpm install`. Build command: `pnpm build`. Package manager is pnpm (there's a `pnpm-lock.yaml`; verify).
- [ ] Output: leave to the Nitro Vercel preset (it emits `.vercel/output` Build Output API format). Don't set a custom output directory unless the first build proves otherwise.
- [ ] Node version: match what the repo expects (check `package.json` `engines` if present; otherwise Vercel default is fine — note the assumption).
- [ ] No required env vars are known for this repo — verify with `grep -r "process.env\|import.meta.env" src/ vite.config.ts` and report anything that needs a dashboard value.

## First deploy + smoke test (on the *.vercel.app URL, before any domain work)

- [ ] Deploy. Read the full build log; confirm `preset: vercel` (see above).
- [ ] Homepage SSRs (view-source shows real content, not an empty shell), hydrates, and the WebGL canvas renders.
- [ ] Navigate client-side and land directly on a deep route — both must work (SSR route handling on Vercel is exactly what the preset controls).
- [ ] A garbage URL (e.g. `/definitely-not-a-page`) renders the site's not-found page **with Header and Footer**, not a bare Vercel 404.
- [ ] Static assets return 200: `/robots.txt`, `/sitemap.xml`, `/manifest.json`, `/favicon.svg`, `/favicon.ico`, and the OG image (`/og.png` if it exists — check `public/`; the OG asset may have a different name, use whatever the meta tags reference).

## Domain claim (only after human confirms mattcalayo.com is released)

- [ ] Add `mattcalayo.com` to the project.
- [ ] Add `www.mattcalayo.com` and configure it to redirect (308) to the apex — Vercel's dashboard does this when both are added and the apex is marked primary.
- [ ] Relay the exact DNS records Vercel asks for to the human. Expected shape (Vercel will state the authoritative values — trust its UI over this list):
  - Apex `mattcalayo.com`: `A 76.76.21.21` (or ALIAS/ANAME to Vercel if the DNS host supports it).
  - `www`: `CNAME cname.vercel-dns.com`.
- [ ] Wait for DNS + cert issuance; confirm `https://mattcalayo.com` serves and `https://www.mattcalayo.com` 308s to the apex (`curl -sI` both).

## Post-cutover verification checklist

Work through all of these on the real domain; report pass/fail per item:

- [ ] **OG unfurl:** run `https://mattcalayo.com` through an OG scraper/debugger (e.g. opengraph.xyz, or curl the page and verify absolute `og:image` / `og:url` point at mattcalayo.com, then fetch the image URL). Absolute URLs in meta tags must use the new domain — grep `src/` for any hardcoded host and fix if found.
- [ ] **Lighthouse** run (mobile + desktop); report scores. Don't chase a perfect score — flag anything egregious.
- [ ] **WebGL on a real mobile device** — ask the human to check on their phone; you can't do this one. Include it in the human checklist.
- [ ] `?fluid=static` query param gives a clean non-animated fallback (this is a debug surface the repo supports — verify it still works in production).
- [ ] `prefers-reduced-motion` is honored (emulate via headless Chrome or DevTools).
- [ ] 404 page renders with Header/Footer on the real domain.
- [ ] `/robots.txt`, `/sitemap.xml`, `/manifest.json`, the OG image, `/favicon.svg` all 200 on mattcalayo.com — and `sitemap.xml`/`robots.txt` contents reference `mattcalayo.com`, not a placeholder or vercel.app URL.

## Rules

- Ask the human before anything irreversible or outward-facing: creating the Vercel project under their account, DNS instructions, the domain add.
- Discover before editing: read `vite.config.ts`, `package.json`, and `public/` as they are **now** — this repo is under active development and this prompt's file inventory may be stale.
- Don't touch application code except where a deploy blocker or a hardcoded-host bug demands it; surface anything else as a finding.

## Report back

1. Vercel project settings used (framework preset, commands, node version).
2. Build log verdict: which Nitro preset was detected (quote the log line).
3. Smoke-test results on vercel.app, then the full post-cutover checklist with pass/fail.
4. DNS records the human must set (exact values from Vercel).
5. Human TODO list (real-device WebGL check, anything dashboard-only).
6. Assumptions made and anything found hardcoded to a wrong host.
