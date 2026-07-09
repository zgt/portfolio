import { useEffect, useRef } from 'react'
import { registerFluidText, unregisterFluidText } from '../../lib/textState'

const EMAIL = 'matt@mattcalayo.com'

export default function ContactPanel() {
  const mailRef = useRef<HTMLAnchorElement>(null)

  useEffect(() => {
    const el = mailRef.current
    if (!el) return
    registerFluidText({ id: 'contact-mail', el })
    return () => unregisterFluidText('contact-mail')
  }, [])

  return (
    <section className="panel panel-contact" data-section="contact" id="contact">
      <div className="panel-sticky">
        <div className="contact-body">
          <p className="contact-kicker">Have something in mind?</p>
          {/* Hero-style char spans: FluidTextPlanes picks these up on its
              per-glyph path, and the scroll choreography staggers their
              opacity so the address scrambles in out of the fluid. */}
          <a
            className="contact-mail"
            href={`mailto:${EMAIL}`}
            aria-label={EMAIL}
            ref={mailRef}
          >
            {EMAIL.split('').map((char, charIndex) => (
              <span className="name-char" aria-hidden="true" key={charIndex}>
                {char}
              </span>
            ))}
          </a>
          <div className="contact-socials">
            <a href="https://github.com/zgt" rel="noreferrer" target="_blank">
              GitHub
            </a>
            <a href="https://www.linkedin.com/in/mattcalayo" rel="noreferrer" target="_blank">
              LinkedIn
            </a>
          </div>
          <p className="contact-colophon">
            © {new Date().getFullYear()} Matt Calayo — React, Three.js &amp; GSAP
          </p>
        </div>
      </div>
    </section>
  )
}
