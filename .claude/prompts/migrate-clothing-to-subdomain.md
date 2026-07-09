# Migrate Calayo Clothing: mattcalayo.com → clothing.calayo.net

## Goal

Move this app (Calayo Clothing — Next.js / Supabase / Better Auth, deployed on Vercel) from **mattcalayo.com** to **clothing.calayo.net**, then release mattcalayo.com so a different Vercel project (Matt's new portfolio) can claim it. A domain can only be attached to one Vercel project at a time — the portfolio is blocked until this project lets go of mattcalayo.com.

- **Current state:** production serves at `https://mattcalayo.com`.
- **Target state:** production serves at `https://clothing.calayo.net`; `mattcalayo.com` is removed from this Vercel project.

## Non-negotiable constraints — read before doing anything

1. **DO NOT remove `mattcalayo.com` from the Vercel project until `clothing.calayo.net` verifiably serves production traffic**, including a full end-to-end sign-in and a real commission/order flow. Removing it early takes the live site dark with nothing to replace it. Domain removal is the LAST step, and you must ask the human before doing it.
2. **This is step 1 of a three-project sequence.** Order: (1) this migration, (2) Tokilist moves calayo.net → toki.calayo.net, (3) the portfolio claims mattcalayo.com. Step 2 is independent and may run in parallel — the only thing gated on this migration is the portfolio's *domain claim*, because mattcalayo.com cannot be attached to two Vercel projects at once. The portfolio can deploy to its `.vercel.app` URL before you finish.
3. **Third-party consoles need a human.** Supabase dashboard auth settings, Google/GitHub OAuth consoles, Stripe webhook endpoints, DNS records — you cannot change these yourself. Produce a precise checklist for the human; never claim you changed something you can't reach.
4. **Report findings before making any irreversible or outward-facing change** (domain removal, DNS instructions, deleting env vars, editing Vercel production env). Ask first.

## Important: file paths and variable names below are hypotheses

This prompt was written without access to this repo. Every concrete env var name, file path, and provider named below is a **guess based on the stack** (Next.js, Supabase, Better Auth). Do not trust them — **discover what actually exists** and work from that.

## Phase 1 — Discover (no edits yet)

Run these and **report the results before changing anything**:

- [ ] `grep -ri "mattcalayo" .` across the whole repo (source, config, `public/`, docs) — this is the ground truth for what needs to change.
- [ ] Inspect `.env`, `.env.local`, `.env.production`, `.env.example` — list every URL-shaped variable.
- [ ] Check `vercel.json`, `next.config.*` (redirects, headers, `images.remotePatterns`, `assetPrefix`), and any CI config (`.github/workflows/`).
- [ ] Identify the Better Auth setup: where `baseURL` / `BETTER_AUTH_URL` (or equivalent — verify the actual name) is configured, and whether cookies set an explicit `domain`.
- [ ] Identify which OAuth providers are configured (Google? GitHub? others?) — check the auth config, not assumptions.
- [ ] Look for Stripe or other webhook consumers, transactional email (Resend/Sendgrid/etc.) link bases, CORS allowlists.
- [ ] `vercel env ls` (or ask the human) to see dashboard-only env vars — repo `.env` files may not be the full story.

## Phase 2 — Repo + Vercel env changes

For every hit found in Phase 1, update `mattcalayo.com` → `clothing.calayo.net`. Likely candidates (verify each actually exists before "fixing" it):

- [ ] `BETTER_AUTH_URL` / Better Auth `baseURL` (and `trustedOrigins` if set).
- [ ] Any `NEXT_PUBLIC_*_URL` / `NEXT_PUBLIC_SITE_URL` / `NEXTAUTH_URL`-style vars.
- [ ] `metadataBase` in the Next metadata export; canonical URLs; OG/Twitter absolute URLs.
- [ ] `robots.txt`, `sitemap.xml` (static or generated) — absolute URLs inside them.
- [ ] `next/image` `remotePatterns` if the old host appears there.
- [ ] Cookie `domain` scoping: a cookie scoped to `.mattcalayo.com` or `mattcalayo.com` will NOT be sent to `clothing.calayo.net`. If an explicit domain is set anywhere (Better Auth config, middleware, custom cookies), fix or remove it. Note for the human: all users will be signed out by the host change regardless — that's expected.
- [ ] Vercel project env vars for **all three environments** (production, preview, development). List the exact changes and let the human apply dashboard-only ones, or use `vercel env` with their approval.

## Phase 3 — Human checklist (things outside the repo)

Produce this concretely, with exact old → new values:

- [ ] **DNS:** CNAME `clothing.calayo.net` → `cname.vercel-dns.com` (Vercel will show the exact record when the domain is added — relay what it says).
- [ ] **Supabase dashboard → Authentication → URL Configuration:** set Site URL to `https://clothing.calayo.net`; update the **redirect URL allowlist** to include `https://clothing.calayo.net/**` (keep the old entries until cutover verification passes). This is the classic silent breakage: sign-in appears to work until the OAuth round-trip bounces back to the old host.
- [ ] **Each OAuth provider console** (whichever Phase 1 found — e.g. Google Cloud Console, GitHub Developer Settings): add the new authorized redirect URI(s) and authorized JavaScript origin. Add-don't-replace until verified.
- [ ] **Stripe (if present):** webhook endpoint URLs, checkout success/cancel URLs.
- [ ] **Transactional email:** sender templates / link bases pointing at the old host.

## Phase 4 — Cut over on Vercel

- [ ] Add `clothing.calayo.net` to the Vercel project (`vercel domains add` or dashboard — human may need to do DNS first).
- [ ] Deploy to production.
- [ ] **Verify on the new host, for real:** page loads over HTTPS; a complete sign-in (including the OAuth redirect round-trip if OAuth is configured); a real commission/order flow end to end; images load; no console errors referencing the old host.
- [ ] Only after all of the above passes, and **with explicit human sign-off**: remove `mattcalayo.com` from this Vercel project. Do not add any redirect from mattcalayo.com — the portfolio project takes it next.

## Report back

End with:

1. **What was found** (Phase 1 inventory: every old-host reference and where).
2. **What was changed** (files + env vars, exact old → new).
3. **Human TODO checklist** (DNS, Supabase, OAuth consoles, Stripe/email, dashboard env) with exact values.
4. **Verification results** on clothing.calayo.net.
5. **Domain release status:** released / awaiting sign-off / blocked (and why).
6. **Assumptions made** where you had to proceed without confirmation.
