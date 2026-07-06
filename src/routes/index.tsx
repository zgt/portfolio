import { createFileRoute } from "@tanstack/react-router";
import PortfolioScene from "../components/PortfolioScene";
import { useLenisScroll } from "../hooks/useLenisScroll";

export const Route = createFileRoute("/")({ component: Home });

const projects = [
  {
    eyebrow: "Calayo Clothing",
    title: "Commission workflow for custom garments.",
    description:
      "Client intake, pricing, order tracking, and production status for a clothing studio interface.",
    meta: "Next.js / Supabase / Better Auth",
  },
  {
    eyebrow: "Tokilist",
    title: "A shared task app with mobile-native behaviors.",
    description:
      "Swipe gestures, widgets, shared lists, and cross-platform state for a focused productivity product.",
    meta: "Next.js / Expo / tRPC / Drizzle",
  },
  {
    eyebrow: "Portfolio System",
    title: "Interactive identity, rendered in motion.",
    description:
      "A persistent WebGL layer, scroll-synced DOM, and smooth section choreography built for case studies that feel spatial without losing clarity.",
    meta: "R3F / Three.js / Lenis / GSAP",
  },
] as const;

const signals = [
  "WebGL systems",
  "product interfaces",
  "fashion tools",
  "mobile apps",
];

function Home() {
  useLenisScroll();

  return (
    <main className="portfolio-home">
      <PortfolioScene />

      <section className="hero-section page-wrap">
        <div className="hero-copy">
          <p className="section-kicker">Matt Calayo / creative engineering</p>
          <h1>Web interfaces with motion, texture, and product discipline.</h1>
          <p className="hero-lede">
            I build tactile digital systems for software, clothing, and personal
            tools: precise enough to ship, expressive enough to remember.
          </p>
          <div className="hero-actions" aria-label="Primary links">
            <a href="#work">View work</a>
            <a href="mailto:hello@mattcalayo.com">Contact</a>
          </div>
        </div>

        <div className="hero-panel" aria-label="Current focus">
          <p>Current stack</p>
          <ul>
            {signals.map((signal) => (
              <li key={signal}>{signal}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="manifesto-section page-wrap" aria-label="Approach">
        <p className="section-kicker">Scroll-driven foundation</p>
        <h2>
          Lenis smooths the page. WebGL reads scroll velocity. DOM content stays
          usable, indexable, and easy to edit.
        </h2>
      </section>

      <section id="work" className="work-section page-wrap">
        <div className="section-heading">
          <p className="section-kicker">Selected work</p>
          <h2>Systems that move between utility and atmosphere.</h2>
        </div>

        <div className="project-list">
          {projects.map((project, index) => (
            <article className="project-panel" key={project.title}>
              <div>
                <p className="project-index">
                  {String(index + 1).padStart(2, "0")}
                </p>
                <p className="section-kicker">{project.eyebrow}</p>
              </div>
              <div>
                <h3>{project.title}</h3>
                <p>{project.description}</p>
                <span>{project.meta}</span>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="closing-section page-wrap">
        <p className="section-kicker">Next layer</p>
        <h2>
          Drop in real GLB assets, shader image planes, and route transitions
          from here.
        </h2>
        <p>
          This scaffold is intentionally built around the pieces that matter: a
          fixed canvas, smoothed scroll, scroll velocity, responsive content
          bands, and a structure that can grow into Antoine/Nudot-style
          case-study transitions.
        </p>
      </section>
    </main>
  );
}
