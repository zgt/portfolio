import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import type { MouseEvent } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useProgress } from "@react-three/drei";
import PortfolioScene from "../components/PortfolioScene";
import AboutPanel from "../components/landing/AboutPanel";
import ContactPanel from "../components/landing/ContactPanel";
import ProjectPanel from "../components/landing/ProjectPanel";
import type { ProjectEntry } from "../components/landing/ProjectPanel";
import { useLenisScroll } from "../hooks/useLenisScroll";
import { useScrollChoreography } from "../hooks/useScrollChoreography";
import { getFluidActions } from "../lib/fluidBus";
import { getLenis } from "../lib/lenisBus";
import { getReadiness, reportReadiness } from "../lib/loadProgress";
import { setIntroDone } from "../lib/sceneState";
import { registerFluidText, unregisterFluidText } from "../lib/textState";

export const Route = createFileRoute("/")({ component: Home });

const projects: ProjectEntry[] = [
  {
    title: "Calayo Clothing",
    meta: "Next.js / Supabase / Better Auth",
    desc: "Commission platform and garment showcase for a one-person clothing studio — measurements, order tracking, client details, and production notes all organized around the way custom garments actually get made.",
    href: "#",
    // Drop homepage screenshots into public/images and list them here,
    // front-of-stack first, e.g. images: ['/images/calayo-1.png',
    // '/images/calayo-2.png'] — ProjectDeck renders two procedural
    // placeholder cards while this is unset.
  },
  {
    title: "Tokilist",
    meta: "Next.js / Expo / tRPC / Drizzle",
    desc: "Task manager that actually gets out of your way — an mobile app and website with smart tasks, shared lists, reminders, widgets, and flexible views for organizing life without turning planning into another chore.",
    href: "#",
    // e.g. images: ['/images/tokilist-1.png', '/images/tokilist-2.png']
  },
];

const NAME = "Matt Calayo";
const INTRO_SEEN_KEY = "mc:introSeen";
const FONT_TIMEOUT_MS = 3500;

const ENTRANCE_TARGETS =
  ".landing-nav, .landing-eyebrow, .landing-role, .landing-work";

/** Kick off font readiness reporting; resolves the `fonts` key no matter what. */
function watchFonts() {
  if (!("fonts" in document)) {
    reportReadiness("fonts", 1);
    return;
  }
  const faces = [
    "1rem Inter",
    '1rem "Newsreader"',
    'italic 1rem "Newsreader"',
    '1rem "IBM Plex Mono"',
  ];
  let settled = 0;
  for (const face of faces) {
    document.fonts
      .load(face)
      .catch(() => null)
      .then(() => {
        settled += 1;
        reportReadiness("fonts", settled / faces.length);
      });
  }
  // Fonts must never deadlock the site (offline, blocked Google Fonts).
  window.setTimeout(() => reportReadiness("fonts", 1), FONT_TIMEOUT_MS);
}

/** Poll drei's loader store without subscribing (no re-renders). */
function reportAssetProgress() {
  const { active, progress, total } = useProgress.getState();
  // Nothing goes through THREE loaders today; covers future loader assets.
  reportReadiness("assets", total === 0 && !active ? 1 : progress / 100);
}

