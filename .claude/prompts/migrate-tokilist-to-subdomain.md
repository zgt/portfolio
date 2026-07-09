# Migrate Tokilist: calayo.net apex → toki.calayo.net

## Goal

Move this app (Tokilist — Next.js web + Expo/React Native mobile, tRPC, Drizzle, deployed on Vercel) from the **calayo.net apex** to **toki.calayo.net**.

- **Current state:** production serves at `https://calayo.net` (apex).
- **Target state:** production serves at `https://toki.calayo.net`. The apex serves a permanent 308 redirect to it (path + query preserved) for a **transition window**, and is retired only once old installs have migrated.

The complication is the mobile app: shipped builds have `calayo.net` baked into their JS bundle as the API base URL. Matt will push a **new Expo build and/or an `eas update` (OTA)** to move installed apps onto the new host — so the apex does not have to live forever, but it must not go dark before those installs actually pick up the change.

## Non-negotiable constraints — read before doing anything

1. **DO NOT let `calayo.net` stop answering until old installs have migrated.** Installed apps call it directly. The apex converts to a 308 redirect; it is retired later, on evidence (see Phase 5), not on a schedule. Verify the redirect preserves API paths (`/api/trpc/...`) before considering the cutover done.
2. **An OTA update can move the API URL. It CANNOT move universal links.** `EXPO_PUBLIC_*` values and Expo config `extra` are inlined into the JS bundle, which `eas update` replaces — so an OTA is sufficient to repoint API traffic. But `associatedDomains` (iOS) and Android App Links live in the **native binary's entitlements / manifest**. Changing those requires a new native build and a store submission. Treat these as two separate migration tracks and never conflate them.
3. **DO NOT cut over until `toki.calayo.net` verifiably serves production traffic**, including a real authenticated flow from the web app and a real tRPC call from a client.
4. **This is step 2 of a three-project sequence.** Order: (1) Calayo Clothing moves off mattcalayo.com, (2) this migration, (3) the portfolio claims mattcalayo.com. Step 2 is independent of step 1 and may run in parallel; step 3 does not depend on this project at all. Report completion clearly.
5. **Third-party consoles and stores need a human:** DNS records, Apple/Google store metadata, EAS secrets, Vercel dashboard settings. Produce a checklist; never claim you changed what you couldn't.
6. **Report findings before irreversible or outward-facing changes** — domain reconfiguration, DNS edits, deleting env vars, and especially `eas update` / `eas build` / `eas submit`, which push code to real users' devices. **Never run those without explicit human approval.**

## Important: names and paths below are hypotheses

This prompt was written without access to this repo. `EXPO_PUBLIC_API_URL`, `app.json` vs `app.config.ts`, `eas.json` profile names, the tRPC client file — all **guesses based on the stack**. Grep for what actually exists and work from that. Correct me in your report where I guessed wrong.

## Phase 1 — Discover (no edits yet)

Report results before changing anything:

