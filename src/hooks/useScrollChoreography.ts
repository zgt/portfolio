import { useEffect } from "react";
import type { RefObject } from "react";
import gsap from "gsap";
import { SlowMo } from "gsap/EasePack";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { measureSections } from "../lib/sceneState";
import { resetDeckProgress, setDeckProgress } from "../lib/deckState";

// Passed as a function — registerPlugin(EasePack) does not reliably register
// the 'slow(...)' ease string, and GSAP silently falls back to a default
// ease, which shifts the dwell center off 0.
const DWELL_EASE = SlowMo.config(0.15, 0.6);

/**
 * All scroll-driven DOM choreography. ScrollTrigger writes scalar progress
 * values into CSS custom properties (--p per panel, --g for the project
 * dwell); styles.css composes them into transforms/opacity. Per-frame values
 * never touch React.
 */
export function useScrollChoreography(rootRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    gsap.registerPlugin(ScrollTrigger);

    // Scene keyframe boundaries track every ScrollTrigger refresh (scroll
    // release, fonts.ready, resizes) — cheap, and runs even under reduced
    // motion so the WebGL sampler stays correct if a canvas exists.
    measureSections();
    ScrollTrigger.addEventListener("refresh", measureSections);

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reducedMotion) {
      return () => {
        ScrollTrigger.removeEventListener("refresh", measureSections);
      };
    }

    const AMP = window.matchMedia("(pointer: coarse)").matches ? 0.5 : 1;

    let ctx: gsap.Context | null = null;

    const build = () => {
      ctx = gsap.context(() => {
        // Backbone: per-panel progress → --p. onRefresh seeds the value
        // before the first scroll so the calc() windows never flash.
        for (const panel of gsap.utils.toArray<HTMLElement>(".panel")) {
          // Project panels mirror --p into deckState so the WebGL card deck
          // can pace its card deals off the same linear progress.
          const deckIndex = panel.classList.contains("panel-project")
            ? Number(panel.dataset.section?.replace("project-", ""))
            : null;
          const write = (self: ScrollTrigger) => {
            panel.style.setProperty("--p", self.progress.toFixed(4));
            if (deckIndex !== null && Number.isFinite(deckIndex)) {
              setDeckProgress(deckIndex, self.progress);
            }
          };
          ScrollTrigger.create({
            trigger: panel,
            start: "top bottom",
            end: "bottom top",
            onUpdate: write,
            onRefresh: write,
            onToggle: (self) =>
              panel.classList.toggle("is-live", self.isActive),
          });
        }

        // Hero exit: the name dissolves upward from the center out while the
        // supporting lines fall away first. immediateRender:false everywhere —
        // the intro timeline owns these elements' initial states.
        const heroTl = gsap.timeline({
          scrollTrigger: {
            trigger: ".panel-hero",
            start: "top top",
            end: "+=100%",
            scrub: true,
            invalidateOnRefresh: true,
          },
        });
        // Coarse pointers animate 2 word wrappers instead of ~10 chars.
        const nameTargets = AMP < 1 ? ".name-word" : ".landing-name .name-char";
        heroTl.fromTo(
          nameTargets,
          { yPercent: 0, autoAlpha: 1 },
          {
            yPercent: -55 * AMP,
            autoAlpha: 0,
            ease: "power2.in",
            duration: 0.6,
            stagger: { each: 0.035, from: "random" },
            immediateRender: false,
          },
          0.1,
        );
        heroTl.fromTo(
          ".landing-eyebrow, .landing-role",
          { y: 0, autoAlpha: 1 },
          {
            y: -18 * AMP,
            autoAlpha: 0,
            ease: "power1.in",
            duration: 0.4,
            immediateRender: false,
          },
          0,
        );
        heroTl.fromTo(
          ".landing-work",
          { autoAlpha: 1 },
          {
            autoAlpha: 0,
            duration: 0.25,
            ease: "none",
            immediateRender: false,
          },
          0,
        );

        // Project dwell: a plain scrubbed number eased with SlowMo so each
        // panel rushes in, lingers centered (--g ≈ 0), then rushes out.
        for (const panel of gsap.utils.toArray<HTMLElement>(".panel-project")) {
          const dwell = { g: 1 };
          panel.style.setProperty("--g", "1");
          gsap.fromTo(
            dwell,
            { g: 1 },
            {
              g: -1,
              ease: DWELL_EASE,
              immediateRender: false,
              scrollTrigger: {
                trigger: panel,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.6,
              },
              onUpdate: () =>
                panel.style.setProperty("--g", dwell.g.toFixed(4)),
            },
          );

          // Title scramble-out, mirroring the hero exit: the letters rise
          // and dissolve in random order over --p 0.72→0.87, and the WebGL
          // glyph twins read the fading span opacity and wash the letters
          // into the fluid. Timed to start just after the last card deal
          // (~0.715, see ProjectDeck) and run mostly while the sticky is
          // still pinned (release at 0.75) — after ~0.87 the released
          // content has scrolled off the top, so a later dissolve would
          // play offscreen. The empty tween at 1 pins the timeline duration
          // so tween positions line up with --p.
          const titleTargets = panel.querySelectorAll<HTMLElement>(
            AMP < 1 ? ".project-title .name-word" : ".project-title .name-char",
          );
          if (titleTargets.length > 0) {
            const titleTl = gsap.timeline({
              scrollTrigger: {
                trigger: panel,
                start: "top bottom",
                end: "bottom top",
                scrub: true,
                invalidateOnRefresh: true,
              },
            });
            titleTl.fromTo(
              titleTargets,
              { yPercent: 0, y: 0, autoAlpha: 1 },
              {
                yPercent: -55 * AMP,
                autoAlpha: 0,
                ease: "power2.in",
                duration: 0.08,
                stagger: { amount: 0.07, from: "random" },
                immediateRender: false,
              },
              0.72,
            );
            titleTl.set({}, {}, 1);
          }
        }

        // Contact email scramble-in. The contact panel is the page's last
        // section — --p tops out around 0.545 at the end of the scroll — so
        // this is the hero dissolve in reverse: letters fade in, staggered
        // in random order, as the section arrives. Opacity only, no char
        // transforms: the WebGL glyph twins turn the fade into motion
        // (faded glyphs scatter with the fluid and spring home as opacity
        // lands), and untransformed spans keep the per-glyph raster exact
        // even when it fires mid-animation. The window closes at 0.42,
        // where .contact-mail's letter-spacing settle also lands.
        //
        // The hidden resting state is a set() at position 0, not the fromTo's
        // immediateRender. immediateRender fires once, at creation; a
        // ScrollTrigger refresh (fonts, images, resize) then reverts the
        // timeline, stripping those inline styles, and GSAP skips the
        // re-render because the playhead hasn't moved — so the chars were
        // left with no inline opacity at all, i.e. fully visible, and never
        // scrambled. Hence both halves of the fix: a set() at 0 (re-applies
        // the hidden state to every char whenever the timeline renders at
        // rest, which a staggered fromTo alone will not do) and the forced
        // render in onRefresh (guarantees that render actually happens after
        // the revert). The hero/title dissolves don't need this — they animate
        // out, so a stripped style lands them on their natural resting state.
        const mailChars = gsap.utils.toArray<HTMLElement>(
          ".contact-mail .name-char",
        );
        if (mailChars.length > 0) {
          const mailTl = gsap.timeline({
            scrollTrigger: {
              trigger: ".panel-contact",
              start: "top bottom",
              end: "bottom top",
              scrub: true,
              invalidateOnRefresh: true,
              onRefresh: (self) => {
                const tl = self.animation;
                tl?.render(tl.time(), false, true);
              },
            },
          });
          mailTl.set(mailChars, { autoAlpha: 0 }, 0);
          mailTl.fromTo(
            mailChars,
            { autoAlpha: 0 },
            {
              autoAlpha: 1,
              ease: "power2.out",
              duration: 0.1,
              stagger: { amount: 0.08, from: "random" },
              immediateRender: false,
            },
            0.24,
          );
          mailTl.set({}, {}, 1);
        }
      }, root);
    };

    build();

    // Width-only debounced rebuild: kills the yPercent px cache and stale
    // measurements without reacting to mobile toolbar height churn.
    let lastWidth = window.innerWidth;
    let resizeId = 0;
    const onResize = () => {
      window.clearTimeout(resizeId);
      resizeId = window.setTimeout(() => {
        if (window.innerWidth === lastWidth) return;
        lastWidth = window.innerWidth;
        ctx?.revert();
        build();
        ScrollTrigger.refresh();
      }, 200);
    };
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      window.clearTimeout(resizeId);
      ScrollTrigger.removeEventListener("refresh", measureSections);
      resetDeckProgress();
      ctx?.revert();
    };
  }, [rootRef]);
}