function Home() {
  useLenisScroll();
  const navigate = Route.useNavigate();
  const rootRef = useRef<HTMLElement>(null);
  useScrollChoreography(rootRef);
  const countRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const replayRef = useRef<(() => void) | null>(null);
  const nameRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const el = nameRef.current;
    if (!el) return;
    registerFluidText({ id: "hero-name", el, deferUntilIntro: true });
    return () => unregisterFluidText("hero-name");
  }, []);

  useEffect(() => {
    const html = document.documentElement;
    const previousOverflow = html.style.overflow;
    // Belt and braces: the raw overflow lock works pre-hydration, lenis.stop()
    // covers Lenis's own wheel/touch pipeline (its effect ran before this one).
    html.style.overflow = "hidden";
    getLenis()?.stop();

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const fastPath = sessionStorage.getItem(INTRO_SEEN_KEY) === "1";
    const mountedAt = performance.now();

    watchFonts();
    // The Newsreader swap changes section heights under ScrollTrigger's feet.
    document.fonts?.ready.then(() => ScrollTrigger.refresh()).catch(() => null);

    let revealStarted = false;
    let displayed = 0;
    let pollId = 0;

    const ctx = gsap.context(() => {
      // Content starts hidden; the reveal brings it in. Explicit x/y:0 pairs
      // with percent transforms — GSAP renders percents as resolved px, and a
      // StrictMode remount re-parses that as pixel x/y, which a percent-only
      // tween would then never clear.
      gsap.set(ENTRANCE_TARGETS, { y: 26, autoAlpha: 0 });
      gsap.set("[data-morph]", { autoAlpha: 0 });
      gsap.set(".name-rest-track", { xPercent: -101, x: 0 });
      gsap.set(".landing-replay", { autoAlpha: 0 });

      const releaseScroll = () => {
        html.style.overflow = previousOverflow;
        getLenis()?.start();
        setIntroDone(true);
        // Releasing overflow changes layout metrics this same frame.
        requestAnimationFrame(() => {
          ScrollTrigger.refresh();
          // Honor a deep-link hash (e.g. Header's /#about from the 404 page):
          // the intro forces scroll to 0, so the native anchor jump is lost.
          const hash = window.location.hash;
          if (hash && document.getElementById(hash.slice(1))) {
            const lenis = getLenis();
            // Lenis measured while the intro had the page overflow-locked;
            // re-measure or scrollTo clamps against a stale limit.
            lenis?.resize();
            lenis?.scrollTo(hash, { immediate: true });
            // Consume the hash so the replay intro doesn't re-jump here.
            // Must go through the router: raw history.replaceState fires its
            // scroll restoration, which stomps the jump with scrollTo(0).
            navigate({ to: "/", replace: true, resetScroll: false });
          }
        });
      };

      const finishInstantly = () => {
        gsap.set(".landing-loader", { autoAlpha: 0, display: "none" });
        gsap.set(ENTRANCE_TARGETS, { y: 0, autoAlpha: 1 });
        gsap.set("[data-morph]", { autoAlpha: 1 });
        gsap.set(".name-rest-track", { xPercent: 0, x: 0 });
        gsap.set(".landing-replay", { autoAlpha: 1 });
        document.querySelector(".landing-name")?.classList.add("name-revealed");
        if (countRef.current) countRef.current.textContent = "100";
        releaseScroll();
        sessionStorage.setItem(INTRO_SEEN_KEY, "1");
      };

      /**
       * The exit choreography: a transparent circle expands from the center
       * of the curtain while the loader's M and C travel (FLIP) into their
       * places in the headline, both synced to a radial splat burst in the
       * fluid. Once the capitals land, the rest of each word slides out
       * from behind them.
       */
      const buildReveal = (fast: boolean) => {
        revealStarted = true;
        sessionStorage.setItem(INTRO_SEEN_KEY, "1");
        const burstDuration = fast ? 1.0 : 1.6;
        const travelDuration = fast ? 0.85 : 1.3;
        const staggerScale = fast ? 0.5 : 1;

        // FLIP measurement: loader letters -> headline capitals. Centers are
        // corrected for trailing letter-spacing (included in the rect but not
        // part of the glyph); scale comes from font sizes, not rect heights,
        // because the two line-heights differ.
        const root = rootRef.current ?? document.body;
        const glyphCenter = (el: HTMLElement) => {
          const rect = el.getBoundingClientRect();
          const tracking = parseFloat(getComputedStyle(el).letterSpacing) || 0;
          return {
            x: rect.left + (rect.width - tracking) / 2,
            y: rect.top + rect.height / 2,
          };
        };
        const morphs = ["m", "c"].flatMap((key) => {
          const traveler = root.querySelector<HTMLElement>(
            `[data-traveler="${key}"]`,
          );
          const target = root.querySelector<HTMLElement>(
            `[data-morph="${key}"]`,
          );
          if (!traveler || !target) return [];
          // Seed the reveal mask: the rest-of-word clip window extends left
          // under the capital (--cap-w), and the track hides one capital
          // width deeper so nothing peeks through the glyph before it lands.
          const rest = target.nextElementSibling as HTMLElement | null;
          if (rest) {
            rest.style.setProperty("--cap-w", `${target.offsetWidth}px`);
            const track = rest.querySelector<HTMLElement>(".name-rest-track");
            if (track) gsap.set(track, { x: -target.offsetWidth });
          }
          const from = glyphCenter(traveler);
          const to = glyphCenter(target);
          return [
            {
              traveler,
              dx: to.x - from.x,
              dy: to.y - from.y,
              scale:
                parseFloat(getComputedStyle(target).fontSize) /
                parseFloat(getComputedStyle(traveler).fontSize),
            },
          ];
        });

        const circleRadius =
          Math.hypot(window.innerWidth, window.innerHeight) / 2 + 4;

        const tl = gsap.timeline();

        tl.to(countRef.current, {
          keyframes: [
            { scale: 1.06, duration: 0.18 },
            { scale: 1, duration: 0.17 },
          ],
          ease: "power2.out",
        });
        tl.to(
          barRef.current,
          { scaleX: 1, duration: 0.2, ease: "power2.out" },
          0,
        );

        // Only the readouts leave; the mark stays put — it's about to travel.
        // Never transform .loader-center itself: that would shift the
        // travelers' measured start positions mid-flight.
        tl.to(
          ".loader-count, .loader-bar, .loader-caption",
          { y: -24, autoAlpha: 0, duration: 0.6, ease: "power3.inOut" },
          0.2,
        );

        tl.addLabel("burst", fast ? 0.3 : 0.45);
        tl.set(".landing-loader", { pointerEvents: "none" }, "burst");
        // Free the letters from their intro-rise masks so they can travel.
        tl.set(".loader-mask", { overflow: "visible" }, "burst");
        tl.set("[data-traveler]", { x: 0, y: 0 }, "burst");

        // The hole expands from the center to past the viewport corners.
        tl.to(
          ".landing-loader",
          {
            "--loader-r": `${circleRadius}px`,
            duration: burstDuration,
            ease: "power3.inOut",
          },
          "burst",
        );

        // Radial splat burst riding the circle's edge — same duration and
        // ease so the reveal and the fluid's first motion are one gesture.
        const burst = { r: 0 };
        let prevRadius = 0;
        let burstTick = 0;
        tl.to(
          burst,
          {
            r: 1,
            duration: burstDuration,
            ease: "power3.inOut",
            onUpdate() {
              const fluid = getFluidActions();
              if (!fluid) return;
              const width = window.innerWidth;
              const height = window.innerHeight;
              const radius = burst.r * circleRadius;
              const dR = radius - prevRadius;
              prevRadius = radius;
              burstTick += 1;
              for (let i = 0; i < 5; i++) {
                // Golden-angle rotation per tick avoids static spokes while
                // staying deterministic.
                const theta = burstTick * 2.399963 + (i * Math.PI * 2) / 5;
                const cos = Math.cos(theta);
                const sin = Math.sin(theta);
                fluid.splat(
                  0.5 + (radius * cos) / width,
                  0.5 + (radius * sin) / height,
                  ((dR * cos) / width) * 0.55,
                  ((dR * sin) / height) * 0.55,
                  0.9,
                );
              }
            },
          },
          "burst",
        );

        // M and C travel to their homes in the headline...
        for (const morph of morphs) {
          tl.to(
            morph.traveler,
            {
              x: morph.dx,
              y: morph.dy,
              scale: morph.scale,
              transformOrigin: "50% 50%",
              duration: travelDuration,
              ease: "power3.inOut",
            },
            "burst",
          );
        }
        // ...and swap with the real headline capitals on landing.
        tl.set("[data-traveler]", { autoAlpha: 0 }, `burst+=${travelDuration}`);
        tl.set("[data-morph]", { autoAlpha: 1 }, `burst+=${travelDuration}`);

        // The rest of each word slides out from behind its capital.
        const slideDuration = fast ? 0.7 : 0.9;
        tl.to(
          ".name-rest-track",
          {
            xPercent: 0,
            x: 0,
            duration: slideDuration,
            ease: "power4.out",
            stagger: 0.08 * staggerScale,
          },
          `burst+=${travelDuration + 0.05}`,
        );
        // The reveal mask has done its job — drop it so the scroll dissolve
        // can move chars freely outside the word boxes.
        tl.call(
          () =>
            root.querySelector(".landing-name")?.classList.add("name-revealed"),
          undefined,
          `burst+=${travelDuration + 0.05 + slideDuration + 0.08 * staggerScale}`,
        );

        tl.set(
          ".landing-loader",
          { display: "none" },
          `burst+=${burstDuration + 0.05}`,
        );

        tl.addLabel("enter", `burst+=${fast ? 0.25 : 0.35}`);
        tl.call(releaseScroll, undefined, "enter");

        const rise = { y: 26, autoAlpha: 0 };
        const risen = {
          y: 0,
          autoAlpha: 1,
          duration: 1.15,
          ease: "power3.out",
        };
        tl.fromTo(".landing-nav", rise, risen, "enter");
        tl.fromTo(
          ".landing-eyebrow",
          rise,
          risen,
          `enter+=${0.11 * staggerScale}`,
        );
        tl.fromTo(
          ".landing-role",
          rise,
          risen,
          `enter+=${0.27 * staggerScale}`,
        );
        tl.fromTo(
          ".landing-work",
          rise,
          risen,
          `enter+=${0.41 * staggerScale}`,
        );
        tl.to(".landing-replay", { autoAlpha: 1, duration: 0.5 }, "enter+=1");
        return tl;
      };

      replayRef.current = () => {
        // The FLIP measurement assumes an unscrolled viewport; rewind and
        // re-lock before rebuilding (releaseScroll re-arms at 'enter').
        getLenis()?.scrollTo(0, { immediate: true });
        getLenis()?.stop();
        html.style.overflow = "hidden";
        setIntroDone(false);
        gsap.set(".landing-loader", {
          display: "flex",
          pointerEvents: "none",
          autoAlpha: 1,
          "--loader-r": "0px",
        });
        gsap.set(".loader-center", { y: 0, autoAlpha: 1 });
        gsap.set(".loader-count, .loader-bar, .loader-caption", {
          y: 0,
          autoAlpha: 1,
        });
        gsap.set(".loader-mask", { overflow: "hidden" });
        gsap.set("[data-traveler]", { x: 0, y: 0, scale: 1, autoAlpha: 1 });
        gsap.set("[data-morph]", { autoAlpha: 0 });
        gsap.set(".name-rest-track", { xPercent: -101, x: 0 });
        gsap.set(".landing-replay", { autoAlpha: 0 });
        document
          .querySelector(".landing-name")
          ?.classList.remove("name-revealed");
        buildReveal(false);
      };

      if (reducedMotion) {
        // No choreography: wait briefly for a usable page, then show it.
        const started = performance.now();
        pollId = window.setInterval(() => {
          reportAssetProgress();
          if (getReadiness() >= 0.5 || performance.now() - started > 1500) {
            window.clearInterval(pollId);
            finishInstantly();
          }
        }, 100);
        return;
      }

      if (!fastPath) {
        // Loader intro: masked monogram rise, then counter/caption fade in.
        gsap.fromTo(
          ".loader-mark span",
          { y: "110%" },
          { y: "0%", duration: 0.9, ease: "expo.out", stagger: 0.08 },
        );
        gsap.fromTo(
          ".loader-count, .loader-caption",
          { autoAlpha: 0, y: 8 },
          {
            autoAlpha: 1,
            y: 0,
            duration: 0.6,
            ease: "power2.out",
            delay: 0.25,
          },
        );
      } else {
        gsap.set(".loader-mark span", { y: "0%" });
        gsap.set(".loader-count, .loader-caption", { autoAlpha: 1 });
      }

      pollId = window.setInterval(reportAssetProgress, 100);

      // Counter: lerps toward real readiness, monotonic, completes only when
      // everything is actually ready. Imperative writes — no React state.
      const minHold = fastPath ? 350 : 1100;
      const tick = () => {
        if (revealStarted) return;
        const target = getReadiness() * 100;
        displayed = Math.max(
          displayed,
          displayed + (target - displayed) * 0.085,
        );
        if (
          target >= 99.9 &&
          displayed > 98.4 &&
          performance.now() - mountedAt > minHold
        ) {
          displayed = 100;
        }
        if (countRef.current) {
          countRef.current.textContent = String(
            Math.min(100, Math.floor(displayed)),
          ).padStart(3, "0");
        }
        if (barRef.current) {
          barRef.current.style.transform = `scaleX(${(displayed / 100).toFixed(4)})`;
        }
        if (displayed >= 100) {
          gsap.ticker.remove(tick);
          window.clearInterval(pollId);
          buildReveal(fastPath);
        }
      };
      gsap.ticker.add(tick);

      return () => {
        gsap.ticker.remove(tick);
      };
    }, rootRef);

    return () => {
      window.clearInterval(pollId);
      ctx.revert();
      html.style.overflow = previousOverflow;
      // ctx.revert() clears inline styles but not this class; a StrictMode
      // remount must replay the reveal from the masked state.
      document
        .querySelector(".landing-name")
        ?.classList.remove("name-revealed");
      // A remount replays the intro; stale intro-done state would let the
      // hero's WebGL text twin activate mid-FLIP.
      setIntroDone(false);
    };
  }, []);

  const veilRef = useRef<HTMLDivElement>(null);
  const veilBusy = useRef(false);

  /**
   * Anchor navigation. Nearby targets keep the Lenis glide — the scrubbed
   * choreography reads fine over a short ride. Long jumps would fast-forward
   * several panels' worth of scrub work (char staggers, card deals, --p
   * ramps) into a few frames of jitter, so they teleport instead: a paper
   * veil fades in, the scroll lands immediately underneath (every scrubbed
   * consumer snaps to its settled state off-screen), and the veil lifts.
   */
  const scrollToAnchor =
    (target: string) => (event: MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault();
      const lenis = getLenis();
      const el = document.querySelector(target);
      if (!lenis || !el) return;

      const distance = Math.abs(el.getBoundingClientRect().top);
      if (distance < window.innerHeight * 1.5) {
        lenis.scrollTo(target);
        return;
      }
      if (
        window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        !veilRef.current
      ) {
        lenis.scrollTo(target, { immediate: true });
        return;
      }
      if (veilBusy.current) return;
      veilBusy.current = true;
      const veil = veilRef.current;
      gsap
        .timeline({
          onComplete: () => {
            veilBusy.current = false;
          },
        })
        .set(veil, { pointerEvents: "auto" })
        .to(veil, { autoAlpha: 1, duration: 0.28, ease: "power2.in" })
        .add(() => lenis.scrollTo(target, { immediate: true }))
        // Hold a beat under cover: the smoothed scrubs (--g at scrub 0.6)
        // absorb most of the teleport before the reveal.
        .to(veil, { autoAlpha: 0, duration: 0.5, ease: "power2.out" }, "+=0.12")
        .set(veil, { pointerEvents: "none" });
    };

  return (
    <main className="landing" ref={rootRef}>
      <PortfolioScene />

      <div className="scroll-progress" aria-hidden="true">
        <span className="scroll-progress-fill" />
      </div>

      <nav className="landing-nav">
        <Link to="/" className="landing-brand">
          MC
        </Link>
        <div className="landing-links">
          <a href="#project-0" onClick={scrollToAnchor("#project-0")}>
            Work
          </a>
          <a href="#about" onClick={scrollToAnchor("#about")}>
            About
          </a>
          <a href="#contact" onClick={scrollToAnchor("#contact")}>
            Contact
          </a>
        </div>
      </nav>

      <section className="panel panel-hero" data-section="hero">
        <div className="panel-sticky">
          <section className="landing-main">
            <p className="landing-eyebrow">Portfolio</p>
            <h1 className="landing-name" aria-label={NAME} ref={nameRef}>
              {NAME.split(" ").map((word) => (
                <span className="name-word" aria-hidden="true" key={word}>
                  <span
                    className="name-char"
                    data-morph={word[0].toLowerCase()}
                  >
                    {word[0]}
                  </span>
                  <span className="name-rest">
                    <span className="name-rest-track">
                      {word
                        .slice(1)
                        .split("")
                        .map((char, charIndex) => (
                          <span
                            className="name-char"
                            key={`${word}-${charIndex}`}
                          >
                            {char}
                          </span>
                        ))}
                    </span>
                  </span>
                </span>
              ))}
            </h1>
            <p className="landing-role">Designer &amp; Developer</p>
          </section>

          <footer className="landing-work">
            <p className="work-label">Selected&nbsp;Work</p>
            <div className="work-links">
              {projects.map((project, index) => (
                <a
                  className="work-link"
                  href={`#project-${index}`}
                  onClick={scrollToAnchor(`#project-${index}`)}
                  key={project.title}
                >
                  <span className="work-title">
                    {project.title} <span className="work-arrow">↗</span>
                  </span>
                  <span className="work-meta">{project.meta}</span>
                </a>
              ))}
            </div>
          </footer>
        </div>
      </section>

      {projects.map((project, index) => (
        <ProjectPanel index={index} project={project} key={project.title} />
      ))}
      <AboutPanel />
      <ContactPanel />

      <div className="nav-veil" ref={veilRef} aria-hidden="true" />

      <div className="landing-loader" aria-hidden="true">
        <div className="loader-center">
          <div className="loader-mark">
            <span className="loader-mask">
              <span data-traveler="m">M</span>
            </span>
            <span className="loader-mask">
              <span data-traveler="c">C</span>
            </span>
          </div>
          <div className="loader-count">
            <span ref={countRef}>000</span>
            <span className="loader-count-unit">%</span>
          </div>
          <div className="loader-bar">
            <span ref={barRef} />
          </div>
          <p className="loader-caption">Matt&nbsp;Calayo</p>
        </div>
      </div>

      <button
        type="button"
        className="landing-replay"
        onClick={() => replayRef.current?.()}
      >
        ↻ Replay intro
      </button>
    </main>
  );
}