- [ ] `grep -ri "calayo" .` across the whole repo (web app, mobile app, shared packages, `.env*`, `eas.json`, `app.json`/`app.config.*`, `vercel.json`, CI). Full inventory of old-host references.
- [ ] Find how the **mobile app resolves its API base URL** — an `EXPO_PUBLIC_*` env var, an `extra` field in the Expo config, or a plain constant. Record the exact mechanism; it decides whether an OTA can fix it (JS bundle: yes) or a rebuild is needed (native config: no).
- [ ] Find how the **tRPC client** (web and mobile) builds its base URL — hardcoded, env-derived, or `window.location`-relative? Relative resolution on web needs no change; anything absolute does.
- [ ] **The updates endpoint.** Read `updates.url` in the Expo config. If it points at `u.expo.dev` (EAS-hosted), OTA delivery survives the apex retirement. **If it is self-hosted on `calayo.net`, an OTA cannot be delivered once the apex dies** — the update server must move first, and that reorders this whole plan. Check this early and flag loudly.
- [ ] **`runtimeVersion` and channel policy.** An OTA only reaches installs whose `runtimeVersion` matches the update's. Read the policy (`appVersion`, `sdkVersion`, `fingerprint`, or a literal). Determine which shipped builds an update would actually reach — if the policy is `appVersion` and the app version is bumped, existing installs get **nothing**. This is the difference between "OTA fixes it" and "only a store release fixes it."
- [ ] Check `eas.json` build profiles for per-profile env vars carrying the host, and note whether `eas update` in this repo would pick up the same env (see Phase 4's footgun).
- [ ] Check the Expo config for `associatedDomains` (iOS), Android `intentFilters` (App Links), and the deep-link `scheme`.
- [ ] Find how `.well-known/apple-app-site-association` and `.well-known/assetlinks.json` are served (static files in `public/`, route handlers, or Vercel config) — or whether universal links are configured at all. Don't assume they exist.
- [ ] Verify Drizzle/Postgres connection strings are NOT derived from the site host (they shouldn't be — confirm, don't assume). Check auth config, cookie domains, CORS allowlists, push-notification services, any webhooks.
- [ ] `vercel env ls` (or ask the human) for dashboard-only env vars.

## Phase 2 — Repo + config changes

- [ ] Update the mobile API base URL (whatever Phase 1 found) to `https://toki.calayo.net` in `.env*`, `eas.json` profiles, and EAS secrets. Note which of these the human must set in the EAS dashboard/CLI.
- [ ] Update any absolute tRPC/base URLs in web + mobile clients.
- [ ] Web app URL vars: `NEXT_PUBLIC_*` site URLs, `metadataBase`, canonical/OG URLs, `robots.txt`, `sitemap.xml`.
- [ ] Auth: a session cookie scoped to `calayo.net` does cover the `toki.calayo.net` subdomain, but verify the auth callback/redirect allowlists (whatever system Phase 1 found) include the new host.
- [ ] **Universal links / App Links** — the track an OTA cannot fix:
  - `apple-app-site-association` and `assetlinks.json` must be served from `https://toki.calayo.net/.well-known/…` with `Content-Type: application/json` and **no redirect**. iOS will not follow a redirect when fetching AASA, so the apex 308 does not carry universal links to the new host.
  - Update `associatedDomains` in the Expo config to the new host; update Android `intentFilters` hosts likewise. **These reach users only through a new native build + store release.**
  - Keep the well-known files served natively on the old host for as long as the apex lives, so old installs keep their existing association. If the apex becomes a pure-redirect project, exempt `/.well-known/*` from the redirect and say so explicitly in the human checklist.
- [ ] Vercel project env vars for all three environments (production, preview, development) — list exact changes for the human where dashboard-only.

## Phase 3 — Cut over on Vercel

- [ ] Add `toki.calayo.net` to the Vercel project. DNS: CNAME `toki.calayo.net` → whatever Vercel specifies (relay the exact record to the human).
- [ ] Deploy. **Verify on toki.calayo.net:** web app loads, sign-in works end to end, a tRPC request succeeds, task CRUD works.
- [ ] **Convert the apex to a 308 redirect — do not remove it.** Prefer keeping `calayo.net` attached to this project and configuring it as "Redirect to toki.calayo.net (308)". Use a dedicated redirect-only project only if something prevents that.
- [ ] Verify: `curl -sI https://calayo.net/api/trpc/anything` returns 308 with the path preserved in `Location`. Then confirm the **mobile client's HTTP stack actually follows redirects** for its API calls — inspect the fetch/client config. A 308 preserves method and body, but some clients are configured with `redirect: 'manual'` or drop bodies. If it cannot follow redirects, say so loudly: the fallback is keeping the API genuinely answering on the apex (not redirecting) until installs migrate.
- [ ] Confirm `/.well-known/*` on the apex is exempted from the redirect and still serves the association files.
- [ ] Confirm `www.calayo.net`, if it exists, ends up somewhere sensible — ask the human.

## Phase 4 — Migrate installed apps (propose; do not push without approval)

Matt intends to ship a new Expo build and/or an `eas update` OTA. Prepare it, verify it, and hand it over.

- [ ] Decide, from Phase 1's findings, which is actually required:
  - **OTA (`eas update`) suffices** if the API URL lives in the JS bundle (`EXPO_PUBLIC_*` / config `extra`), the updates endpoint is not on the dying apex, and the `runtimeVersion` policy means existing installs match the update.
  - **A native build + store submission is required** for `associatedDomains` / Android App Links, and for any case where `runtimeVersion` would not match.
  - Most likely both: an OTA to repoint API traffic immediately, and a native release to move universal links.
- [ ] **The env footgun:** `EXPO_PUBLIC_*` values are inlined at *bundle* time. `eas update` builds a new bundle, so it must run with the same env the build profile would supply — otherwise the OTA ships an empty or stale API URL and bricks the app worse than the old host did. Verify the env resolution for `eas update` (e.g. `--environment production`, or `eas.json`'s env for the profile) and state exactly what command the human should run.
- [ ] Note the rollout reality in your report: an OTA is fetched on app launch and typically applies on the *next* launch. Users who don't open the app, are offline, or have updates disabled keep calling the apex. This is why Phase 5 exists.
- [ ] Do NOT run `eas update`, `eas build`, or `eas submit`. Print the exact commands and let the human run them.

## Phase 5 — Retire the apex (later, on evidence)

- [ ] Do not schedule this. Gate it on data: watch Vercel analytics/logs for requests hitting `calayo.net` with API paths. When that traffic is effectively zero — meaning OTA'd and rebuilt installs have taken over — the apex redirect can be retired or repurposed.
- [ ] Until then the redirect stays. Write this down in the handoff so nobody "cleans up" the apex six weeks from now and breaks a long-tail install.

## Report back

End with:

1. **Phase 1 inventory** — every old-host reference, the actual mechanism the mobile app uses for its API URL, the `updates.url` host, and the `runtimeVersion` policy.
2. **The verdict on OTA vs rebuild**: can an `eas update` repoint installed apps, or is a store release required? Evidence, not guesses.
3. **Changes made** (files/env, exact old → new).
4. **Human TODO checklist** — DNS records, EAS secrets, the exact `eas update` / `eas build` commands to run, store submission, dashboard env, `/.well-known` exemption.
5. **Verification results** on toki.calayo.net AND the apex 308 (curl output for both, including a `/.well-known/` path).
6. **Mobile risk summary** — which installs survive via the redirect, which need the OTA, which need a store update.
7. **Assumptions made**, and where this prompt guessed wrong about the repo.
