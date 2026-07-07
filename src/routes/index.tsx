import { Link, createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import gsap from 'gsap'
import { useProgress } from '@react-three/drei'
import PortfolioScene from '../components/PortfolioScene'
import { getFluidActions } from '../lib/fluidBus'
import { getReadiness, reportReadiness } from '../lib/loadProgress'

export const Route = createFileRoute('/')({ component: Home })

const projects = [
  { title: 'Calayo Clothing', meta: 'Next.js / Supabase / Better Auth', href: '#' },
  { title: 'Tokilist', meta: 'Next.js / Expo / tRPC / Drizzle', href: '#' },
] as const

const NAME = 'Matt Calayo'
const INTRO_SEEN_KEY = 'mc:introSeen'
const FONT_TIMEOUT_MS = 3500

const ENTRANCE_TARGETS =
  '.landing-nav, .landing-eyebrow, .landing-role, .landing-work'

/** Kick off font readiness reporting; resolves the `fonts` key no matter what. */
function watchFonts() {
  if (!('fonts' in document)) {
    reportReadiness('fonts', 1)
    return
  }
  const faces = [
    '1rem Inter',
    '1rem "Newsreader"',
    'italic 1rem "Newsreader"',
    '1rem "IBM Plex Mono"',
  ]
  let settled = 0
  for (const face of faces) {
    document.fonts
      .load(face)
      .catch(() => null)
      .then(() => {
        settled += 1
        reportReadiness('fonts', settled / faces.length)
      })
  }
  // Fonts must never deadlock the site (offline, blocked Google Fonts).
  window.setTimeout(() => reportReadiness('fonts', 1), FONT_TIMEOUT_MS)
}

/** Poll drei's loader store without subscribing (no re-renders). */
function reportAssetProgress() {
  const { active, progress, total } = useProgress.getState()
  // Nothing goes through THREE loaders today; covers future loader assets.
  reportReadiness('assets', total === 0 && !active ? 1 : progress / 100)
}

function Home() {
  const rootRef = useRef<HTMLElement>(null)
  const countRef = useRef<HTMLSpanElement>(null)
  const barRef = useRef<HTMLSpanElement>(null)
  const replayRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    const html = document.documentElement
    const previousOverflow = html.style.overflow
    // phase-2: once useLenisScroll is mounted, this becomes lenis.stop()/start()
    html.style.overflow = 'hidden'

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches
    const fastPath = sessionStorage.getItem(INTRO_SEEN_KEY) === '1'
    const mountedAt = performance.now()

    watchFonts()

    let revealStarted = false
    let displayed = 0
    let pollId = 0

    const ctx = gsap.context(() => {
      // Content starts hidden; the curtain reveal brings it in.
      gsap.set(ENTRANCE_TARGETS, { y: 26, autoAlpha: 0 })
      // Explicit y:0 — GSAP renders yPercent as resolved px, and a StrictMode
      // remount re-parses that as pixel y, which a yPercent-only tween would
      // then never clear (chars stuck offscreen).
      gsap.set('.name-char', { yPercent: 115, y: 0 })
      gsap.set('.landing-replay', { autoAlpha: 0 })

      const releaseScroll = () => {
        html.style.overflow = previousOverflow
      }

      const finishInstantly = () => {
        gsap.set('.landing-loader', { autoAlpha: 0, display: 'none' })
        gsap.set(ENTRANCE_TARGETS, { y: 0, autoAlpha: 1 })
        gsap.set('.name-char', { yPercent: 0 })
        gsap.set('.landing-replay', { autoAlpha: 1 })
        if (countRef.current) countRef.current.textContent = '100'
        releaseScroll()
        sessionStorage.setItem(INTRO_SEEN_KEY, '1')
      }

      /**
       * The exit choreography. The clip-path curtain and a scripted splat
       * sweep run with the same duration and ease so the wipe and the fluid's
       * first motion read as a single gesture.
       */
      const buildReveal = (fast: boolean) => {
        revealStarted = true
        sessionStorage.setItem(INTRO_SEEN_KEY, '1')
        const sweepDuration = fast ? 0.9 : 1.8
        const staggerScale = fast ? 0.5 : 1

        const sweep = { t: 0 }
        let prevX = -0.1
        let prevY = 0.55

        const tl = gsap.timeline()

        tl.to(countRef.current, {
          keyframes: [
            { scale: 1.06, duration: 0.18 },
            { scale: 1, duration: 0.17 },
          ],
          ease: 'power2.out',
        })
        tl.to(barRef.current, { scaleX: 1, duration: 0.2, ease: 'power2.out' }, 0)

        tl.to(
          '.loader-center',
          { y: -40, autoAlpha: 0, duration: 0.85, ease: 'power4.inOut' },
          0.2,
        )

        tl.addLabel('sweep', fast ? 0.3 : 0.45)
        tl.to(
          '.landing-loader',
          {
            clipPath: 'polygon(115% 0%, 115% 0%, 115% 100%, 100% 100%)',
            duration: sweepDuration,
            ease: 'power3.inOut',
          },
          'sweep',
        )
        tl.to(
          sweep,
          {
            t: 1,
            duration: sweepDuration,
            ease: 'power3.inOut',
            onUpdate() {
              const x = -0.1 + 1.25 * sweep.t
              const y = 0.55 + 0.18 * Math.sin(sweep.t * Math.PI)
              const dx = x - prevX
              const dy = y - prevY
              prevX = x
              prevY = y
              getFluidActions()?.splat(x, y, dx * 0.55, dy * 0.55, 1.6)
            },
          },
          'sweep',
        )
        tl.set('.landing-loader', { display: 'none', pointerEvents: 'none' })

        tl.addLabel('enter', `sweep+=${fast ? 0.25 : 0.55}`)
        tl.call(releaseScroll, undefined, 'enter')

        const rise = { y: 26, autoAlpha: 0 }
        const risen = { y: 0, autoAlpha: 1, duration: 1.15, ease: 'power3.out' }
        tl.fromTo('.landing-nav', rise, risen, 'enter')
        tl.fromTo('.landing-eyebrow', rise, risen, `enter+=${0.11 * staggerScale}`)
        tl.fromTo(
          '.name-char',
          { yPercent: 115, y: 0 },
          {
            yPercent: 0,
            y: 0,
            duration: 1.15,
            ease: 'power4.out',
            stagger: 0.04 * staggerScale,
          },
          `enter+=${0.15 * staggerScale}`,
        )
        tl.fromTo('.landing-role', rise, risen, `enter+=${0.27 * staggerScale}`)
        tl.fromTo('.landing-work', rise, risen, `enter+=${0.41 * staggerScale}`)
        tl.to('.landing-replay', { autoAlpha: 1, duration: 0.5 }, 'enter+=1')
        return tl
      }

      replayRef.current = () => {
        gsap.set('.landing-loader', {
          display: 'flex',
          pointerEvents: 'none',
          autoAlpha: 1,
          clipPath: 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)',
        })
        gsap.set('.loader-center', { y: 0, autoAlpha: 1 })
        gsap.set('.loader-mark span', { y: 0 })
        gsap.set('.landing-replay', { autoAlpha: 0 })
        buildReveal(false)
      }

      if (reducedMotion) {
        // No choreography: wait briefly for a usable page, then show it.
        const started = performance.now()
        pollId = window.setInterval(() => {
          reportAssetProgress()
          if (getReadiness() >= 0.5 || performance.now() - started > 1500) {
            window.clearInterval(pollId)
            finishInstantly()
          }
        }, 100)
        return
      }

      if (!fastPath) {
        // Loader intro: masked monogram rise, then counter/caption fade in.
        gsap.fromTo(
          '.loader-mark span',
          { y: '110%' },
          { y: '0%', duration: 0.9, ease: 'expo.out', stagger: 0.08 },
        )
        gsap.fromTo(
          '.loader-count, .loader-caption',
          { autoAlpha: 0, y: 8 },
          { autoAlpha: 1, y: 0, duration: 0.6, ease: 'power2.out', delay: 0.25 },
        )
      } else {
        gsap.set('.loader-mark span', { y: '0%' })
        gsap.set('.loader-count, .loader-caption', { autoAlpha: 1 })
      }

      pollId = window.setInterval(reportAssetProgress, 100)

      // Counter: lerps toward real readiness, monotonic, completes only when
      // everything is actually ready. Imperative writes — no React state.
      const minHold = fastPath ? 350 : 1100
      const tick = () => {
        if (revealStarted) return
        const target = getReadiness() * 100
        displayed = Math.max(
          displayed,
          displayed + (target - displayed) * 0.085,
        )
        if (
          target >= 99.9 &&
          displayed > 98.4 &&
          performance.now() - mountedAt > minHold
        ) {
          displayed = 100
        }
        if (countRef.current) {
          countRef.current.textContent = String(
            Math.min(100, Math.floor(displayed)),
          ).padStart(3, '0')
        }
        if (barRef.current) {
          barRef.current.style.transform = `scaleX(${(displayed / 100).toFixed(4)})`
        }
        if (displayed >= 100) {
          gsap.ticker.remove(tick)
          window.clearInterval(pollId)
          buildReveal(fastPath)
        }
      }
      gsap.ticker.add(tick)

      return () => {
        gsap.ticker.remove(tick)
      }
    }, rootRef)

    return () => {
      window.clearInterval(pollId)
      ctx.revert()
      html.style.overflow = previousOverflow
    }
  }, [])

  return (
    <main className="landing" ref={rootRef}>
      <PortfolioScene />

      <nav className="landing-nav">
        <Link to="/" className="landing-brand">
          MC
        </Link>
        <div className="landing-links">
          <a href="#work">Work</a>
          <Link to="/about">About</Link>
          <a href="mailto:matt@mattcalayo.com">Contact</a>
        </div>
      </nav>

      <section className="landing-main">
        <p className="landing-eyebrow">Portfolio</p>
        <h1 className="landing-name" aria-label={NAME}>
          {NAME.split(' ').map((word) => (
            <span className="name-word" aria-hidden="true" key={word}>
              {word.split('').map((char, charIndex) => (
                <span className="name-char" key={`${word}-${charIndex}`}>
                  {char}
                </span>
              ))}
            </span>
          ))}
        </h1>
        <p className="landing-role">Designer &amp; Developer</p>
      </section>

      <footer id="work" className="landing-work">
        <p className="work-label">Selected&nbsp;Work</p>
        <div className="work-links">
          {projects.map((project) => (
            <a className="work-link" href={project.href} key={project.title}>
              <span className="work-title">
                {project.title} <span className="work-arrow">↗</span>
              </span>
              <span className="work-meta">{project.meta}</span>
            </a>
          ))}
        </div>
      </footer>

      <div className="landing-loader" aria-hidden="true">
        <div className="loader-center">
          <div className="loader-mark">
            <span className="loader-mask">
              <span>M</span>
            </span>
            <span className="loader-mask">
              <span>C</span>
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
  )
}
